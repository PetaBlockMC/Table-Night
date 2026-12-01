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
  /** How long to wait for the chat to come back, with the microphone ready. */
  AWAY = 60_000,
  /** A relay pass lasts eight hours. */
  RENEW = 7.5 * 3600e3,
  AGAIN = 300_000,
  ASLEEP = 90_000,
  LOUD = 0.02,
  HELD = 'Something else is using your microphone.'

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
/** Asks the other end for next to nothing while silent, and for 40 ms packets: each costs much the same however long it is. */
export const light = (sdp: string) =>
  sdp
    .replace(/useinbandfec=1(?!;usedtx)/g, 'useinbandfec=1;usedtx=1')
    .replace(/^a=ptime:.*\r?\n/gm, '')
    .replace(/^a=rtpmap:\d+ opus\/48000\/2\r?\n/gim, '$&a=ptime:40\r\n')

function hasVolume(): boolean {
  const a = new Audio()
  a.volume = 0.5
  return a.volume === 0.5
}
/** One person may be there twice: as the DM, and by their emailed link as a player. */
export const keyOf = (x: { member: string; dm: boolean }) => (x.dm ? 'dm:' : '') + x.member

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
    /** Who speaks now. */
    speaking = reactive(new Set<string>()),
    volumes = reactive<Record<string, number>>({}),
    note = ref(''),
    /** The browser won't play sound until it is asked to. */
    silent = ref(false),
    /** iPhones have no volume but their own. */
    tunable = hasVolume()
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
    /** As last asked for. */
    asked = true,
    asking: Promise<boolean> | undefined,
    alone = 0,
    away = 0,
    last = 0,
    renewal = 0,
    poll = 0
  const later = (f: () => void, ms: number) => setTimeout(f, ms) as unknown as number

  // ---- The microphone ----
  function listen(): Promise<boolean> {
    if (asking) return asking
    const mine = request()
    asking = mine
    return mine.finally(() => {
      if (asking === mine) asking = undefined
    })
  }
  async function request(): Promise<boolean> {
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
    note.value = ''
    track.enabled = !muted.value
    track.onended = () => {
      if (track !== fresh) return
      deaf()
      note.value = 'Your microphone stopped.'
      mute(true)
      feedAll()
    }
    track.onmute = () => {
      if (track === fresh) note.value = HELD
    }
    track.onunmute = () => {
      if (note.value === HELD) note.value = ''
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
    if (track) track.onended = track.onmute = track.onunmute = null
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
    if (!track && asking) note.value = 'Allow the microphone in your browser.'
    if (track || (await listen())) mute(false)
    else if (mine === turn) note.value = 'No microphone. Allow it for this site in your browser, then try again.'
  }

  // ---- Joining and leaving ----
  function join(where?: string, who = '') {
    if (status.value !== 'off') return
    status.value = 'joining'
    note.value = ''
    muted.value = true
    room.value = where ?? ''
    aloud.value = false
    me = who
    const mine = ++turn
    asking = undefined
    ask()
    void listen().then((ok) => {
      if (!ok && mine === turn) note.value = 'No microphone, so you can only listen.'
    })
  }
  function ask() {
    clearTimeout(joining)
    joining = later(() => {
      if (status.value === 'on') renewLater()
      else end('Voice could not be joined. Try again.')
    }, JOIN)
    asked = muted.value
    // Not connected: it is asked again when the chat is back.
    tell({ t: 'voice', muted: muted.value, ...(room.value && { room: room.value }) })
  }
  function leave() {
    if (status.value === 'off') return
    end('')
  }
  /** The pass still has a while to go. */
  function renewLater() {
    clearTimeout(joining)
    clearTimeout(renewal)
    joining = 0
    renewal = later(ask, AGAIN)
  }
  /** Told: the server already knows. */
  function end(why: string, told = false) {
    turn++
    for (const x of [joining, alone, away, renewal]) clearTimeout(x)
    if (status.value !== 'off' && !told) tell({ t: 'unvoice' })
    joining = alone = away = renewal = last = 0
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
    clearTimeout(away)
    away = later(() => end('The connection was lost.'), AWAY)
    clearTimeout(renewal)
    clearTimeout(joining)
    joining = 0
  }
  /** The chat is back, or has changed. */
  function state(open: boolean, again: boolean) {
    if (status.value === 'off') return
    if (!open) end('', true)
    else if (again && status.value === 'joining') ask()
  }
  function receive(m: Extract<FromServer, { t: 'voice' | 'unvoice' | 'sig' }>) {
    if (status.value === 'off') {
      // Too late: the server must not think this page is there.
      if (m.t === 'voice' && m.relay) tell({ t: 'unvoice' })
      return
    }
    if (m.t === 'unvoice') return m.kept && status.value === 'on' ? renewLater() : end(m.why, !m.kept)
    if (m.t === 'sig') return void signal(m)
    if (m.relay) {
      for (const x of [joining, alone, away, renewal]) clearTimeout(x)
      joining = alone = away = 0
      hangUp()
      relay = m.relay
      renewal = later(ask, RENEW)
      status.value = 'on'
      if (muted.value !== asked) tell({ t: 'mute', on: muted.value })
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
    // A phone call, or the browser itself, can stop it.
    l.audio.onpause = () => links.get(to) === l && l.audio.srcObject && play(l)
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
    l.audio.onpause = null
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
        tell({ t: 'sig', to, call: l.call, kind: 'offer', sdp: light(l.pc.localDescription!.sdp) })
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
        tell({ t: 'sig', to: from, call: l.call, kind: 'answer', sdp: light(l.pc.localDescription!.sdp) })
    } catch {
      again(from, l)
    }
  }
  /** Lets through only what may be heard, each way. */
  function feed(c: Caller | undefined) {
    const l = c && links.get(c.id)
    if (!l) return
    const opened = l.audio.muted && c.hear
    l.audio.muted = !c.hear
    l.audio.volume = volumes[keyOf(c)] ?? 1
    // Sound that began muted may need asking for again.
    if (opened && l.audio.srcObject) play(l)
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
      p.encodings[0]!.maxBitrate = 24_000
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
  function volume(key: string, v: number) {
    volumes[key] = v
    feedAll()
  }
  function levels() {
    const now = new Set<string>(),
      at = Date.now()
    if (last && at - last > ASLEEP && !muted.value) {
      mute(true)
      note.value = 'You were muted while this device was asleep.'
    }
    last = at
    for (const c of callers.value) {
      const l = links.get(c.id),
        s = c.hear && l?.pc.getReceivers?.()[0]?.getSynchronizationSources?.()[0]
      if (!l || !s) continue
      // The last one stays listed for a while after it came.
      if (s.timestamp !== l.heard && (s.audioLevel ?? 0) > LOUD) now.add(keyOf(c))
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
    tunable,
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
