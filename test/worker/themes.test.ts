import { expect, it } from 'vitest'
import { THEMES } from '../../shared/themes'
import { add, call, create, DB, setup, state } from './helpers'

setup()
const theme = async (t: string) => (await state(t)).campaign.theme
it('starts as the default, and the DM can choose any other', async () => {
  const gm = await create(),
    p = await add(gm, 'Pip')
  expect(await theme(p)).toBe('road')
  for (const t of Object.keys(THEMES).reverse()) {
    expect((await call('PATCH', '/dm/campaign', gm, { theme: t })).status).toBe(200)
    expect(await theme(p)).toBe(t)
  }
})
it('refuses a player, and looks that do not exist', async () => {
  const gm = await create(),
    p = await add(gm, 'Pip')
  expect((await call('PATCH', '/dm/campaign', p, { theme: 'fey' })).status).toBe(403)
  for (const t of ['neon', 'constructor', 7, null, ['fey']])
    expect((await call('PATCH', '/dm/campaign', gm, { theme: t })).status, String(t)).toBe(400)
  expect(await theme(gm)).toBe('road')
})
it('saving anything else leaves it alone', async () => {
  const gm = await create()
  await call('PATCH', '/dm/campaign', gm, { theme: 'norse' })
  await call('PATCH', '/dm/campaign', gm, { name: 'Renamed' })
  expect(await theme(gm)).toBe('norse')
})
it('an invitation shows it, and a look since withdrawn is the default', async () => {
  const gm = await create(),
    s = await state(gm)
  await call('PATCH', '/dm/campaign', gm, { theme: 'desert' })
  expect((await call('GET', '/join', s.campaign.joinCode)).data.theme).toBe('desert')
  await DB.prepare("UPDATE campaigns SET theme = 'gone' WHERE id = ?").bind(s.campaign.id).run()
  expect((await call('GET', '/join', s.campaign.joinCode)).data.theme).toBe('road')
  expect(await theme(gm)).toBe('road')
})
