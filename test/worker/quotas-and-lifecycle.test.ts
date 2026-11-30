import {
  env,
  SELF,
  applyD1Migrations,
  createScheduledController,
  createExecutionContext,
  waitOnExecutionContext,
} from 'cloudflare:test'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import worker from '../../worker/index'
import { mailer, type Mail } from '../../worker/mail'

const DB = env.DB
const call = async (method: string, path: string, token?: string, body?: unknown) => {
  const r = await SELF.fetch('http://x/api' + path, {
    method,
    headers: { ...(token && { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: r.status, data: (await r.json()) as any }
}
const prefs = { cadence: 'weekly', startDate: '2027-01-08', startFlex: 3, weekdays: [5], minPlayers: 0 }
const create = async (): Promise<string> =>
  (
    await call('POST', '/campaigns', undefined, {
      name: 'Strahd',
      dmName: 'Dee',
      year: 2027,
      prefs,
      turnstile: 'create',
    })
  ).data.token
const add = async (gm: string, name: string): Promise<string> =>
  (await call('POST', '/dm/members', gm, { name })).data.token
const state = async (t: string) => (await call('GET', '/state', t)).data
const used = async (scope: string) =>
  (await DB.prepare('SELECT count FROM chat_usage WHERE scope = ?').bind(scope).first<number>('count')) ?? 0
const setUsed = (scope: string, n: number) =>
  DB.prepare('INSERT INTO chat_usage VALUES (?1, ?2, ?3) ON CONFLICT DO UPDATE SET count = ?3')
    .bind(scope, new Date().toISOString().slice(0, 10), n)
    .run()
const cron = async () => {
  const ctx = createExecutionContext()
  await (worker as any).scheduled(createScheduledController(), env, ctx)
  await waitOnExecutionContext(ctx)
}
let sent: Mail[]
beforeAll(() => applyD1Migrations(DB, env.TEST_MIGRATIONS))
beforeEach(async () => {
  sent = []
  vi.spyOn(mailer, 'send').mockImplementation(async (_e, m) => void sent.push(m))
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) =>
    Response.json({ success: true, hostname: 'good.test', action: (init?.body as URLSearchParams).get('response') }),
  )
  await DB.prepare('DELETE FROM chat_usage').run()
})
const subscribe = async (t: string, email: string) => {
  const n = sent.length
  const r = await call('POST', '/subscribe', t, { email, turnstile: 'subscribe' })
  if (r.status === 201)
    await call('POST', '/confirm', undefined, { key: sent[n]!.text.match(/confirm\/([\w-]{32})/)![1] })
  return r.status
}

it('S-2 deletes unconfirmed addresses after they expire, and masks the domain', async () => {
  const gm = await create(),
    p = await add(gm, 'Pip')
  await subscribe(gm, 'dee@mail.smith.co.test')
  await call('POST', '/subscribe', p, { email: 'typo@x.test', turnstile: 'subscribe' })
  expect((await state(gm)).subscription.email).toBe('d***@m***.test')
  const count = () => DB.prepare('SELECT count(*) n FROM subscribers').first('n')
  await cron()
  expect(await count()).toBe(2)
  await DB.prepare("UPDATE subscribers SET confirm_expires = datetime('now', '-1 minute') WHERE active = 0").run()
  await cron()
  expect(await count()).toBe(1)
  await DB.prepare('DELETE FROM subscribers').run()
})
it('S-3 refused checks use nothing up', async () => {
  const gm = await create(),
    p = await add(gm, 'Pip'),
    s = await state(gm),
    id = s.campaign.id
  await subscribe(gm, 'a@x.test')
  await subscribe(p, 'b@x.test')
  await setUsed('email:*', 499)
  const post = () => call('POST', '/dm/posts', gm, { title: 'T', body: 'B', notify: true })
  expect((await post()).data).toMatchObject({ sent: 0, failed: 2, note: expect.any(String) })
  expect(await used('email:*')).toBe(499)
  expect(await used(`news:${id}`)).toBe(0)
  await setUsed('email:*', 500)
  const q = await add(gm, 'Quin')
  expect(await subscribe(q, 'c@x.test')).toBe(429)
  expect(await used(`signup:${(await state(q)).me.id}`)).toBe(0)
})
it('S-3 refunds emails that fail, and drops their links', async () => {
  const gm = await create(),
    p = await add(gm, 'Pip'),
    id = (await state(gm)).campaign.id
  await subscribe(gm, 'a@x.test')
  await subscribe(p, 'b@x.test')
  await setUsed('email:*', 10)
  vi.spyOn(mailer, 'send').mockImplementation(async (_e, m) => {
    if (m.to === 'b@x.test') throw new Error('down')
  })
  expect((await call('POST', '/dm/posts', gm, { title: 'T', body: 'B', notify: true })).data).toMatchObject({
    sent: 1,
    failed: 1,
  })
  expect(await used('email:*')).toBe(11)
  expect(await used(`news:${id}`)).toBe(1)
  const links = await DB.prepare(
    'SELECT count(*) n FROM email_links e JOIN members m ON m.id = e.member_id WHERE m.campaign_id = ?',
  )
    .bind(id)
    .first('n')
  expect(links).toBe(1)
})
it('S-3 a chat the AI could not answer is refunded', async () => {
  const gm = await create(),
    id = (await state(gm)).campaign.id
  // No AI binding answers in tests, so the call fails.
  expect(
    (await call('POST', '/chat', gm, { messages: [{ role: 'user', content: 'hi' }], turnstile: 'chat' })).status,
  ).toBe(502)
  expect([await used(id), await used('*')]).toEqual([0, 0])
  await setUsed(id, 100)
  expect(
    (await call('POST', '/chat', gm, { messages: [{ role: 'user', content: 'hi' }], turnstile: 'chat' })).status,
  ).toBe(429)
  await setUsed(id, 5)
  await setUsed('*', 500)
  expect(
    (await call('POST', '/chat', gm, { messages: [{ role: 'user', content: 'hi' }], turnstile: 'chat' })).status,
  ).toBe(429)
  expect(await used(id)).toBe(5)
})
it('limits news per campaign', async () => {
  const gm = await create()
  await subscribe(gm, 'a@x.test')
  await setUsed(`news:${(await state(gm)).campaign.id}`, 10)
  expect((await call('POST', '/dm/posts', gm, { title: 'T', body: 'B', notify: true })).data).toMatchObject({
    sent: 0,
    failed: 1,
  })
})
it('S-4 unknown paths are 404, known ones still need a key', async () => {
  for (const [m, p] of [
    ['GET', '/foo'],
    ['GET', '/campaigns'],
    ['POST', '/state'],
  ] as const)
    expect((await call(m, p)).status, p).toBe(404)
  for (const [m, p] of [
    ['GET', '/state'],
    ['PUT', '/availability'],
    ['POST', '/subscribe'],
    ['DELETE', '/subscribe'],
    ['POST', '/chat'],
    ['PATCH', '/dm/campaign'],
    ['DELETE', '/dm/campaign'],
    ['POST', '/dm/year'],
    ['PUT', '/dm/games/2027-02-05'],
    ['DELETE', '/dm/games/2027-02-05'],
    ['POST', '/dm/posts'],
    ['PUT', '/dm/posts/x'],
    ['DELETE', '/dm/posts/x'],
    ['POST', '/dm/join-code'],
    ['POST', '/dm/members'],
    ['PATCH', '/dm/members/x'],
    ['POST', '/dm/members/x/link'],
    ['DELETE', '/dm/members/x'],
  ] as const)
    expect((await call(m, p, undefined, m === 'GET' ? undefined : {})).status, m + p).toBe(401)
})
it('S-5 refuses odd characters in addresses', async () => {
  const gm = await create()
  for (const email of ['a\u0000b@x.test', 'a\u007fb@x.test', 'a"b@x.test'])
    expect(await subscribe(gm, email), email).toBe(400)
  expect(await subscribe(gm, "o'neil+dnd@x.test")).toBe(201)
})
it('Q-1 every night of the year can hold a game and still be edited', async () => {
  const gm = await create(),
    id = (await state(gm)).campaign.id
  await DB.prepare(
    `WITH RECURSIVE d(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM d WHERE n < 365)
    INSERT INTO games (id, campaign_id, date) SELECT ?1 || n, ?1, date('2028-01-01', '+' || n || ' days') FROM d`,
  )
    .bind(id)
    .run()
  await DB.prepare('UPDATE campaigns SET year = 2028 WHERE id = ?').bind(id).run()
  expect((await call('PUT', '/dm/games/2028-03-03', gm, { time: '19:00' })).status).toBe(200)
})
it('M-3 preferences must be ones the form offers', async () => {
  const gm = await create()
  for (const bad of [{ startFlex: 5 }, { minPlayers: 11 }])
    expect((await call('PATCH', '/dm/campaign', gm, { prefs: { ...prefs, ...bad } })).status).toBe(400)
})
it('caps the party at 20', async () => {
  const gm = await create()
  for (let i = 1; i < 20; i++) expect((await call('POST', '/dm/members', gm, { name: `P${i}` })).status).toBe(201)
  expect((await call('POST', '/dm/members', gm, { name: 'Late' })).status).toBe(409)
})
it('expired confirmation links do nothing', async () => {
  const gm = await create()
  await call('POST', '/subscribe', gm, { email: 'a@x.test', turnstile: 'subscribe' })
  await DB.prepare(
    "UPDATE subscribers SET confirm_expires = datetime('now', '-1 minute') WHERE email = 'a@x.test' AND active = 0",
  ).run()
  expect(
    (await call('POST', '/confirm', undefined, { key: sent[0]!.text.match(/confirm\/([\w-]{32})/)![1] })).status,
  ).toBe(404)
})
it('C-1 the DM can rename anyone, including themself', async () => {
  const gm = await create(),
    other = await create(),
    p = await add(gm, 'Pip'),
    me = (await state(p)).me.id,
    dm = (await state(gm)).me.id
  await call('PUT', '/availability', p, { changes: { '2027-01-08': 'yes' } })
  expect((await call('PATCH', `/dm/members/${me}`, gm, { name: 'Pippin' })).status).toBe(200)
  expect((await call('PATCH', `/dm/members/${dm}`, gm, { name: 'Dana' })).status).toBe(200)
  expect((await call('PATCH', `/dm/members/${me}`, gm, { name: 'dana' })).status).toBe(409)
  expect((await call('PATCH', `/dm/members/${me}`, gm, { name: ' ' })).status).toBe(400)
  expect((await call('PATCH', `/dm/members/${me}`, p, { name: 'X' })).status).toBe(403)
  expect((await call('PATCH', `/dm/members/${me}`, other, { name: 'X' })).status).toBe(404)
  expect(await state(p)).toMatchObject({ me: { name: 'Pippin' }, availability: { [me]: { '2027-01-08': 'yes' } } })
})
it('C-1 moving to another year keeps links, emails and both years of answers', async () => {
  const year = new Date().getUTCFullYear(),
    next = year + 1
  const gm = (
    await call('POST', '/campaigns', undefined, {
      name: 'S',
      dmName: 'D',
      year,
      prefs: { ...prefs, cadence: 'biweekly', startDate: `${year}-06-05` },
      turnstile: 'create',
    })
  ).data.token
  const p = await add(gm, 'Pip'),
    me = (await state(p)).me.id
  await subscribe(p, 'b@x.test')
  await call('PUT', '/availability', p, { changes: { [`${year}-12-01`]: 'yes' } })
  await call('PUT', `/dm/games/${year}-12-01`, gm, {})
  expect((await call('POST', '/dm/year', p, { year: next })).status).toBe(403)
  for (const bad of [year + 5, year - 5, '2027', 1.5])
    expect((await call('POST', '/dm/year', gm, { year: bad })).status).toBe(400)
  expect((await call('POST', '/dm/year', gm, { year: next })).status).toBe(200)
  let s = await state(p)
  expect(s.campaign).toMatchObject({ year: next, prefs: { cadence: 'biweekly' } })
  expect(s.campaign.prefs.startDate >= `${next}-01-01` && s.campaign.prefs.startDate <= `${next}-01-14`).toBe(true)
  expect(s).toMatchObject({ games: [], availability: {}, subscription: { active: true } })
  expect((await call('PUT', '/availability', p, { changes: { [`${next}-02-01`]: 'no' } })).status).toBe(200)
  expect((await call('POST', '/dm/year', gm, { year })).status).toBe(200)
  s = await state(p)
  expect(s.availability[me]).toEqual({ [`${year}-12-01`]: 'yes' })
  expect(s.games).toHaveLength(1)
})
it('C-1 deleting a campaign removes everything in it and nothing else', async () => {
  const gm = await create(),
    p = await add(gm, 'Pip'),
    other = await create()
  const id = (await state(gm)).campaign.id
  await subscribe(p, 'b@x.test')
  await call('PUT', '/availability', p, { changes: { '2027-01-08': 'yes' } })
  await call('PUT', '/dm/games/2027-01-08', gm, { notify: true })
  await call('POST', '/dm/posts', gm, { title: 'T', body: 'B' })
  const memberIds = (await state(gm)).members.map((m: any) => m.id)
  expect((await call('DELETE', '/dm/campaign', p)).status).toBe(403)
  expect((await call('DELETE', '/dm/campaign', gm)).status).toBe(200)
  for (const t of [gm, p]) expect((await call('GET', '/state', t)).status).toBe(401)
  for (const t of ['games', 'posts', 'subscribers', 'members'])
    expect(await DB.prepare(`SELECT count(*) n FROM ${t} WHERE campaign_id = ?`).bind(id).first('n'), t).toBe(0)
  for (const t of ['availability', 'email_links'])
    expect(
      await DB.prepare(`SELECT count(*) n FROM ${t} WHERE member_id IN (SELECT value FROM json_each(?))`)
        .bind(JSON.stringify(memberIds))
        .first('n'),
      t,
    ).toBe(0)
  expect((await call('GET', '/state', other)).status).toBe(200)
})
it('C-1 the nightly tidy deletes campaigns a full year after they end', async () => {
  const gm = await create(),
    keep = await create(),
    year = new Date().getUTCFullYear()
  const setYear = async (t: string, y: number) =>
    DB.prepare('UPDATE campaigns SET year = ? WHERE id = ?')
      .bind(y, (await state(t)).campaign.id)
      .run()
  await setYear(gm, year - 2)
  await setYear(keep, year - 1)
  await DB.prepare("INSERT INTO chat_usage VALUES ('old', '2020-01-01', 1)").run()
  await cron()
  expect((await call('GET', '/state', gm)).status).toBe(401)
  expect((await call('GET', '/state', keep)).status).toBe(200)
  expect(await used('old')).toBe(0)
})
it('S-1 the email says what a forwarded link can do', async () => {
  const gm = await create()
  await subscribe(gm, 'a@x.test')
  await call('POST', '/dm/posts', gm, { title: 'T', body: 'B', notify: true })
  expect(sent.at(-1)!.text).toMatch(/forward.*answers.*email/is)
})
