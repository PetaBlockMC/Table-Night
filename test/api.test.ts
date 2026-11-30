import { env, SELF, applyD1Migrations } from 'cloudflare:test'
import { beforeAll, expect, it } from 'vitest'

const call = async (method: string, path: string, token?: string, body?: unknown) => {
  const r = await SELF.fetch('http://x/api' + path, {
    method, headers: { ...(token && { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: r.status, data: await r.json() as any }
}
const prefs = { cadence: 'weekly', startDate: '2027-01-08', startFlex: 3, weekdays: [5], minPlayers: 0 }
const create = async () => (await call('POST', '/campaigns', undefined, { name: 'Strahd', dmName: 'Dee', year: 2027, prefs })).data.token as string
beforeAll(() => applyD1Migrations((env as any).DB, (env as any).TEST_MIGRATIONS))

it('runs the whole journey', async () => {
  const gm = await create()
  let s = (await call('GET', '/state', gm)).data
  const code = s.campaign.joinCode
  expect((await call('GET', '/join', code)).data).toEqual({ name: 'Strahd', year: 2027, open: true })
  const p = (await call('POST', '/join', code, { name: 'Pip' })).data.token
  expect((await call('POST', '/join', code, { name: 'pip' })).status).toBe(409)
  expect((await call('PUT', '/availability', p, { changes: { '2027-01-08': 'yes', '2027-01-09': 'no' } })).status).toBe(200)
  expect((await call('PUT', '/availability', p, { changes: { '2027-01-08': 'maybe', '2027-01-09': null } })).status).toBe(200)
  s = (await call('GET', '/state', p)).data
  expect(s.campaign.joinCode).toBeUndefined()
  expect(s.availability[s.me.id]).toEqual({ '2027-01-08': 'maybe' })
  expect(JSON.stringify(s)).not.toContain('hash')
  expect((await call('PATCH', '/dm/campaign', gm, { openJoin: false, prefs: { ...prefs, cadence: 'monthly' } })).status).toBe(200)
  expect((await call('POST', '/join', code, { name: 'Late' })).status).toBe(403)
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
