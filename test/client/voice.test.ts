import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { light, useVoice, type VoiceCall } from '../../src/lib/voice'
import type { Caller, FromClient, FromServer } from '../../shared/talk'

class Peer {
  static all: Peer[] = []
  iceGatheringState = 'complete'
  signalingState = 'stable'
  connectionState = 'new'
  localDescription: any
  remote: any
  closed = false
  onconnectionstatechange?: () => void
  ontrack?: (e: object) => void
  sent: unknown[] = []
  source = { timestamp: 0, audioLevel: 0 }
  transceivers: any[] = []
  encoding: any
  constructor(public config: any) {
    Peer.all.push(this)
  }
  add() {
    const t = {
      direction: 'recvonly',
      sender: {
        replaceTrack: async (x: unknown) => void this.sent.push(x),
        getParameters: () => ({ encodings: [{}] }),
        setParameters: async (p: any) => void (this.encoding = p.encodings[0]),
      },
    }
    this.transceivers.push(t)
    return t
  }
  addTransceiver() {
    return this.add()
  }
  getTransceivers() {
    return this.transceivers
  }
  getReceivers() {
    return [{ getSynchronizationSources: () => [this.source] }]
  }
  createOffer = async () => ({ type: 'offer', sdp: 'offer useinbandfec=1' })
  createAnswer = async () => ({ type: 'answer', sdp: 'answer' })
  async setLocalDescription(d: any) {
    this.localDescription = d
    this.signalingState = d.type === 'offer' ? 'have-local-offer' : 'stable'
  }
  async setRemoteDescription(d: any) {
    this.remote = d
    if (d.type === 'offer') this.add()
    this.signalingState = 'stable'
  }
  close() {
    this.closed = true
  }
  to(s: string) {
    this.connectionState = s
    this.onconnectionstatechange?.()
  }
}
const sounds: any[] = []
class Sound {
  muted = false
  volume = 1
  autoplay = false
  srcObject: unknown = null
  blocked = false
  constructor() {
    sounds.push(this)
  }
  play() {
    return Sound.refuse ? Promise.reject(Object.assign(new Error(), { name: 'NotAllowedError' })) : Promise.resolve()
  }
  static refuse = false
}
let sent: FromClient[], up: boolean, v: VoiceCall, track: any, ask: any
const relay = { urls: ['turn:x'], username: 'u', credential: 'c' }
const caller = (id: string, o: Partial<Caller> = {}): Caller => ({
  id,
  member: 'm' + id,
  dm: false,
  muted: false,
  send: true,
  hear: true,
  ...o,
})
const voice = (callers: Caller[], o: object = {}) =>
  ({ t: 'voice', id: 'k', room: 'main', all: false, callers, ...o }) as Extract<FromServer, { t: 'voice' }>
const get = async (m: any) => {
  v.receive(m)
  await flushPromises()
}
const of = (t: string) => sent.filter((m) => m.t === t) as any[]
async function on(callers: Caller[] = []) {
  v.join(undefined, 'me')
  await flushPromises()
  await get(voice(callers, { relay }))
}
beforeEach(() => {
  vi.useFakeTimers()
  Peer.all = []
  sounds.length = 0
  Sound.refuse = false
  sent = []
  up = true
  track = { enabled: true, stop: vi.fn(), onended: null }
  ask = vi.fn(async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }))
  vi.stubGlobal('RTCPeerConnection', Peer)
  vi.stubGlobal('Audio', Sound)
  vi.stubGlobal('MediaStream', class {})
  vi.stubGlobal('AudioContext', undefined)
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: ask }, configurable: true })
  v = useVoice((m) => up && !!sent.push(m))
  sounds.length = 0
})
afterEach(() => {
  v.end('')
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('joining', () => {
  it('asks for the microphone, starts muted, and leaves nothing behind', async () => {
    await on([caller('z')])
    expect(sent[0]).toEqual({ t: 'voice', muted: true })
    expect([v.status.value, v.muted.value, track.enabled]).toEqual(['on', true, false])
    v.leave()
    expect(of('unvoice')).toHaveLength(1)
    expect([v.status.value, Peer.all[0]!.closed, track.stop.mock.calls.length]).toEqual(['off', true, 1])
  })
  it('works without a microphone, which can be allowed later', async () => {
    ask.mockRejectedValue(new Error('no'))
    await on([caller('z')])
    expect([v.status.value, v.mic.value, Peer.all[0]!.sent]).toEqual(['on', false, [null]])
    expect(v.note.value).toContain('only listen')
    await v.toggle()
    expect([v.muted.value, v.note.value]).toEqual([true, expect.stringContaining('Allow it')])
    ask.mockResolvedValue({ getAudioTracks: () => [track], getTracks: () => [track] })
    await v.toggle()
    expect([v.muted.value, track.enabled]).toEqual([false, true])
    expect(Peer.all[0]!.sent).toEqual([null, track])
    expect(of('mute')).toEqual([{ t: 'mute', on: false }])
  })
  it('left while the microphone was being asked for, lets go of it', async () => {
    let give!: (x: unknown) => void
    ask.mockReturnValue(new Promise((f) => (give = f)))
    v.join()
    v.leave()
    give({ getAudioTracks: () => [track], getTracks: () => [track] })
    await flushPromises()
    expect([track.stop.mock.calls.length, v.mic.value, v.status.value]).toEqual([1, false, 'off'])
  })
  it('refused, says why', async () => {
    v.join()
    await get({ t: 'unvoice', why: 'Voice is full.' })
    expect([v.status.value, v.note.value, of('unvoice').length]).toEqual(['off', 'Voice is full.', 0])
    // What comes after is too late, and the server is told so.
    await get(voice([], { relay }))
    expect([v.status.value, of('unvoice').length]).toEqual(['off', 1])
  })
  it('without an answer, gives up', async () => {
    v.join()
    vi.advanceTimersByTime(21_000)
    expect([v.status.value, of('unvoice').length]).toEqual(['off', 1])
  })
  it('joins again before its pass runs out', async () => {
    await on()
    vi.advanceTimersByTime(7.5 * 3600e3 + 1000)
    expect(of('voice')).toHaveLength(2)
    await get(voice([], { relay }))
    vi.advanceTimersByTime(30_000)
    expect(v.status.value).toBe('on')
  })
})

describe('a new pass', () => {
  it('that is refused, or never comes, is asked for again while the call goes on', async () => {
    await on([caller('z')])
    vi.advanceTimersByTime(7.5 * 3600e3 + 1000)
    await get({ t: 'unvoice', why: 'Try again.', kept: true })
    expect([v.status.value, v.note.value]).toEqual(['on', ''])
    vi.advanceTimersByTime(301_000)
    expect(of('voice')).toHaveLength(3)
    vi.advanceTimersByTime(25_000)
    expect([v.status.value, of('unvoice').length]).toEqual(['on', 0])
    vi.advanceTimersByTime(301_000)
    expect(of('voice')).toHaveLength(4)
  })
})
describe('the microphone', () => {
  it('is not waited for', async () => {
    ask.mockReturnValue(new Promise(() => {}))
    await on([caller('z')])
    expect([v.status.value, v.mic.value]).toEqual(['on', false])
    void v.toggle()
    await flushPromises()
    expect([ask.mock.calls.length, v.note.value]).toEqual([1, expect.stringContaining('Allow')])
  })
  it('taken by something else says so, until it is back', async () => {
    await on()
    track.onmute()
    expect(v.note.value).toContain('Something else')
    track.onunmute()
    expect(v.note.value).toBe('')
  })
})

describe('connections', () => {
  it('asks for light sound, in few packets', async () => {
    await on([caller('z')])
    const p = Peer.all[0]!
    p.to('connected')
    await flushPromises()
    expect(p.encoding).toEqual({ maxBitrate: 24_000 })
    expect(light('a=rtpmap:111 opus/48000/2\r\na=fmtp:111 useinbandfec=1\r\n')).toBe(
      'a=rtpmap:111 opus/48000/2\r\na=ptime:40\r\na=fmtp:111 useinbandfec=1;usedtx=1\r\n',
    )
  })
  it('says how long packets are once, whatever the browser said', () => {
    const once = light('a=ptime:20\r\na=rtpmap:109 opus/48000/2\r\na=fmtp:109 stereo=1;useinbandfec=1\r\n')
    expect(once.match(/a=ptime:\d+/g)).toEqual(['a=ptime:40'])
    expect(light(once)).toBe(once)
  })
  it('go only through the relay, and the lower id calls', async () => {
    await on([caller('z'), caller('a')])
    expect(Peer.all).toHaveLength(1)
    expect(Peer.all[0]!.config).toMatchObject({ iceServers: [relay], iceTransportPolicy: 'relay' })
    const offer = of('sig')[0]
    expect(offer).toMatchObject({ to: 'z', kind: 'offer', sdp: 'offer useinbandfec=1;usedtx=1' })
    await get({ t: 'sig', from: 'z', call: 'other', kind: 'answer', sdp: 'x' })
    expect(Peer.all[0]!.remote).toBeUndefined()
    await get({ t: 'sig', from: 'z', call: offer.call, kind: 'answer', sdp: 'y' })
    expect(Peer.all[0]!.remote).toEqual({ type: 'answer', sdp: 'y' })
    await get({ t: 'sig', from: 'a', call: 'c2', kind: 'offer', sdp: 'o' })
    expect(of('sig')[1]).toMatchObject({ to: 'a', call: 'c2', kind: 'answer' })
    expect(Peer.all[1]!.transceivers[0].direction).toBe('sendrecv')
  })
  it('take no calls from strangers, or the wrong way round', async () => {
    await on([caller('z')])
    await get({ t: 'sig', from: 'a', call: 'c', kind: 'offer', sdp: 'o' })
    await get({ t: 'sig', from: 'z', call: 'c', kind: 'offer', sdp: 'o' })
    expect(Peer.all).toHaveLength(1)
  })
  it('end the moment someone is elsewhere', async () => {
    await on([caller('z')])
    await get(voice([]))
    expect(Peer.all[0]!.closed).toBe(true)
    await get(voice([caller('z')]))
    expect(Peer.all).toHaveLength(2)
  })
  it('that fail are tried again by the caller alone, not once they have left', async () => {
    await on([caller('z')])
    Peer.all[0]!.to('connected')
    expect(v.reached.has('z')).toBe(true)
    Peer.all[0]!.to('failed')
    expect(v.reached.has('z')).toBe(false)
    await get(voice([caller('z')]))
    expect(Peer.all).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1100)
    expect(Peer.all).toHaveLength(2)
    Peer.all[1]!.to('failed')
    await get(voice([]))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(Peer.all).toHaveLength(2)
    await get(voice([caller('a')]))
    await get({ t: 'sig', from: 'a', call: 'c', kind: 'offer', sdp: 'o' })
    Peer.all[2]!.to('failed')
    await vi.advanceTimersByTimeAsync(60_000)
    expect([Peer.all.length, Peer.all[2]!.closed]).toEqual([3, true])
  })
  it('never made are tried again', async () => {
    await on([caller('z')])
    await vi.advanceTimersByTimeAsync(17_000)
    expect([Peer.all.length, Peer.all[0]!.closed]).toEqual([2, true])
  })
  it('carry only what may be heard, each way', async () => {
    await on([caller('z', { send: false, hear: false })])
    const p = Peer.all[0]!
    expect([p.sent, sounds[0].muted]).toEqual([[null], true])
    await get(voice([caller('z', { send: true, hear: false })]))
    expect([p.sent.at(-1), sounds[0].muted]).toEqual([track, true])
    await get(voice([caller('z', { send: false, hear: true })]))
    expect([p.sent.at(-1), sounds[0].muted]).toEqual([null, false])
    v.volume('mz', 0.3)
    expect([sounds[0].volume, p.sent.length]).toEqual([0.3, 3])
  })
  it('that can not stop sending are ended', async () => {
    await on([caller('z')])
    Peer.all[0]!.transceivers[0].sender.replaceTrack = () => Promise.reject(new Error())
    await get(voice([caller('z', { send: false })]))
    expect(Peer.all[0]!.closed).toBe(true)
  })
})

describe('trouble', () => {
  it('a lost chat ends voice within seconds, and comes back as it was', async () => {
    await on([caller('z')])
    await v.toggle()
    up = false
    v.lost()
    vi.advanceTimersByTime(4000)
    expect(Peer.all[0]!.closed).toBe(false)
    vi.advanceTimersByTime(1500)
    expect([Peer.all[0]!.closed, v.status.value]).toEqual([true, 'joining'])
    up = true
    v.state(true, true)
    expect(sent.at(-1)).toEqual({ t: 'voice', muted: false, room: 'main' })
    await get(voice([caller('z')], { id: 'j', relay }))
    expect([v.status.value, v.muted.value, Peer.all.length]).toEqual(['on', false, 2])
  })
  it('a chat that stays away ends it, and lets go of the microphone', async () => {
    await on([caller('z')])
    await v.toggle()
    up = false
    v.lost()
    // Muting still works meanwhile.
    await v.toggle()
    expect([v.muted.value, track.enabled]).toEqual([true, false])
    vi.advanceTimersByTime(61_000)
    expect([v.status.value, track.stop.mock.calls.length, v.note.value]).toEqual(['off', 1, 'The connection was lost.'])
  })
  it('waking up, nobody is heard by surprise', async () => {
    await on()
    await v.toggle()
    vi.advanceTimersByTime(300)
    vi.setSystemTime(Date.now() + 3600e3)
    vi.advanceTimersByTime(300)
    expect([v.muted.value, track.enabled, of('mute').at(-1)]).toEqual([true, false, { t: 'mute', on: true }])
    expect(v.note.value).toContain('asleep')
  })
  it('sound that stopped, or was let through later, plays again', async () => {
    await on([caller('z', { hear: false })])
    const play = vi.spyOn(sounds[0], 'play')
    Peer.all[0]!.ontrack!({ track: {} })
    expect(play).toHaveBeenCalledTimes(1)
    await get(voice([caller('z')]))
    expect(play).toHaveBeenCalledTimes(2)
    sounds[0].onpause()
    expect(play).toHaveBeenCalledTimes(3)
  })
  it('a closed chat ends it', async () => {
    await on()
    v.state(false, false)
    expect([v.status.value, v.note.value, track.stop.mock.calls.length]).toEqual(['off', '', 1])
  })
  it('an unplugged microphone mutes', async () => {
    await on([caller('z')])
    await v.toggle()
    track.onended()
    await flushPromises()
    expect([v.muted.value, v.mic.value, Peer.all[0]!.sent.at(-1)]).toEqual([true, false, null])
    expect(v.note.value).toContain('stopped')
  })
  it('sound the browser holds back can be let through', async () => {
    await on([caller('z')])
    Sound.refuse = true
    Peer.all[0]!.ontrack!({ track: {} })
    await flushPromises()
    expect(v.silent.value).toBe(true)
    Sound.refuse = false
    v.unsilence()
    await flushPromises()
    expect(v.silent.value).toBe(false)
  })
  it('shows who speaks, and not for long after', async () => {
    await on([caller('z'), caller('y', { hear: false })])
    for (const p of Peer.all) p.source = { timestamp: 5, audioLevel: 0.5 }
    vi.advanceTimersByTime(250)
    expect([...v.speaking]).toEqual(['mz'])
    vi.advanceTimersByTime(250)
    expect([...v.speaking]).toEqual([])
  })
})
