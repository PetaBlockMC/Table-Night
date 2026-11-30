import { env, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_ROOMS, type FromClient, type FromServer, type TalkMessage, type TalkState } from '../../shared/talk'
import { add, call, create, cron, DB, emailLink, setup, state } from './helpers'

setup()
const sockets: WebSocket[] = []
afterEach(() => {
  for (const s of sockets.splice(0)) s.close()
})
let n = 0

/** Someone with the chat open: what they can see now, and everything they were sent. */
async function join(token: string, half = false) {
  const r = await SELF.fetch('http://x/api/talk', {
    headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `table-talk, ${token}` },
  })
  if (!r.webSocket) throw new Error(`refused: ${r.status}`)
  const ws = r.webSocket,
    got: FromServer[] = []
  let closed = 0
  // A stubborn one never answers a close.
  ws.accept(half ? { allowHalfOpen: true } : undefined)
  sockets.push(ws)
  ws.addEventListener('message', (e) => void (e.data !== 'pong' && got.push(JSON.parse(e.data as string))))
  ws.addEventListener('close', (e) => void (closed = e.code))
  const me = {
    ws,
    got,
    /** Waits until everything sent so far, by anyone, has been answered. */
    async quiet() {
      let size = -1
      while (size !== got.length) {
        size = got.length
        await new Promise((f) => setTimeout(f, 25))
      }
      return me
    },
    async do(m: FromClient) {
      got.length = 0
      ws.send(JSON.stringify(m))
      await me.quiet()
    },
    say: (room: string, text: string, key = `k${n++}`) => me.do({ t: 'say', room, text, key }),
    state: () => got.findLast((m) => m.t === 'state') as TalkState,
    heard: () => got.flatMap((m) => (m.t === 'msg' ? [m.message.text] : [])),
    error: () => got.flatMap((m) => (m.t === 'no' ? [m.error] : []))[0],
    log: (room?: string) =>
      (
        got.findLast((m) => m.t === 'log' && (!room || m.room === room)) as { messages: TalkMessage[] } | undefined
      )?.messages.map((m) => m.text),
    closed: () => closed,
  }
  await me.quiet()
  return me
}
type Joined = Awaited<ReturnType<typeof join>>
const room = (p: Joined, name: string) => p.state().rooms.find((r) => r.name === name)!.id
async function table() {
  const gm = await create(),
    pip = await add(gm, 'Pip'),
    mo = await add(gm, 'Mo'),
    s = await state(gm),
    id = (name: string): string => s.members.find((m: any) => m.name === name).id
  return { gm, pip, mo, campaign: s.campaign.id as string, pipId: id('Pip'), moId: id('Mo'), gmId: id('Dee') }
}
/** The chat open, with a private Crypt. */
async function playing() {
  const t = await table(),
    dm = await join(t.gm)
  await dm.do({ t: 'open' })
  await dm.do({ t: 'room', name: 'Crypt', open: false })
  const crypt = room(dm, 'Crypt'),
    pip = await join(t.pip),
    mo = await join(t.mo)
  await dm.quiet()
  return { ...t, dm, pipIn: pip, moIn: mo, crypt }
}

describe('connecting', () => {
  it('needs a real private link, and keeps it out of the address', async () => {
    const { gm } = await table()
    const get = (headers: Record<string, string>) => SELF.fetch('http://x/api/talk', { headers })
    expect((await get({ Upgrade: 'websocket' })).status).toBe(401)
    expect(
      (await get({ Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `table-talk, ${'x'.repeat(32)}` })).status,
    ).toBe(401)
    expect((await get({ 'Sec-WebSocket-Protocol': `table-talk, ${gm}` })).status).toBe(400)
    const r = await get({ Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `table-talk, ${gm}` })
    expect(r.status).toBe(101)
    expect(r.headers.get('Sec-WebSocket-Protocol')).toBe('table-talk')
    r.webSocket!.accept()
    r.webSocket!.close()
  })
  it('stores nothing until the DM opens it', async () => {
    const t = await table(),
      pip = await join(t.pip)
    expect(pip.state()).toMatchObject({ open: false, rooms: [], room: null })
    await runInDurableObject(env.TALK.getByName(t.campaign), (_i, s) => {
      expect(s.storage.sql.exec("SELECT count(*) AS n FROM sqlite_master WHERE name = 'rooms'").one().n).toBe(0)
    })
    await pip.say('main', 'hello?')
    expect(pip.error()).toBe('The chat is closed.')
  })
  it('tells everyone the moment the DM opens it', async () => {
    const t = await table(),
      pip = await join(t.pip),
      dm = await join(t.gm)
    await dm.do({ t: 'open' })
    await pip.quiet()
    expect(pip.state()).toMatchObject({ open: true, room: 'main', rooms: [{ id: 'main', here: [t.pipId] }] })
    expect(dm.state()).toMatchObject({ open: true, room: null, online: [t.pipId] })
  })
  it('names can hold any letters', async () => {
    const gm = await create(),
      zoe = await join(await add(gm, 'Zoë 🐉')),
      dm = await join(gm)
    await dm.do({ t: 'open' })
    await zoe.say('main', 'hi')
    expect((zoe.got.find((m) => m.t === 'msg') as any).message.name).toBe('Zoë 🐉')
  })
  it('keeps at most five connections each, closing the oldest', async () => {
    const t = await table(),
      all: Joined[] = []
    for (let i = 0; i < 6; i++) all.push(await join(t.pip))
    await all[5]!.quiet()
    expect(all.map((x) => x.closed())).toEqual([4001, 0, 0, 0, 0, 0])
  })
})

describe('powers', () => {
  it("every control is the DM's own, and an emailed DM link has none", async () => {
    const t = await playing(),
      mail = await join(await emailLink(t.gm))
    const all: FromClient[] = [
      { t: 'open' },
      { t: 'close' },
      { t: 'lock', on: true },
      { t: 'all', text: 'x', key: 'a' },
      { t: 'read', room: t.crypt },
      { t: 'room', name: 'Mine', open: true },
      { t: 'remove', room: t.crypt },
      { t: 'guest', room: t.crypt, member: t.pipId, on: true },
      { t: 'move', member: t.pipId, room: t.crypt },
      { t: 'gather', room: t.crypt, members: [t.pipId] },
    ]
    for (const p of [t.pipIn, mail])
      for (const m of all) {
        await p.do(m)
        expect(p.error(), m.t).toBe('Only the DM can do that.')
      }
    await t.dm.do({ t: 'read', room: t.crypt })
    expect(t.dm.log()).toEqual([])
    expect(mail.got.some((m) => m.t === 'state' && m.rooms.some((r) => r.id === t.crypt))).toBe(false)
  })
  it('one campaign never reaches another', async () => {
    const a = await playing(),
      b = await playing()
    await a.pipIn.say('main', 'ours')
    await b.dm.quiet()
    expect(b.dm.heard()).toEqual([])
    await b.dm.do({ t: 'read', room: a.crypt })
    expect(b.dm.error()).toBe('That room is gone.')
  })
  it('closes a connection that sends something unreadable', async () => {
    const t = await playing()
    for (const [p, bad] of [
      [t.pipIn, 'nope'],
      [t.moIn, JSON.stringify({ t: 'say', room: 'main', text: 'x'.repeat(9000), key: 'k' })],
    ] as const) {
      p.ws.send(bad)
      await p.quiet()
      expect(p.closed()).toBe(1008)
    }
  })
  it('refuses odd values without harm', async () => {
    const t = await playing()
    for (const m of [
      { t: 'move', member: {}, room: 'main' },
      { t: 'move', member: t.pipId, room: {} },
      { t: 'room', name: '  ', open: true },
      { t: 'room', name: 'x'.repeat(41), open: true },
      { t: 'gather', room: 'main', members: 'all' },
      { t: 'remove', room: 'main' },
      { t: 'nonsense' },
      { t: 'say', room: 'main', text: 'x'.repeat(1001), key: 'k' },
      { t: 'say', room: 'main', text: 'x', key: { a: 1 } },
    ]) {
      await t.dm.do(m as any)
      expect(t.dm.error(), JSON.stringify(m).slice(0, 60)).toBeTruthy()
    }
    expect(t.dm.closed()).toBe(0)
  })
})

describe('rooms', () => {
  it('a private room is unseen and unheard by everyone outside it', async () => {
    const t = await playing()
    await t.dm.do({ t: 'move', member: t.pipId, room: t.crypt })
    await t.pipIn.say(t.crypt, 'it is dark')
    await t.moIn.quiet()
    expect(t.pipIn.heard()).toEqual(['it is dark'])
    expect(t.dm.heard()).toEqual(['it is dark'])
    expect(JSON.stringify(t.moIn.got)).not.toMatch(/dark|Crypt/)
    expect(t.moIn.state().rooms.map((r) => [r.name, r.here])).toEqual([['The table', [t.moId]]])
    await t.moIn.do({ t: 'go', room: t.crypt })
    expect(t.moIn.error()).toBe('That room is gone.')
    await t.moIn.say(t.crypt, 'let me in')
    expect(t.moIn.error()).toMatch('Nothing was sent')
  })
  it('someone let in later hears only what follows', async () => {
    const t = await playing()
    await t.dm.do({ t: 'move', member: t.pipId, room: t.crypt })
    await t.pipIn.say(t.crypt, 'a secret')
    await t.dm.do({ t: 'move', member: t.moId, room: t.crypt })
    await t.moIn.quiet()
    expect(t.moIn.log(t.crypt)).toEqual([])
    await t.pipIn.say(t.crypt, 'oh, hello')
    const again = await join(t.mo)
    expect(again.log(t.crypt)).toEqual(['oh, hello'])
  })
  it('someone removed and let back in does not get what they missed', async () => {
    const t = await playing()
    await t.dm.do({ t: 'move', member: t.pipId, room: t.crypt })
    await t.dm.do({ t: 'move', member: t.moId, room: t.crypt })
    await t.dm.do({ t: 'guest', room: t.crypt, member: t.moId, on: false })
    await t.moIn.quiet()
    expect(t.moIn.state().room).toBe('main')
    await t.pipIn.say(t.crypt, 'a secret')
    await t.dm.do({ t: 'move', member: t.moId, room: t.crypt })
    await t.moIn.quiet()
    expect(t.moIn.log(t.crypt)).toEqual([])
  })
  it('opening a private room keeps what was said there private', async () => {
    const t = await playing()
    await t.dm.do({ t: 'move', member: t.pipId, room: t.crypt })
    await t.pipIn.say(t.crypt, 'a secret')
    await t.dm.do({ t: 'room', id: t.crypt, name: 'Crypt', open: true })
    await t.moIn.do({ t: 'go', room: t.crypt })
    expect(t.moIn.log(t.crypt)).toEqual([])
    expect((await join(t.pip)).log(t.crypt)).toEqual(['a secret'])
    // Closing it again keeps both of them inside, each with what they could read.
    await t.pipIn.say(t.crypt, 'come in')
    await t.dm.do({ t: 'room', id: t.crypt, name: 'Crypt', open: false })
    expect((await join(t.mo)).log(t.crypt)).toEqual(['come in'])
    expect((await join(t.pip)).log(t.crypt)).toEqual(['a secret', 'come in'])
  })
  it('players walk between rooms they may enter, unless the DM locks them', async () => {
    const t = await playing()
    await t.dm.do({ t: 'room', name: 'Tavern', open: true })
    const tavern = room(t.dm, 'Tavern')
    await t.pipIn.do({ t: 'go', room: tavern })
    expect(t.pipIn.state().room).toBe(tavern)
    expect(t.pipIn.got.find((m) => m.t === 'moved')).toEqual({ t: 'moved', room: tavern, by: 'me' })
    await t.dm.do({ t: 'lock', on: true })
    await t.pipIn.do({ t: 'go', room: 'main' })
    expect(t.pipIn.error()).toBe('Only the DM can move people now.')
    await t.dm.do({ t: 'move', member: t.pipId, room: 'main' })
    await t.pipIn.quiet()
    expect(t.pipIn.state().room).toBe('main')
  })
  it('a message typed before being moved is not said in the wrong room', async () => {
    const t = await playing()
    await t.dm.do({ t: 'move', member: t.pipId, room: t.crypt })
    await t.pipIn.say('main', 'meant for the table')
    expect(t.pipIn.error()).toBe('You are in another room now. Nothing was sent.')
    await t.moIn.quiet()
    expect(t.moIn.heard()).toEqual([])
  })
  it('gathers everyone, including those away, and sends them back when the room goes', async () => {
    const t = await playing()
    t.moIn.ws.close()
    await t.dm.do({ t: 'gather', room: t.crypt, members: [t.pipId, t.moId] })
    expect((await join(t.mo)).state().room).toBe(t.crypt)
    await t.dm.do({ t: 'remove', room: t.crypt })
    await t.pipIn.quiet()
    expect(t.pipIn.state()).toMatchObject({ room: 'main' })
    expect(t.dm.state().rooms.map((r) => r.name)).toEqual(['The table'])
  })
  it('the DM can speak in any room, and to all of them at once', async () => {
    const t = await playing()
    await t.dm.do({ t: 'move', member: t.pipId, room: t.crypt })
    await t.dm.say(t.crypt, 'a whisper')
    await t.dm.do({ t: 'all', text: 'Roll initiative', key: 'r' })
    await t.pipIn.quiet()
    await t.moIn.quiet()
    expect(t.pipIn.heard()).toEqual(['a whisper', 'Roll initiative'])
    expect(t.moIn.heard()).toEqual(['Roll initiative'])
  })
  it('holds a limited number of rooms', async () => {
    const t = await playing()
    for (let i = 2; i < MAX_ROOMS; i++) await t.dm.do({ t: 'room', name: `R${i}`, open: true })
    await t.dm.do({ t: 'room', name: 'One more', open: true })
    expect(t.dm.error()).toBe(`There can be ${MAX_ROOMS} rooms at most.`)
  })
})

describe('messages', () => {
  it('the same message sent again is said once', async () => {
    const t = await playing()
    await t.pipIn.say('main', 'hello', 'same')
    await t.pipIn.say('main', 'hello', 'same')
    expect((await join(t.mo)).log('main')).toEqual(['hello'])
  })
  it('keeps its key to whoever said it', async () => {
    const t = await playing()
    await t.pipIn.say('main', 'hello', 'mine')
    await t.moIn.quiet()
    expect((t.pipIn.got.find((m) => m.t === 'msg') as any).message.key).toBe('mine')
    expect(JSON.stringify(t.moIn.got)).not.toContain('"key"')
  })
  it('slows down someone sending too many', async () => {
    const t = await playing()
    for (let i = 0; i < 15; i++) t.pipIn.ws.send(JSON.stringify({ t: 'say', room: 'main', text: `${i}`, key: `z${i}` }))
    await t.pipIn.say('main', 'again')
    expect(t.pipIn.error()).toBe('Slow down a little.')
  })
  it('closing forgets every message and place, but keeps rooms for next time', async () => {
    const t = await playing()
    await t.dm.do({ t: 'move', member: t.pipId, room: t.crypt })
    await t.dm.do({ t: 'guest', room: t.crypt, member: t.moId, on: true })
    await t.pipIn.say(t.crypt, 'a secret')
    await t.dm.do({ t: 'close' })
    await t.pipIn.quiet()
    expect(t.pipIn.state()).toMatchObject({ open: false, rooms: [] })
    await t.dm.do({ t: 'open' })
    expect(t.dm.state().rooms.map((r) => [r.name, r.guests])).toEqual([
      ['The table', []],
      ['Crypt', [t.moId]],
    ])
    expect(t.dm.state().places).toEqual({})
    await t.dm.do({ t: 'read', room: t.crypt })
    expect(t.dm.log()).toEqual([])
  })
  it('a chat left open closes after a day without a message', async () => {
    const t = await playing(),
      stub = env.TALK.getByName(t.campaign)
    await t.pipIn.say('main', 'hello')
    const later = Date.now() + 20 * 3600e3
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later)
    await runDurableObjectAlarm(stub)
    await t.pipIn.quiet()
    expect(t.pipIn.got.some((m) => m.t === 'state' && !m.open)).toBe(false)
    clock.mockReturnValue(later + 5 * 3600e3)
    await runDurableObjectAlarm(stub)
    await t.pipIn.quiet()
    expect(t.pipIn.state().open).toBe(false)
  })
})

describe('keeping in step with the party', () => {
  it('a new link, or leaving the party, ends open connections', async () => {
    const t = await playing()
    await call('POST', `/dm/members/${t.pipId}/link`, t.gm)
    await call('DELETE', `/dm/members/${t.moId}`, t.gm)
    await t.dm.quiet()
    await t.pipIn.quiet()
    expect([t.pipIn.closed(), t.moIn.closed(), t.dm.closed()]).toEqual([4001, 4001, 0])
    expect(t.dm.state().online).toEqual([])
    await expect(join(t.pip)).rejects.toThrow('401')
  })
  it('a new name is used at once', async () => {
    const t = await playing()
    await call('PATCH', `/dm/members/${t.pipId}`, t.gm, { name: 'Pippa' })
    await t.pipIn.say('main', 'hi')
    expect((t.pipIn.got.find((m) => m.t === 'msg') as any).message.name).toBe('Pippa')
  })
  it('deleting the campaign, or its year ending, erases the chat', async () => {
    for (const end of [
      (t: any) => call('DELETE', '/dm/campaign', t.gm),
      async (t: any) => {
        await DB.prepare('UPDATE campaigns SET year = 2020 WHERE id = ?').bind(t.campaign).run()
        await cron()
      },
    ]) {
      const t = await playing()
      await t.pipIn.say('main', 'hello')
      await end(t)
      await t.pipIn.quiet()
      expect(t.pipIn.closed()).toBe(4001)
      await runInDurableObject(env.TALK.getByName(t.campaign), (_i, s) => {
        expect(s.storage.sql.exec("SELECT count(*) AS n FROM sqlite_master WHERE name = 'messages'").one().n).toBe(0)
      })
    }
  })
})

describe('what a review found', () => {
  it('a connection that was closed can do nothing more', async () => {
    const t = await table(),
      dm = await join(t.gm),
      pip = await join(t.pip, true)
    await dm.do({ t: 'open' })
    await call('POST', `/dm/members/${t.pipId}/link`, t.gm)
    await pip.quiet()
    expect(pip.closed()).toBe(4001)
    await pip.say('main', 'still here')
    expect(dm.heard()).toEqual([])
    const old = await join(t.gm, true)
    await old.quiet()
    await call('DELETE', '/dm/campaign', t.gm)
    await old.quiet()
    await old.do({ t: 'open' })
    await runInDurableObject(env.TALK.getByName(t.campaign), (_i, s) => {
      expect(s.storage.sql.exec("SELECT count(*) AS n FROM sqlite_master WHERE name = 'messages'").one().n).toBe(0)
    })
  })
  it("an emailed copy of the DM's link can't crowd out the DM", async () => {
    const t = await playing(),
      link = await emailLink(t.gm)
    for (let i = 0; i < 6; i++) await join(link)
    await t.dm.quiet()
    expect(t.dm.closed()).toBe(0)
  })
  it('a connection let in just as its link ended does not last', async () => {
    const t = await playing()
    const late = await env.TALK.getByName(t.campaign).fetch('https://talk/', {
      headers: {
        Upgrade: 'websocket',
        'X-Who': JSON.stringify({ id: t.pipId, name: 'Pip', dm: false, hash: 'ended', campaign: t.campaign }),
      },
    })
    expect(late.status).toBe(401)
    expect(late.webSocket).toBeNull()
    await t.dm.do({ t: 'lock', on: false })
    expect(t.dm.state().online).toHaveLength(2)
  })
  it('every hour, links that have ended since are let go, and a deleted campaign is erased', async () => {
    const t = await playing(),
      mail = await join(await emailLink(t.pip)),
      stub = env.TALK.getByName(t.campaign)
    await DB.prepare("UPDATE email_links SET expires = '2020-01-01'").run()
    await runDurableObjectAlarm(stub)
    await mail.quiet()
    expect([mail.closed(), t.pipIn.closed()]).toEqual([4001, 0])
    await DB.prepare('DELETE FROM campaigns WHERE id = ?').bind(t.campaign).run()
    await runDurableObjectAlarm(stub)
    await t.pipIn.quiet()
    expect(t.pipIn.closed()).toBe(4001)
    await runInDurableObject(stub, (_i, s) => {
      expect(s.storage.sql.exec("SELECT count(*) AS n FROM sqlite_master WHERE name = 'messages'").one().n).toBe(0)
    })
  })
  it('moving someone out of a private room ends the way in that moving them made', async () => {
    const t = await playing()
    await t.dm.do({ t: 'guest', room: t.crypt, member: t.pipId, on: true })
    for (const r of [t.crypt, 'main']) await t.dm.do({ t: 'gather', room: r, members: [t.pipId, t.moId] })
    await t.moIn.quiet()
    await t.pipIn.quiet()
    expect(t.moIn.state().rooms.map((r) => r.name)).toEqual(['The table'])
    // One chosen by name stays chosen.
    expect(t.pipIn.state().rooms.map((r) => r.name)).toEqual(['The table', 'Crypt'])
  })
  it('closing a door leaves only those inside', async () => {
    const t = await playing()
    await t.dm.do({ t: 'guest', room: t.crypt, member: t.moId, on: true })
    await t.dm.do({ t: 'room', id: t.crypt, name: 'Crypt', open: true })
    await t.pipIn.do({ t: 'go', room: t.crypt })
    await t.dm.do({ t: 'room', id: t.crypt, name: 'Crypt', open: false })
    await t.pipIn.say(t.crypt, 'just us now')
    await t.moIn.do({ t: 'go', room: t.crypt })
    expect(t.moIn.error()).toBe('That room is gone.')
    expect(t.dm.state().rooms[1]!.guests).toEqual([t.pipId])
  })
  it('a message sent again is answered, even from another room', async () => {
    const t = await playing()
    await t.pipIn.say('main', 'hello', 'once')
    await t.dm.do({ t: 'move', member: t.pipId, room: t.crypt })
    await t.pipIn.say('main', 'hello', 'once')
    expect(t.pipIn.got).toEqual([{ t: 'ok', key: 'once' }])
  })
  it('a flood of anything is cut off', async () => {
    const t = await playing()
    for (let i = 0; i < 200; i++) t.pipIn.ws.send(JSON.stringify({ t: 'go', room: 'main' }))
    await t.pipIn.quiet()
    expect(t.pipIn.closed()).toBe(1008)
  })
  it('message numbers say nothing about other rooms', async () => {
    const t = await playing()
    await t.moIn.say('main', 'a')
    await t.dm.say(t.crypt, 'hidden')
    await t.dm.say(t.crypt, 'hidden')
    await t.moIn.say('main', 'b')
    expect((t.moIn.got.find((m) => m.t === 'msg') as any).message.id).toBe(2)
  })
  it('made-up players do not pile up', async () => {
    const t = await playing()
    for (let i = 0; i < 8; i++)
      await t.dm.do({ t: 'gather', room: 'main', members: Array.from({ length: 20 }, (_, j) => `x${i}-${j}`) })
    await t.dm.do({ t: 'lock', on: false })
    expect(Object.keys(t.dm.state().places!).length).toBeLessThanOrEqual(40)
  })
  it('a full room moves nobody rather than some', async () => {
    const t = await playing()
    for (const i of [0, 1])
      await t.dm.do({ t: 'gather', room: t.crypt, members: Array.from({ length: 19 }, (_, j) => `y${i}-${j}`) })
    await t.dm.do({ t: 'gather', room: t.crypt, members: [t.pipId, t.moId, 'z1', 'z2'] })
    expect(t.dm.error()).toBeTruthy()
    await t.pipIn.quiet()
    expect(t.pipIn.got.some((m) => m.t === 'moved')).toBe(false)
  })
})
