import { env, runInDurableObject, SELF } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_VOICE, type FromClient, type FromServer, type TalkState } from '../../shared/talk'
import { relayOnly } from '../../worker/relay'
import { add, call, create, DB, emailLink, setup, state } from './helpers'

setup()
const sockets: WebSocket[] = []
let run = 0,
  passes = 0,
  ended: string[] = [],
  answer: () => Promise<Response> | Response
let real: typeof fetch
beforeEach(() => {
  real = vi.mocked(globalThis.fetch).getMockImplementation() as typeof fetch
  run++
  passes = 0
  ended = []
  answer = () =>
    Response.json(
      {
        iceServers: [
          { urls: ['stun:stun.cloudflare.com:3478'] },
          {
            urls: [
              'turn:turn.cloudflare.com:3478?transport=udp',
              'turn:turn.cloudflare.com:53?transport=udp',
              'turn:turn.cloudflare.com:3478?transport=tcp',
              'turns:turn.cloudflare.com:443?transport=tcp',
            ],
            username: `run${run}-user${++passes}`,
            credential: 'cred',
          },
        ],
      },
      { status: 201 },
    )
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (i, o) => {
    const u = new URL(i instanceof Request ? i.url : i)
    if (u.hostname !== 'rtc.live.cloudflare.com') return real(i, o)
    const r = new Request(i as RequestInfo, o)
    expect(r.headers.get('Authorization')).toBe('Bearer test-token')
    expect(u.pathname).toContain('/v1/turn/keys/test-key/credentials/')
    const gone = /credentials\/(.+)\/revoke$/.exec(u.pathname)
    if (gone) {
      // Sockets of the last test may still be closing.
      const [of, name] = gone[1]!.split('-')
      if (of === `run${run}`) ended.push(name!)
      return new Response(null, { status: 204 })
    }
    return answer()
  })
})
afterEach(() => {
  for (const s of sockets.splice(0)) s.close()
  vi.mocked(globalThis.fetch).mockImplementation(real)
})
async function join(token: string) {
  const r = await SELF.fetch('http://x/api/talk', {
    headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `table-talk, ${token}` },
  })
  const ws = r.webSocket!,
    got: FromServer[] = []
  ws.accept()
  sockets.push(ws)
  ws.addEventListener('message', (e) => void got.push(JSON.parse(e.data as string)))
  const of = <T extends FromServer['t']>(t: T) => got.filter((m): m is Extract<FromServer, { t: T }> => m.t === t)
  const me = {
    ws,
    got,
    of,
    async quiet() {
      for (let size = -1; size !== got.length;) {
        size = got.length
        await new Promise((f) => setTimeout(f, 40))
      }
    },
    async do(m: FromClient) {
      ws.send(JSON.stringify(m))
      await me.quiet()
    },
    /** Joins voice, and keeps its connection's id. */
    async speak(o: object = {}) {
      await me.do({ t: 'voice', muted: true, ...o })
      return me.voice()?.id
    },
    voice: () => of('voice').at(-1)!,
    /** Who they are connected to: > they send, < they hear. */
    links: () => Object.fromEntries(me.voice().callers.map((c) => [c.id, (c.send ? '>' : '') + (c.hear ? '<' : '')])),
    state: () => of('state').at(-1) as TalkState,
    error: () => of('no').at(-1)?.error,
  }
  await me.quiet()
  return me
}
async function playing() {
  const gm = await create(),
    pip = await add(gm, 'Pip'),
    mo = await add(gm, 'Mo'),
    s = await state(gm),
    id = (name: string): string => s.members.find((m: any) => m.name === name).id,
    dm = await join(gm)
  await dm.do({ t: 'open' })
  await dm.do({ t: 'room', name: 'Crypt', open: false })
  const crypt = dm.state().rooms.find((r) => r.name === 'Crypt')!.id
  return { gm, pip, mo, campaign: s.campaign.id as string, id, dm, crypt, pipIn: await join(pip), moIn: await join(mo) }
}
const all = async (...xs: { quiet(): Promise<void> }[]) => {
  for (const x of xs) await x.quiet()
}

describe('joining voice', () => {
  it('gives a relay pass once, and shows who is there', async () => {
    const t = await playing()
    await t.pipIn.do({ t: 'voice', muted: true })
    expect(t.pipIn.of('voice')[0]).toMatchObject({
      room: 'main',
      all: false,
      callers: [],
      relay: {
        urls: [
          'turn:turn.cloudflare.com:3478?transport=udp',
          'turn:turn.cloudflare.com:3478?transport=tcp',
          'turns:turn.cloudflare.com:443?transport=tcp',
        ],
        username: `run${run}-user1`,
        credential: 'cred',
      },
    })
    expect(t.pipIn.state().calls).toBe(true)
    const mo = await t.moIn.speak(),
      pip = t.pipIn.voice().id
    await t.pipIn.quiet()
    expect(t.pipIn.links()).toEqual({ [mo]: '><' })
    expect(t.moIn.links()).toEqual({ [pip]: '><' })
    expect(t.pipIn.voice().relay).toBeUndefined()
    await t.pipIn.do({ t: 'mute', on: false })
    await t.dm.quiet()
    expect(t.dm.state().rooms[0]!.voice).toEqual([
      { id: t.id('Pip'), dm: false, muted: false },
      { id: t.id('Mo'), dm: false, muted: true },
    ])
    expect(t.moIn.voice().callers[0]).toMatchObject({ member: t.id('Pip'), muted: false })
  })
  it('needs an open chat', async () => {
    const t = await playing()
    await t.dm.do({ t: 'close' })
    await t.pipIn.do({ t: 'voice', muted: true })
    expect(t.pipIn.of('unvoice').at(-1)!.why).toBe('The chat is closed.')
    expect(passes).toBe(0)
  })
  it('says so when no pass can be had, and can be tried again', async () => {
    const t = await playing()
    for (const bad of [
      () => new Response('no', { status: 500 }),
      () => Response.json({ iceServers: [] }, { status: 201 }),
      () => Promise.reject(new Error('down')),
    ]) {
      answer = bad
      await t.pipIn.do({ t: 'voice', muted: true })
      expect(t.pipIn.of('unvoice').at(-1)!.why).toContain('Voice could not be started')
    }
    expect(t.pipIn.of('voice')).toEqual([])
    expect(t.dm.state().rooms[0]!.voice).toEqual([])
    // Nothing was used up.
    const { count } = (await DB.prepare('SELECT count FROM chat_usage WHERE scope = ?')
      .bind(`voice:${t.campaign}`)
      .first<{ count: number }>())!
    expect(count).toBe(0)
  })
  it('keeps what they had when a new pass is refused, and all of it with one', async () => {
    const t = await playing(),
      give = answer
    await t.dm.speak({ muted: false })
    await t.dm.do({ t: 'aloud', on: true })
    await t.dm.do({ t: 'stand', room: t.crypt })
    answer = () => new Response('no', { status: 500 })
    await t.dm.do({ t: 'voice', muted: false, room: t.crypt })
    expect(t.dm.of('unvoice').at(-1)).toMatchObject({ kept: true })
    expect([ended, t.dm.state().rooms.find((r) => r.id === t.crypt)!.voice!.length]).toEqual([[], 1])
    // Muted and moved since it was asked for.
    answer = give
    await t.dm.do({ t: 'mute', on: true })
    await t.dm.do({ t: 'voice', muted: false, room: 'main' })
    expect(t.dm.voice()).toMatchObject({ room: t.crypt, all: true })
    expect(t.dm.state().rooms.find((r) => r.id === t.crypt)!.voice).toMatchObject([{ muted: true }])
    expect(ended).toEqual(['user1'])
  })
  it('too often in a day by one person is refused, and nobody else', async () => {
    const t = await playing()
    await DB.prepare("INSERT OR REPLACE INTO chat_usage VALUES (?, date('now'), 100000)")
      .bind(`voice:${t.campaign}:${t.id('Pip')}`)
      .run()
    await t.pipIn.do({ t: 'voice', muted: true })
    expect(t.pipIn.of('unvoice').at(-1)!.why).toContain('tomorrow')
    await t.moIn.speak()
    expect(t.moIn.of('voice').length).toBeGreaterThan(0)
  })
  it('is refused when the site has no relay', async () => {
    const t = await playing()
    await runInDurableObject(env.TALK.getByName(t.campaign), (i) => {
      ;(i as any).env = { ...(i as any).env, TURN_KEY_TOKEN: undefined }
    })
    await t.pipIn.do({ t: 'voice', muted: true })
    expect(t.pipIn.of('unvoice')).toHaveLength(1)
    expect((await join(t.mo)).state().calls).toBe(false)
  })
  it('in a second place ends the first, and its pass', async () => {
    const t = await playing()
    await t.pipIn.speak()
    const other = await join(t.pip)
    await other.speak()
    await t.pipIn.quiet()
    expect(t.pipIn.of('unvoice').at(-1)!.why).toContain('somewhere else')
    expect(ended).toEqual(['user1'])
    expect(t.dm.state().rooms[0]!.voice).toHaveLength(1)
    // Joining again on the same page is a fresh start.
    const was = other.voice().id
    expect(await other.speak()).not.toBe(was)
    expect(ended).toEqual(['user1', 'user2'])
  })
  it('left before the pass came is not joined', async () => {
    const t = await playing(),
      give = answer
    let go!: () => void
    const wait = new Promise<void>((f) => (go = f))
    answer = async () => (await wait, give())
    await t.pipIn.do({ t: 'voice', muted: true })
    await t.pipIn.do({ t: 'unvoice' })
    go()
    await vi.waitFor(() => expect(ended).toEqual(['user1']))
    await t.pipIn.quiet()
    expect(t.pipIn.of('voice')).toEqual([])
  })
  it('has room for a few, and daily limits', async () => {
    const t = await playing()
    await t.pipIn.speak()
    await runInDurableObject(env.TALK.getByName(t.campaign), (i, s) => {
      const ws = s.getWebSockets().find((x) => x.deserializeAttachment().voice)!,
        w = ws.deserializeAttachment()
      ;(i as any).seats = () =>
        Array.from({ length: MAX_VOICE }, (_, n) => [ws, { ...w, id: `x${n}`, voice: { ...w.voice, id: `v${n}` } }])
    })
    await t.moIn.do({ t: 'voice', muted: true })
    expect(t.moIn.of('unvoice').at(-1)!.why).toContain('full')
    const u = await playing()
    await DB.prepare("INSERT OR REPLACE INTO chat_usage VALUES (?, date('now'), 100000)")
      .bind(`voice:${u.campaign}`)
      .run()
    await u.pipIn.do({ t: 'voice', muted: true })
    expect(u.pipIn.of('unvoice').at(-1)!.why).toContain('tomorrow')
  })
  it('too often is refused', async () => {
    const t = await playing()
    for (let i = 0; i < 8; i++) await t.pipIn.do({ t: 'voice', muted: true })
    expect(passes).toBeLessThan(8)
    expect(t.pipIn.of('unvoice').at(-1)!.why).toContain('Wait')
  })
})

describe('voice follows the chat', () => {
  it('a move takes a voice along at once', async () => {
    const t = await playing(),
      pip = await t.pipIn.speak(),
      mo = await t.moIn.speak()
    await t.dm.do({ t: 'move', member: t.id('Pip'), room: t.crypt })
    await all(t.pipIn, t.moIn)
    expect([t.pipIn.links(), t.moIn.links(), t.pipIn.voice().room]).toEqual([{}, {}, t.crypt])
    // The others must not see the private room, or who speaks in it.
    expect(JSON.stringify(t.moIn.state())).not.toContain(t.crypt)
    expect(t.moIn.state().rooms[0]!.voice).toEqual([{ id: t.id('Mo'), dm: false, muted: true }])
    await t.dm.do({ t: 'gather', room: 'main', members: [t.id('Pip'), t.id('Mo')] })
    await all(t.pipIn, t.moIn)
    expect([t.pipIn.links(), t.moIn.links()]).toEqual([{ [mo]: '><' }, { [pip]: '><' }])
  })
  it('walking, a closed door and a removed room too', async () => {
    const t = await playing(),
      pip = await t.pipIn.speak()
    await t.moIn.speak()
    await t.dm.do({ t: 'room', name: 'Hall', open: true })
    const hall = t.dm.state().rooms.find((r) => r.name === 'Hall')!.id
    await t.pipIn.do({ t: 'go', room: hall })
    await t.moIn.quiet()
    expect(t.moIn.links()).toEqual({})
    await t.dm.do({ t: 'remove', room: hall })
    await t.moIn.quiet()
    expect(t.moIn.links()).toEqual({ [pip]: '><' })
  })
  it('closing the chat, a new link or leaving the party ends it', async () => {
    const t = await playing()
    await t.pipIn.speak()
    await t.moIn.speak()
    await t.dm.speak()
    await call('POST', `/dm/members/${t.id('Pip')}/link`, t.gm)
    await t.moIn.quiet()
    expect(ended).toEqual(['user1'])
    expect(t.moIn.voice().callers).toHaveLength(1)
    await t.dm.do({ t: 'close' })
    await t.moIn.quiet()
    expect(t.moIn.of('unvoice').at(-1)!.why).toBe('The chat was closed.')
    await vi.waitFor(() => expect(ended.sort()).toEqual(['user1', 'user2', 'user3']))
    await t.dm.do({ t: 'open' })
    expect(t.dm.state().rooms[0]!.voice).toEqual([])
  })
  it('a lost connection leaves voice, and its pass ends', async () => {
    const t = await playing()
    await t.pipIn.speak()
    await t.moIn.speak()
    t.pipIn.ws.close(1000)
    await vi.waitFor(() => expect(ended).toEqual(['user1']))
    await t.moIn.quiet()
    expect(t.moIn.links()).toEqual({})
    await t.moIn.do({ t: 'unvoice' })
    expect(ended).toEqual(['user1', 'user2'])
    await t.dm.quiet()
    expect(t.dm.state().rooms[0]!.voice).toEqual([])
  })
})

describe('the DM in voice', () => {
  it('stands in one room, and may be heard in all', async () => {
    const t = await playing(),
      pip = await t.pipIn.speak(),
      mo = await t.moIn.speak()
    await t.dm.do({ t: 'move', member: t.id('Mo'), room: t.crypt })
    const dm = await t.dm.speak()
    await all(t.pipIn, t.moIn)
    expect([t.dm.links(), t.pipIn.links(), t.moIn.links()]).toEqual([
      { [pip]: '><', [mo]: '' },
      { [dm]: '><' },
      { [dm]: '' },
    ])
    await t.dm.do({ t: 'aloud', on: true })
    await all(t.pipIn, t.moIn)
    expect([t.dm.links(), t.pipIn.links(), t.moIn.links()]).toEqual([
      { [pip]: '><', [mo]: '>' },
      { [dm]: '><' },
      { [dm]: '<' },
    ])
    await t.dm.do({ t: 'aloud', on: false })
    await t.dm.do({ t: 'stand', room: t.crypt })
    await all(t.pipIn, t.moIn)
    expect([t.dm.links(), t.pipIn.links(), t.moIn.links()]).toEqual([
      { [pip]: '', [mo]: '><' },
      { [dm]: '' },
      { [dm]: '><' },
    ])
    // Seen where they stand.
    expect(t.moIn.state().rooms.find((r) => r.id === t.crypt)!.voice).toContainEqual({
      id: t.id('Dee'),
      dm: true,
      muted: true,
    })
    // Not heard: nothing about them is told.
    await t.dm.do({ t: 'mute', on: false })
    await t.pipIn.quiet()
    expect(t.pipIn.voice().callers).toMatchObject([{ id: dm, muted: true }])
    await t.dm.do({ t: 'remove', room: t.crypt })
    expect(t.dm.voice().room).toBe('main')
  })
  it('joins in a chosen room', async () => {
    const t = await playing()
    await t.dm.speak({ room: t.crypt })
    expect(t.dm.voice().room).toBe(t.crypt)
    await t.dm.do({ t: 'unvoice' })
    await t.dm.speak({ room: 'nowhere' })
    expect(t.dm.voice().room).toBe('main')
  })
  it('alone may stand anywhere or speak to all', async () => {
    const t = await playing()
    await t.pipIn.speak({ room: t.crypt })
    expect(t.pipIn.voice().room).toBe('main')
    for (const m of [
      { t: 'stand', room: t.crypt },
      { t: 'aloud', on: true },
    ] as FromClient[]) {
      t.pipIn.got.length = 0
      await t.pipIn.do(m)
      expect(t.pipIn.error()).toBe('Only the DM can do that.')
    }
  })
  it('by an emailed link speaks as a player', async () => {
    const t = await playing(),
      mail = await join(await emailLink(t.gm))
    await mail.speak({ room: t.crypt })
    expect(mail.voice().room).toBe('main')
    await t.dm.speak()
    expect(mail.of('unvoice')).toEqual([])
  })
})

describe('signals', () => {
  const sdp = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n'
  it('pass between those who are connected, and nobody else', async () => {
    const t = await playing(),
      pip = await t.pipIn.speak(),
      mo = await t.moIn.speak()
    const sig = { t: 'sig', call: 'c1', kind: 'offer', sdp } as const
    await t.pipIn.do({ ...sig, to: mo })
    await t.moIn.quiet()
    expect(t.moIn.of('sig')).toEqual([{ ...sig, from: pip }])
    await t.dm.do({ t: 'move', member: t.id('Mo'), room: t.crypt })
    await t.pipIn.do({ ...sig, to: mo })
    await t.moIn.quiet()
    expect(t.moIn.of('sig')).toHaveLength(1)
    // Someone not in voice.
    await t.dm.do({ ...sig, to: mo })
    await t.moIn.quiet()
    expect(t.moIn.of('sig')).toHaveLength(1)
    expect(t.pipIn.error()).toBeUndefined()
  })
  it('must be well formed', async () => {
    const t = await playing()
    await t.pipIn.speak()
    const mo = await t.moIn.speak()
    for (const bad of [{ kind: 'x' }, { call: '' }, { sdp: 5 }, { sdp: 'x'.repeat(7001) }]) {
      await t.pipIn.do({ t: 'sig', to: mo, call: 'c', kind: 'offer', sdp, ...bad } as any)
      await t.moIn.quiet()
      expect(t.moIn.of('sig')).toEqual([])
    }
  })
  it('carry no address but the relay', () => {
    const out = relayOnly(
      [
        'v=0',
        'o=- 1 2 IN IP4 192.168.1.5',
        'c=IN IP4 203.0.113.9',
        'a=rtcp:50000 IN IP4 203.0.113.9',
        'a=candidate:1 1 udp 1 192.168.1.5 5000 typ host generation 0',
        'a=candidate:2 1 udp 1 203.0.113.9 5000 typ srflx raddr 192.168.1.5 rport 5000',
        'a=candidate:3 1 udp 1 104.30.1.1 6000 typ relay raddr 203.0.113.9 rport 5000 generation 0',
        'A=candidate:4 1 udp 1 203.0.113.9 5000 typ host',
        'a=candidate:5 1 udp 1 203.0.113.9 5000 typ host typ relay',
        'a=ice-ufrag:abcd',
        '',
      ].join('\n'),
    )
    expect(out).not.toContain('203.0.113.9')
    expect(out).not.toContain('192.168')
    expect(out).toContain('a=candidate:3 1 udp 1 104.30.1.1 6000 typ relay raddr 0.0.0.0 rport 9 generation 0\r\n')
    expect(out).toContain('a=ice-ufrag:abcd\r\n')
  })
})
