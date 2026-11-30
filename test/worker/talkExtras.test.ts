import { env, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PICTURE_GONE, type FromClient, type FromServer, type TalkMessage, type TalkState } from '../../shared/talk'
import { newToken } from '../../worker/http'
import { imager } from '../../worker/images'
import { bucket } from '../../worker/pictureCleanup'
import { add, call, create, cron, DB, emailLink, setup, state } from './helpers'
import { sample } from './samples'

setup()
const sockets: WebSocket[] = []
afterEach(() => {
  for (const s of sockets.splice(0)) s.close()
})
beforeEach(async () => {
  await DB.prepare('DELETE FROM images').run()
  for (const o of (await env.PICTURES.list()).objects) await env.PICTURES.delete(o.key)
})
let n = 0
async function join(token: string) {
  const r = await SELF.fetch('http://x/api/talk', {
    headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `table-talk, ${token}` },
  })
  const ws = r.webSocket!,
    got: FromServer[] = []
  ws.accept()
  sockets.push(ws)
  ws.addEventListener('message', (e) => void got.push(JSON.parse(e.data as string)))
  const me = {
    got,
    async quiet() {
      for (let size = -1; size !== got.length;) {
        size = got.length
        await new Promise((f) => setTimeout(f, 25))
      }
    },
    async do(m: FromClient) {
      got.length = 0
      ws.send(JSON.stringify(m))
      await me.quiet()
    },
    say: (o: { room?: string; text?: string; key?: string; picture?: string }) =>
      me.do({ t: 'say', room: 'main', text: '', key: `x${n++}`, ...o }),
    state: () => got.findLast((m) => m.t === 'state') as TalkState,
    messages: () => got.flatMap((m): TalkMessage[] => (m.t === 'msg' ? [m.message] : [])),
    error: () => got.flatMap((m) => (m.t === 'no' ? [m.error] : []))[0],
    of: <T extends FromServer['t']>(t: T) => got.filter((m): m is Extract<FromServer, { t: T }> => m.t === t),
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
async function send(
  method: string,
  path: string,
  token?: string,
  check: string | null = 'picture',
  bytes?: Uint8Array,
) {
  const r = await SELF.fetch(`http://x/api${path}`, {
    method,
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(check && { 'X-Turnstile': check }) },
    body: (bytes ?? (await sample('image/png'))) as BodyInit,
  })
  return { status: r.status, data: (await r.json()) as any }
}
const post = (token?: string, check?: string | null) => send('POST', '/talk/images', token, check)
const stored = async () => [
  (await DB.prepare('SELECT count(*) n FROM images').first<number>('n'))!,
  (await env.PICTURES.list()).objects.length,
]
const empty = () => vi.waitFor(async () => expect(await stored()).toEqual([0, 0]))
const used = async (scope: string) =>
  (await DB.prepare('SELECT count FROM chat_usage WHERE scope = ?').bind(scope).first<number>('count')) ?? 0
const setUsed = (scope: string, count: number) =>
  DB.prepare('INSERT INTO chat_usage VALUES (?1, ?2, ?3) ON CONFLICT DO UPDATE SET count = ?3')
    .bind(scope, new Date().toISOString().slice(0, 10), count)
    .run()

describe('chat pictures', () => {
  it('are sent by a player, then said to the room with or without words', async () => {
    const t = await playing(),
      { status, data } = await post(t.pip)
    expect([status, data]).toEqual([201, { id: expect.stringMatching(/^[\w-]{32}$/), width: 40, height: 20 }])
    await t.pipIn.say({ picture: data.id })
    await t.moIn.quiet()
    expect(t.moIn.messages()).toMatchObject([{ text: '', picture: data }])
    // Still there for whoever comes later.
    expect((await join(t.mo)).of('log')[0]!.messages).toMatchObject([{ picture: data }])
    const b = (await post(t.mo)).data
    await t.moIn.say({ picture: b.id, text: ' a map ' })
    expect(t.moIn.messages()[0]).toMatchObject({ text: 'a map', picture: b })
  })
  it('need the bot check, a private link and an open chat, before anything is read or spent', async () => {
    const t = await playing()
    expect((await post(t.pip, null)).status).toBe(403)
    expect((await post(t.pip, 'recover')).status).toBe(403)
    expect((await post(undefined)).status).toBe(401)
    await t.dm.do({ t: 'close' })
    expect(await post(t.pip)).toMatchObject({ status: 409, data: { error: 'The chat is closed.' } })
    expect([await stored(), await used(`talk-picture:${t.campaign}`)]).toEqual([[0, 0], 0])
    expect((await send('POST', '/talk/images', t.pip, 'picture', new Uint8Array(9))).status).toBe(409)
  })
  it('can only be said once, and only by whoever sent them', async () => {
    const t = await playing(),
      { id } = (await post(t.pip)).data
    for (const who of [t.moIn, t.dm]) {
      await who.say({ picture: id })
      expect(who.error()).toBe(PICTURE_GONE)
    }
    await t.pipIn.say({ picture: newToken() })
    expect(t.pipIn.error()).toBe(PICTURE_GONE)
    // Refused for another reason, it can still be said.
    await t.pipIn.say({ picture: id, room: t.crypt })
    expect(t.pipIn.error()).toContain('another room')
    await t.pipIn.say({ picture: id, text: 'x'.repeat(1001) })
    expect(t.pipIn.error()).toContain('1,000')
    await t.pipIn.say({ picture: id, key: 'once' })
    expect(t.pipIn.messages()).toHaveLength(1)
    // Sent again after a lost connection: the same message.
    await t.pipIn.say({ picture: id, key: 'once' })
    expect(t.pipIn.of('ok')).toHaveLength(1)
    await t.pipIn.say({ picture: id })
    expect(t.pipIn.error()).toBe(PICTURE_GONE)
  })
  it('still needs words or a picture', async () => {
    const t = await playing()
    await t.pipIn.say({ text: '  ' })
    expect(t.pipIn.error()).toContain('Write 1 to')
  })
  it('go when their sender does, and are refused if their link ended on the way', async () => {
    const t = await playing()
    await post(t.pip)
    await call('DELETE', `/dm/members/${t.id('Pip')}`, t.gm)
    await empty()
    const encode = imager.encode.bind(imager)
    vi.spyOn(imager, 'encode').mockImplementation(async (...a) => {
      await call('POST', `/dm/members/${t.id('Mo')}/link`, t.gm)
      return encode(...a)
    })
    expect((await post(t.mo)).status).toBe(401)
    await empty()
  })
  it('keeps three unsaid ones a person, and deletes the oldest', async () => {
    const t = await playing()
    const ids: string[] = []
    for (let i = 0; i < 4; i++) ids.push((await post(t.pip)).data.id)
    await vi.waitFor(async () => expect(await stored()).toEqual([3, 3]))
    await t.pipIn.say({ picture: ids[0]! })
    expect(t.pipIn.error()).toBe(PICTURE_GONE)
    await t.pipIn.say({ picture: ids[3]! })
    expect(t.pipIn.messages()).toHaveLength(1)
  })
  it.each([
    ['talk-picture:*', 100, 'all the pictures it can'],
    ['picture:*', 140, 'all the pictures it can'],
    ['campaign', 30, 'That is 30'],
    ['person', 15, 'That is 15'],
  ])('stop at the daily limit of %s', async (scope, max, words) => {
    const t = await playing()
    const s = { campaign: `talk-picture:${t.campaign}`, person: `talk-picture:${t.id('Pip')}` }[scope] ?? scope
    await setUsed(s, max)
    expect(await post(t.pip)).toMatchObject({ status: 429, data: { error: expect.stringContaining(words) } })
    expect(await used(s)).toBe(max)
    expect((await post(t.mo)).status).toBe(scope === 'person' ? 201 : 429)
    // Updates and wiki pages have their own share.
    expect((await send('POST', '/dm/images', t.gm, null)).status).toBe(scope === 'picture:*' ? 429 : 201)
  })
  it('go with the chat, the room, or a clearing', async () => {
    const t = await playing()
    const said = async () => {
      const { id } = (await post(t.gm)).data
      await t.dm.say({ room: t.crypt, picture: id })
      expect((await stored())[0]).toBeGreaterThan(0)
    }
    await said()
    await t.dm.do({ t: 'clear', room: t.crypt })
    await empty()
    await said()
    await t.dm.do({ t: 'remove', room: t.crypt })
    await empty()
    await t.dm.say({ picture: (await post(t.gm)).data.id })
    await post(t.pip) // sent, never said
    await t.dm.do({ t: 'close' })
    await empty()
  })
  it('go when their message is pushed out, unless said elsewhere too', async () => {
    const t = await playing(),
      { id } = (await post(t.gm)).data
    await t.dm.do({ t: 'all', text: '', key: 'everyone', picture: id })
    expect(t.dm.messages()).toHaveLength(2)
    await runInDurableObject(env.TALK.getByName(t.campaign), (_i, s) => {
      s.storage.sql.exec("UPDATE rooms SET said = 400 WHERE id = 'main'")
      for (let i = 101; i <= 400; i++)
        s.storage.sql.exec(
          "INSERT INTO messages (id, room, member, name, dm, shout, text, at, key) VALUES (?, 'main', 'm', 'M', 0, 0, 't', 0, ?)",
          i,
          `f${i}`,
        )
    })
    await t.pipIn.say({ text: 'push' })
    expect(await stored()).toEqual([1, 1])
    await t.dm.do({ t: 'clear', room: t.crypt })
    await empty()
  })
  it('are deleted again later if that fails, and kept by the nightly job while said', async () => {
    const t = await playing(),
      { id } = (await post(t.pip)).data
    await t.pipIn.say({ picture: id })
    await DB.prepare("UPDATE images SET last_used = datetime('now', '-8 days')").run()
    await runDurableObjectAlarm(env.TALK.getByName(t.campaign))
    await cron()
    expect(await stored()).toEqual([1, 1])
    const remove = vi.spyOn(bucket, 'remove').mockRejectedValue(new Error('no'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await t.dm.do({ t: 'close' })
    await vi.waitFor(() => expect(remove).toHaveBeenCalled())
    await t.dm.quiet()
    remove.mockRestore()
    expect(await runDurableObjectAlarm(env.TALK.getByName(t.campaign))).toBe(true)
    await empty()
  })
  it('reach chats made before there were any', async () => {
    const t = await playing(),
      chat = env.TALK.getByName(t.campaign)
    await t.pipIn.say({ text: 'old' })
    await runInDurableObject(chat, (i, s) => {
      s.storage.sql.exec(
        'DROP INDEX messages_by_picture; DROP TABLE pictures; DROP TABLE gone; ALTER TABLE messages DROP COLUMN picture; ALTER TABLE messages DROP COLUMN width; ALTER TABLE messages DROP COLUMN height;',
      )
      ;(i as any).constructor.prototype.extend.call(i)
    })
    const { id } = (await post(t.pip)).data
    await t.pipIn.say({ picture: id })
    expect(t.pipIn.messages()).toHaveLength(1)
    expect((await join(t.mo)).of('log')[0]!.messages.map((m) => m.text)).toEqual(['old', ''])
  })
})

describe('deleting messages', () => {
  it('lets people delete their own, and the DM any', async () => {
    const t = await playing()
    await t.pipIn.say({ text: 'a' })
    await t.pipIn.say({ text: 'b' })
    await t.moIn.do({ t: 'del', room: 'main', id: 1 })
    expect(t.moIn.error()).toBe('You can only delete your own messages.')
    t.moIn.got.length = 0
    await t.pipIn.do({ t: 'del', room: 'main', id: 1 })
    await t.moIn.quiet()
    expect(t.moIn.of('gone')).toEqual([{ t: 'gone', room: 'main', id: 1 }])
    await t.dm.do({ t: 'del', room: 'main', id: 2 })
    expect((await join(t.mo)).of('log')[0]!.messages).toEqual([])
    // Numbers never start over.
    await t.pipIn.say({ text: 'c' })
    expect(t.pipIn.messages()[0]!.id).toBe(3)
    await t.dm.do({ t: 'del', room: 'main', id: 99 })
    expect(t.dm.error()).toBeUndefined()
  })
  it('takes its picture too', async () => {
    const t = await playing()
    await t.pipIn.say({ picture: (await post(t.pip)).data.id })
    await t.dm.do({ t: 'del', room: 'main', id: 1 })
    await empty()
  })
  it('takes what was said to every room out of every room, and tells nobody about rooms they are not in', async () => {
    const t = await playing()
    await t.dm.do({ t: 'all', text: 'hear me', key: 'loud' })
    t.pipIn.got.length = 0
    await t.dm.do({ t: 'del', room: t.crypt, id: 1 })
    await t.pipIn.quiet()
    expect(t.dm.of('gone')).toHaveLength(2)
    expect(t.pipIn.of('gone')).toEqual([{ t: 'gone', room: 'main', id: 1 }])
  })
  it('stops at the room you are in, and at what the DM said', async () => {
    const t = await playing(),
      mail = await join(await emailLink(t.gm))
    await t.dm.do({ t: 'move', member: t.id('Pip'), room: t.crypt })
    await t.pipIn.say({ room: t.crypt, text: 'psst' })
    await t.dm.do({ t: 'move', member: t.id('Pip'), room: 'main' })
    await t.pipIn.do({ t: 'del', room: t.crypt, id: 1 })
    expect(t.pipIn.error()).toBeTruthy()
    await t.dm.say({ text: 'mine' })
    // The DM's emailed link acts as a player.
    await mail.do({ t: 'del', room: 'main', id: 1 })
    expect(mail.error()).toBeTruthy()
  })
})

describe('what was deleted', () => {
  it.each(['del', 'clear', 'remove'] as const)('does not come back when sent again after %s', async (how) => {
    const t = await playing()
    await t.dm.do({ t: 'move', member: t.id('Pip'), room: t.crypt })
    await t.pipIn.say({ room: t.crypt, text: 'oops', key: 'again' })
    await t.dm.do(how === 'del' ? { t: 'del', room: t.crypt, id: 1 } : { t: how, room: t.crypt })
    await t.pipIn.say({ room: how === 'remove' ? 'main' : t.crypt, text: 'oops', key: 'again' })
    expect([t.pipIn.messages(), t.pipIn.of('ok')]).toEqual([[], [{ t: 'ok', key: 'again' }]])
  })
})
describe('clearing', () => {
  it('empties one room or all of them while the chat stays open, for the DM only', async () => {
    const t = await playing()
    await t.pipIn.say({ text: 'a' })
    await t.dm.say({ room: t.crypt, text: 'b' })
    await t.pipIn.do({ t: 'clear' })
    expect(t.pipIn.error()).toBe('Only the DM can do that.')
    t.pipIn.got.length = 0
    await t.dm.do({ t: 'clear', room: t.crypt })
    await t.pipIn.quiet()
    expect(t.pipIn.got).toEqual([])
    expect(t.dm.of('log')).toEqual([{ t: 'log', room: t.crypt, messages: [] }])
    await t.dm.do({ t: 'clear' })
    await t.pipIn.quiet()
    expect(t.pipIn.of('log')).toEqual([{ t: 'log', room: 'main', messages: [] }])
    expect((await join(t.gm)).of('log').flatMap((l) => l.messages)).toEqual([])
    await t.pipIn.say({ text: 'after' })
    expect(t.pipIn.messages()[0]!.id).toBe(2)
    await t.dm.do({ t: 'clear', room: 'nowhere' })
    expect(t.dm.error()).toBe('That room is gone.')
  })
})

describe('avatars', () => {
  const put = (token?: string, check?: string | null) => send('PUT', '/avatar', token, check)
  const avatars = async (token: string) => (await state(token)).members.map((m: any) => m.avatar)
  it('are small squares everyone sees at once', async () => {
    const t = await playing()
    t.dm.got.length = 0
    const { status, data } = await send('PUT', '/avatar', t.pip, 'picture', await sample('image/png', 300, 200))
    expect(status).toBe(200)
    expect(await avatars(t.mo)).toEqual([undefined, undefined, data.id])
    expect(await DB.prepare('SELECT width, height, kind FROM images').first()).toEqual({
      width: 128,
      height: 128,
      kind: 'avatar',
    })
    await vi.waitFor(() => expect(t.dm.of('party')).toHaveLength(1))
  })
  it('replace the one before, and can be taken off', async () => {
    const t = await playing()
    await put(t.pip)
    const second = (await put(t.pip)).data.id
    await vi.waitFor(async () => expect(await stored()).toEqual([1, 1]))
    expect((await avatars(t.pip))[2]).toBe(second)
    expect((await call('DELETE', '/avatar', t.pip)).status).toBe(200)
    await empty()
    expect(await avatars(t.pip)).toEqual([undefined, undefined, undefined])
  })
  it('need the bot check and their own private link', async () => {
    const t = await playing(),
      mail = await emailLink(t.pip)
    expect((await put(t.pip, null)).status).toBe(403)
    expect((await put(mail)).status).toBe(403)
    expect((await call('DELETE', '/avatar', mail)).status).toBe(403)
    expect((await put()).status).toBe(401)
    expect(await stored()).toEqual([0, 0])
  })
  it('stop at five a day', async () => {
    const t = await playing()
    await setUsed(`avatar:${t.id('Pip')}`, 5)
    expect((await put(t.pip)).status).toBe(429)
  })
  it('tell nobody when nothing changed, and stop at twenty a day in a game', async () => {
    const t = await playing()
    t.dm.got.length = 0
    await call('DELETE', '/avatar', t.pip)
    await t.dm.quiet()
    expect(t.dm.of('party')).toEqual([])
    await setUsed(`avatar:${t.campaign}`, 20)
    expect((await put(t.mo)).status).toBe(429)
  })
  it('does nothing for a link replaced on the way', async () => {
    const t = await playing()
    const real = env.DB.batch.bind(env.DB)
    vi.spyOn(env.DB, 'batch').mockImplementation(async (s) => {
      await DB.prepare("UPDATE members SET token_hash = 'new' WHERE id = ?").bind(t.id('Pip')).run()
      return real(s)
    })
    const r = await put(t.pip)
    vi.restoreAllMocks()
    expect([r.status, await stored()]).toEqual([401, [0, 0]])
  })
  it('can be removed by their DM, and nobody else', async () => {
    const t = await playing(),
      path = `/dm/members/${t.id('Pip')}/avatar`
    await put(t.pip)
    expect((await call('DELETE', path, t.mo)).status).toBe(403)
    expect((await call('DELETE', path, await create())).status).toBe(404)
    expect(await stored()).toEqual([1, 1])
    expect((await call('DELETE', path, t.gm)).status).toBe(200)
    await empty()
  })
  it('go with the player, and last while they stay', async () => {
    const t = await playing()
    await put(t.pip)
    await DB.prepare("UPDATE images SET last_used = datetime('now', '-8 days')").run()
    await cron()
    expect(await stored()).toEqual([1, 1])
    await call('DELETE', `/dm/members/${t.id('Pip')}`, t.gm)
    await empty()
  })
  it('may be kept by the browser, unlike other pictures', async () => {
    const t = await playing(),
      a = (await put(t.pip)).data.id,
      b = (await post(t.pip)).data.id
    const cookie = (
      await SELF.fetch('http://x/api/state', { headers: { Authorization: `Bearer ${t.mo}` } })
    ).headers.get('Set-Cookie')!
    const cache = async (id: string) =>
      (await SELF.fetch(`http://x/i/${id}`, { headers: { Cookie: cookie.split(';')[0]! } })).headers.get(
        'Cache-Control',
      )
    expect([await cache(a), await cache(b), await cache(newToken())]).toEqual([
      'private, max-age=3600',
      'no-store',
      'no-store',
    ])
  })
  it('says so when a name changes too', async () => {
    const t = await playing()
    t.moIn.got.length = 0
    await call('PATCH', `/dm/members/${t.id('Pip')}`, t.gm, { name: 'Pippa' })
    await t.moIn.quiet()
    expect(t.moIn.of('party')).toHaveLength(1)
  })
})
