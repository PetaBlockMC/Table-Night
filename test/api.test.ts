import { env, SELF, applyD1Migrations } from 'cloudflare:test'
import { ask } from '../worker/assistant'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'

const call = async (method: string, path: string, token?: string, body?: unknown) => {
  const r = await SELF.fetch('http://x/api' + path, {
    method, headers: { ...(token && { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: r.status, data: await r.json() as any }
}
const prefs = { cadence: 'weekly', startDate: '2027-01-08', startFlex: 3, weekdays: [5], minPlayers: 0 }
const create = async () => (await call('POST', '/campaigns', undefined, { name: 'Strahd', dmName: 'Dee', year: 2027, prefs, turnstile: 'create' })).data.token as string
let verdict: () => Response
const says = (o: object) => () => Response.json({ success: true, hostname: 'good.test', ...o })
beforeEach(() => {
  verdict = () => Response.json({})
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
    const action = (init?.body as URLSearchParams).get('response')!
    return action === 'custom' ? verdict() : says({ action })()
  })
})
beforeAll(() => applyD1Migrations((env as any).DB, (env as any).TEST_MIGRATIONS))

it('runs the whole journey', async () => {
  const gm = await create()
  let s = (await call('GET', '/state', gm)).data
  const code = s.campaign.joinCode
  expect((await call('GET', '/join', code)).data).toEqual({ name: 'Strahd', year: 2027, open: true })
  const p = (await call('POST', '/join', code, { name: 'Pip', turnstile: 'join' })).data.token
  expect((await call('POST', '/join', code, { name: 'pip', turnstile: 'join' })).status).toBe(409)
  expect((await call('PUT', '/availability', p, { changes: { '2027-01-08': 'yes', '2027-01-09': 'no' } })).status).toBe(200)
  expect((await call('PUT', '/availability', p, { changes: { '2027-01-08': 'maybe', '2027-01-09': null } })).status).toBe(200)
  s = (await call('GET', '/state', p)).data
  expect(s.campaign.joinCode).toBeUndefined()
  expect(s.availability[s.me.id]).toEqual({ '2027-01-08': 'maybe' })
  expect(JSON.stringify(s)).not.toContain('hash')
  expect((await call('PATCH', '/dm/campaign', gm, { openJoin: false, prefs: { ...prefs, cadence: 'monthly' } })).status).toBe(200)
  expect((await call('POST', '/join', code, { name: 'Late', turnstile: 'join' })).status).toBe(403)
  const fresh = (await call('POST', `/dm/members/${s.me.id}/link`, gm)).data.token
  expect((await call('GET', '/state', p)).status).toBe(401)
  expect((await call('GET', '/state', fresh)).status).toBe(200)
  await call('POST', '/dm/join-code', gm)
  expect((await call('GET', '/join', code)).status).toBe(404)
  expect((await call('DELETE', `/dm/members/${s.me.id}`, gm)).status).toBe(200)
  expect((await call('GET', '/state', fresh)).status).toBe(401)
})
it('keeps players out of DM actions and campaigns apart', async () => {
  const gm = await create(), other = await create()
  const p = (await call('POST', '/dm/members', gm, { name: 'Pip' })).data.token
  const me = (await call('GET', '/state', p)).data.me.id
  for (const [m, path] of [['PATCH', '/dm/campaign'], ['POST', '/dm/members'], ['POST', '/dm/join-code'], ['DELETE', `/dm/members/${me}`]] as const)
    expect((await call(m, path, p, {})).status).toBe(403)
  expect((await call('DELETE', `/dm/members/${me}`, other)).status).toBe(404)
  expect((await call('POST', `/dm/members/${me}/link`, other)).status).toBe(404)
  const dmId = (await call('GET', '/state', gm)).data.me.id
  expect((await call('DELETE', `/dm/members/${dmId}`, gm)).status).toBe(404)
})
it('rejects bad input', async () => {
  const gm = await create()
  expect((await call('GET', '/state')).status).toBe(401)
  for (const changes of [{ '2026-01-01': 'yes' }, { '2027-02-30': 'yes' }, { '2027-01-01': 'perhaps' }])
    expect((await call('PUT', '/availability', gm, { changes })).status).toBe(400)
  expect((await call('PATCH', '/dm/campaign', gm, { prefs: { ...prefs, startDate: '2026-01-01' } })).status).toBe(400)
  expect((await call('PATCH', '/dm/campaign', gm, { prefs: { ...prefs, cadence: 'toString' } })).status).toBe(400)
})
it('refuses create and join unless Turnstile passes', async () => {
  const gm = await create(), code = (await call('GET', '/state', gm)).data.campaign.joinCode
  const tryBoth = async (turnstile?: unknown) => [
    (await call('POST', '/campaigns', undefined, { name: 'X', dmName: 'Y', year: 2027, prefs, turnstile })).status,
    (await call('POST', '/join', code, { name: 'Zed', turnstile })).status,
  ]
  for (const bad of [undefined, '', 5, 'x'.repeat(2049)]) expect(await tryBoth(bad)).toEqual([403, 403])
  for (const v of [says({ success: false }), says({ action: 'other' }), says({}), () => new Response('no', { status: 500 }), () => new Response('not json')]) {
    verdict = v
    expect(await tryBoth('custom')).toEqual([403, 403])
  }
  for (const [i, action] of ['create', 'join'].entries()) {
    verdict = says({ action, hostname: 'evil.test' })
    expect((await tryBoth('custom'))[i]).toBe(403)
  }
  expect((await call('GET', '/state', gm)).data.members).toHaveLength(1)
  expect((await call('POST', '/join', code, { name: 'Zed', turnstile: 'join' })).status).toBe(201)
})
it('chat needs a link, validates input and reads tool calls', async () => {
  expect((await call('POST', '/chat', undefined, { messages: [{ role: 'user', content: 'hi' }] })).status).toBe(401)
  const gm = await create()
  for (const messages of [[], [{ role: 'system', content: 'x' }], [{ role: 'user', content: 'x'.repeat(1001) }], [{ role: 'assistant', content: 'x' }]])
    expect((await call('POST', '/chat', gm, { messages })).status).toBe(400)
  for (const turnstile of [undefined, 'join'])
    expect((await call('POST', '/chat', gm, { messages: [{ role: 'user', content: 'hi' }], turnstile })).status).toBe(403)
  expect(await (env as any).DB.prepare('SELECT count(*) n FROM chat_usage').first('n')).toBe(0)
  const state = (await call('GET', '/state', gm)).data
  const reply = (finish_reason: string) => ({ run: async () => ({ choices: [{ finish_reason, message: { content: null, tool_calls: [{ function: { name: 'propose', arguments: '{"actions":[{"action":"mark_dates","dates":["2027-06-04"],"status":"yes"}]}' } }] } }] }) }) as any
  expect((await ask(reply('tool_calls'), state, [{ role: 'user', content: 'x' }], '2027-01-01')).calls).toMatchObject([{ name: 'mark_dates', args: { dates: ['2027-06-04'], status: 'yes' } }])
  expect((await ask(reply('length'), state, [{ role: 'user', content: 'x' }], '2027-01-01')).calls).toEqual([])
})
