import { reactive, ref, shallowRef } from 'vue'
import type { Caller, FromClient, FromServer, Relay } from '../../shared/talk'

interface Link {
  pc: RTCPeerConnection
  call: string
  audio: HTMLAudioElement
  sender?: RTCRtpSender
  /** When their voice last came, and what is being sent to them. */
  heard?: number
  track?: MediaStreamTrack | null
  timer?: number
}
const JOIN = 20_000,
  CONNECT = 15_000,
  /** How long to go on without the chat, which says who may hear. */
  ALONE = 5_000,
  /** A relay pass lasts eight hours. */
  RENEW = 7.5 * 3600e3,
  LOUD = 0.02

/** The relay's ways in to this browser. The first is enough, but slower ones get a moment. */
function gathered(pc: RTCPeerConnection): Promise<void> {
  return new Promise((done) => {
    if (pc.iceGatheringState === 'complete') return done()
    const most = setTimeout(done, 5000)
    let soon: ReturnType<typeof setTimeout> | undefined
    pc.onicecandidate = (e) => {
      if (!e.candidate) {
        clearTimeout(most)
        clearTimeout(soon)
        done()
      } else soon ??= setTimeout(done, 400)
    }
  })
}
/** Sends next to nothing while nobody speaks. */
const quiet = (sdp: string) => sdp.replace(/useinbandfec=1(?!;usedtx)/g, 'useinbandfec=1;usedtx=1')

/** Voice for one page. The server says who is connected to whom; this does it, and nothing else. */
export function useVoice(tell: (m: FromClient) => boolean) {
  const status = ref<'off' | 'joining' | 'on'>('off'),
    muted = ref(true),
    /** There is a microphone. Without one, people can still listen. */
    mic = ref(false),
    /** Where your voice is, and for the DM whether every room hears it. */
    room = ref(''),
    aloud = ref(false),
    callers = shallowRef<Caller[]>([]),
    /** Connections that work. */
    reached = reactive(new Set<string>()),
    /** Members speaking now. */
    speaking = reactive(new Set<string>()),
    volumes = reactive<Record<string, number>>({}),
    note = ref(''),
    /** The browser won't play sound until it is asked to. */
    silent = ref(false)
  const links = new Map<string, Link>(),
    tries = new Map<string, number>(),
    waits = new Map<string, number>()
  let id = '',
    me = '',
    relay: Relay | undefined,
    track: MediaStreamTrack | undefined,
    ears: { context: AudioContext; meter: AnalyserNode; data: Float32Array<ArrayBuffer> } | undefined,
    /** Counts joins, so what belongs to an earlier one is dropped. */
    turn = 0,
    joining = 0,
    alone = 0,
    renewal = 0,
    poll = 0
  const later = (f: () => void, ms: number) => setTimeout(f, ms) as unknown as number

  // ---- The microphone ----
  async function listen(): Promise<boolean> {
    const mine = turn
    let got: MediaStream | undefined
    try {
      got = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
    } catch {
      // Refused, or there is none.
    }
    const fresh = got?.getAudioTracks()[0]
    if (mine !== turn || track) {
      for (const x of got?.getTracks() ?? []) x.stop()
      return mine === turn && !!track
    }
    if (!fresh) return false
    track = fresh
    track.enabled = !muted.value
    track.onended = () => {
      if (track !== fresh) return
      deaf()
      note.value = 'Your microphone stopped.'
      mute(true)
      feedAll()
    }
    mic.value = true
    try {
      const context = new AudioContext(),
        meter = context.createAnalyser()
      meter.fftSize = 512
      context.createMediaStreamSource(new MediaStream([track])).connect(meter)
      ears = { context, meter, data: new Float32Array(meter.fftSize) }
    } catch {
      // Only for showing when you speak.
    }
    feedAll()
    return true
  }
  function deaf() {
    if (track) track.onended = null
    track?.stop()
    track = undefined
    mic.value = false
    void ears?.context.close().catch(() => {})
    ears = undefined
  }
  function mute(on: boolean) {
    muted.value = on
    if (track) track.enabled = !on
    if (status.value === 'on') tell({ t: 'mute', on })
  }
  async function toggle() {
    note.value = ''
    if (!muted.value) return mute(true)
    const mine = turn
    if (track || (await listen())) mute(false)
    else if (mine === turn) note.value = 'No microphone. Allow it for this site in your browser, then try again.'
  }

  // ---- Joining and leaving ----
  async function join(where?: string, member = '') {
    if (status.value !== 'off') return
    status.value = 'joining'
    note.value = ''
    muted.value = true
    room.value = where ?? ''
    aloud.value = false
    me = member
    const mine = ++turn
    if (!(await listen()) && mine === turn) note.value = 'No microphone, so you can only listen.'
    if (mine === turn) ask()
  }
  function ask() {
    clearTimeout(joining)
    joining = later(() => end('Voice could not be joined. Try again.'), JOIN)
    // Not connected: it is asked again when the chat is back.
    tell({ t: 'voice', muted: muted.value, ...(room.value && { room: room.value }) })
  }
  function leave() {
    if (status.value === 'off') return
    tell({ t: 'unvoice' })
    end('')
  }
  function end(why: string) {
    turn++
    for (const x of [joining, alone, renewal]) clearTimeout(x)
    if (status.value === 'joining' && joining) tell({ t: 'unvoice' })
    joining = alone = renewal = 0
    status.value = 'off'
    hangUp()
    deaf()
    clearInterval(poll)
    poll = 0
    silent.value = false
    callers.value = []
    note.value = why
  }
  function hangUp() {
    for (const x of [...links.keys()]) close(x)
    for (const x of waits.values()) clearTimeout(x)
    waits.clear()
    tries.clear()
    speaking.clear()
  }
  /** The chat's connection is gone, and with it any way to know who may hear. */
  function lost() {
    if (status.value !== 'on') return
    status.value = 'joining'
    clearTimeout(alone)
    alone = later(hangUp, ALONE)
    clearTimeout(joining)
    joining = 0
  }
  /** The chat is back, or has changed. */
  function state(open: boolean, again: boolean) {
    if (status.value === 'off') return
    if (!open) end('The chat was closed.')
    else if (again && status.value === 'joining') ask()
  }
  function receive(m: Extract<FromServer, { t: 'voice' | 'unvoice' | 'sig' }>) {
    if (status.value === 'off') return
    if (m.t === 'unvoice') {
      joining = 0
      return end(m.why)
    }
    if (m.t === 'sig') return void signal(m)
    if (m.relay) {
      for (const x of [joining, alone, renewal]) clearTimeout(x)
      joining = alone = 0
      hangUp()
      relay = m.relay
      renewal = later(ask, RENEW)
      status.value = 'on'
      poll ||= setInterval(levels, 200) as unknown as number
    } else if (status.value !== 'on' || m.id !== id) return
    id = m.id
    room.value = m.room
    aloud.value = m.all
    callers.value = m.callers
    for (const x of [...links.keys(), ...waits.keys()]) if (!find(x)) close(x)
    for (const c of m.callers) {
      if (!links.has(c.id) && !waits.has(c.id) && id < c.id) void call(c.id)
      feed(c)
    }
  }
  const find = (x: string) => callers.value.find((c) => c.id === x)

  // ---- Connections ----
  function open(to: string, call: string): Link {
    close(to)
    const pc = new RTCPeerConnection({ iceServers: [relay!], iceTransportPolicy: 'relay', bundlePolicy: 'max-bundle' }),
      l: Link = { pc, call, audio: new Audio() }
    links.set(to, l)
    l.audio.autoplay = true
    pc.ontrack = (e) => {
      l.audio.srcObject = new MediaStream([e.track])
      play(l)
    }
    pc.onconnectionstatechange = () => {
      if (links.get(to) !== l) return
      if (pc.connectionState === 'connected') {
        clearTimeout(l.timer)
        tries.delete(to)
        reached.add(to)
        void tune(l)
      } else if (pc.connectionState === 'failed') again(to, l)
      else reached.delete(to)
    }
    l.timer = later(() => again(to, l), CONNECT)
    return l
  }
  function close(to: string) {
    const l = links.get(to)
    clearTimeout(waits.get(to))
    waits.delete(to)
    reached.delete(to)
    if (!l) return
    links.delete(to)
    clearTimeout(l.timer)
    l.pc.ontrack = l.pc.onconnectionstatechange = l.pc.onicecandidate = null
    l.pc.close()
    l.audio.srcObject = null
  }
  /** Tries anew, ever more slowly. Only the one who calls does; the other waits for it. */
  function again(to: string, l: Link) {
    if (links.get(to) !== l) return
    close(to)
    if (!find(to) || id > to) return
    const n = tries.get(to) ?? 0
    tries.set(to, n + 1)
    waits.set(
      to,
      later(() => void call(to), Math.min(15_000, 1000 * 2 ** n)),
    )
  }
  async function call(to: string) {
    const l = open(to, crypto.randomUUID())
    try {
      l.sender = l.pc.addTransceiver('audio', { direction: 'sendrecv' }).sender
      feed(find(to))
      await l.pc.setLocalDescription(await l.pc.createOffer())
      await gathered(l.pc)
      if (links.get(to) === l)
        tell({ t: 'sig', to, call: l.call, kind: 'offer', sdp: quiet(l.pc.localDescription!.sdp) })
    } catch {
      again(to, l)
    }
  }
  async function signal(m: Extract<FromServer, { t: 'sig' }>) {
    const { from } = m
    if (status.value !== 'on' || !find(from)) return
    if (m.kind === 'answer') {
      const l = links.get(from)
      if (!l || l.call !== m.call || l.pc.signalingState !== 'have-local-offer') return
      return l.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }).catch(() => again(from, l))
    }
    // Only the lower id calls, so two can't call each other at once.
    if (id < from) return
    const l = open(from, m.call)
    try {
      await l.pc.setRemoteDescription({ type: 'offer', sdp: m.sdp })
      const t = l.pc.getTransceivers()[0]
      if (links.get(from) !== l || !t) return
      t.direction = 'sendrecv'
      l.sender = t.sender
      feed(find(from))
      await l.pc.setLocalDescription(await l.pc.createAnswer())
      await gathered(l.pc)
      if (links.get(from) === l)
        tell({ t: 'sig', to: from, call: l.call, kind: 'answer', sdp: quiet(l.pc.localDescription!.sdp) })
    } catch {
      again(from, l)
    }
  }
  /** Lets through only what may be heard, each way. */
  function feed(c: Caller | undefined) {
    const l = c && links.get(c.id)
    if (!l) return
    l.audio.muted = !c.hear
    l.audio.volume = volumes[c.member] ?? 1
    const what = (c.send && track) || null
    if (!l.sender || l.track === what) return
    l.track = what
    l.sender.replaceTrack(what).catch(() => {
      // Better no voice than one that goes where it shouldn't.
      if (links.get(c.id) === l) again(c.id, l)
    })
  }
  function feedAll() {
    for (const c of callers.value) feed(c)
  }
  async function tune(l: Link) {
    try {
      const p = l.sender!.getParameters()
      if (!p.encodings?.length) return
      p.encodings[0]!.maxBitrate = 32_000
      await l.sender!.setParameters(p)
    } catch {
      // Only saves data.
    }
  }
  function play(l: Link) {
    l.audio.play().catch((e: unknown) => {
      if ((e as Error)?.name === 'NotAllowedError') silent.value = true
    })
  }
  function unsilence() {
    silent.value = false
    for (const l of links.values()) play(l)
  }
  function volume(member: string, v: number) {
    volumes[member] = v
    feedAll()
  }
  function levels() {
    const now = new Set<string>()
    for (const c of callers.value) {
      const l = links.get(c.id),
        s = c.hear && l?.pc.getReceivers?.()[0]?.getSynchronizationSources?.()[0]
      if (!l || !s) continue
      // The last one stays listed for a while after it came.
      if (s.timestamp !== l.heard && (s.audioLevel ?? 0) > LOUD) now.add(c.member)
      l.heard = s.timestamp
    }
    if (ears && !muted.value) {
      ears.meter.getFloatTimeDomainData(ears.data)
      if (ears.data.some((x) => Math.abs(x) > LOUD)) now.add(me)
    }
    for (const x of [...speaking]) if (!now.has(x)) speaking.delete(x)
    for (const x of now) speaking.add(x)
  }

  return {
    status,
    muted,
    mic,
    room,
    aloud,
    callers,
    reached,
    speaking,
    volumes,
    note,
    silent,
    join,
    leave,
    toggle,
    volume,
    unsilence,
    stand: (r: string) => tell({ t: 'stand', room: r }),
    shout: (on: boolean) => tell({ t: 'aloud', on }),
    // For the chat's connection.
    receive,
    state,
    lost,
    end,
  }
}
export type VoiceCall = ReturnType<typeof useVoice>
