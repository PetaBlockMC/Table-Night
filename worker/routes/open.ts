import { Hono, type Context } from 'hono'
import {
  addMember,
  body,
  fail,
  hash,
  human,
  int,
  bearer,
  limit,
  newToken,
  parsePrefs,
  text,
  type App,
  type CampaignRow,
} from '../http'

/** No key needed. */
export const open = new Hono<App>()

async function campaignByCode(c: Context<App>): Promise<CampaignRow> {
  const code = bearer(c)
  const row = code
    ? await c.env.DB.prepare('SELECT * FROM campaigns WHERE join_code = ?').bind(code).first<CampaignRow>()
    : null
  return row ?? fail(404, 'This invitation is no longer valid. Ask your DM for a new one.')
}

open.post('/campaigns', async (c) => {
  await limit(c)
  const b = await body(c)
  const name = text(b.name, 'Campaign name', 60),
    dm = text(b.dmName, 'Your name', 30)
  if (!int(b.year, 2024, 2100)) return fail(400, 'Choose a valid year.')
  const prefs = parsePrefs(b.prefs, b.year)
  await human(c, b.turnstile, 'create')
  const id = crypto.randomUUID(),
    token = newToken()
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO campaigns (id, name, year, join_code, prefs) VALUES (?, ?, ?, ?, ?)').bind(
      id,
      name,
      b.year,
      newToken(),
      JSON.stringify(prefs),
    ),
    c.env.DB.prepare('INSERT INTO members (id, campaign_id, name, is_dm, token_hash) VALUES (?, ?, ?, 1, ?)').bind(
      crypto.randomUUID(),
      id,
      dm,
      await hash(token),
    ),
  ])
  return c.json({ token }, 201)
})

open.get('/join', async (c) => {
  await limit(c, c.env.READ_LIMIT)
  const k = await campaignByCode(c)
  return c.json({ name: k.name, year: k.year, open: !!k.open_join })
})
open.post('/join', async (c) => {
  await limit(c)
  const k = await campaignByCode(c)
  if (!k.open_join) fail(403, 'This party is closed to new players. Ask your DM for a private link.')
  const b = await body(c),
    name = text(b.name, 'Your name', 30)
  await human(c, b.turnstile, 'join')
  return c.json({ token: await addMember(c, k.id, name, k.join_code) }, 201)
})

const keyOf = (v: unknown) =>
  typeof v === 'string' && /^[\w-]{32}$/.test(v) ? v : fail(404, 'This email link is not valid.')
// Both need a press or a mail provider's POST, so link scanners can't trigger them.
open.post('/confirm', async (c) => {
  await limit(c)
  const r = await c.env.DB.prepare(
    `UPDATE subscribers SET active = 1, confirm_hash = NULL, confirm_expires = NULL
    WHERE confirm_hash = ? AND confirm_expires > datetime('now')`,
  )
    .bind(await hash(keyOf((await body(c)).key)))
    .run()
  if (!r.meta.changes)
    fail(404, 'This link has expired or was already used. If you still want emails, sign up again from your game page.')
  return c.json({ ok: true })
})
open.post('/unsubscribe', async (c) => {
  await limit(c, c.env.READ_LIMIT)
  const key = keyOf(c.req.query('key') ?? (await body(c)).key)
  // Already gone counts as success.
  await c.env.DB.prepare('DELETE FROM subscribers WHERE leave_key = ?').bind(key).run()
  return c.json({ ok: true })
})
