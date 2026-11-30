import { Hono, type Context } from 'hono'
import { themeOf } from '../../shared/themes'
import {
  addMember,
  body,
  fail,
  hash,
  human,
  int,
  keyOf,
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
  return c.json({ name: k.name, year: k.year, open: !!k.open_join, theme: themeOf(k.theme) })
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

// Both need a press or a mail provider's POST, so link scanners can't trigger them.
open.post('/confirm', async (c) => {
  await limit(c)
  const key = await hash(keyOf((await body(c)).key))
  const [, fresh] = await c.env.DB.batch<{ news: number }>([
    c.env.DB.prepare(
      `INSERT INTO subscribers (member_id, campaign_id, email, active, leave_key, news, recover_email)
      SELECT m.id, m.campaign_id, n.email, 1, ?2, n.news, n.email FROM new_addresses n JOIN members m ON m.id = n.member_id
      WHERE n.key_hash = ?1 AND n.expires > datetime('now')
      ON CONFLICT (member_id) DO UPDATE SET email = excluded.email, active = 1, confirm_hash = NULL, confirm_expires = NULL,
        news = excluded.news, recover_email = excluded.recover_email,
        leave_key = CASE WHEN subscribers.email = excluded.email THEN subscribers.leave_key ELSE excluded.leave_key END`,
    ).bind(key, newToken()),
    c.env.DB.prepare("DELETE FROM new_addresses WHERE key_hash = ? AND expires > datetime('now') RETURNING news").bind(
      key,
    ),
  ])
  if (fresh?.results[0]) return c.json({ ok: true, news: !!fresh.results[0].news, recovers: true })
  // One emailed before addresses could recover games. It only ever asked about news.
  const row = await c.env.DB.prepare(
    `UPDATE subscribers SET active = 1, confirm_hash = NULL, confirm_expires = NULL
    WHERE confirm_hash = ? AND confirm_expires > datetime('now') RETURNING news`,
  )
    .bind(key)
    .first<{ news: number }>()
  if (!row)
    return fail(404, 'This link has expired or was already used. If you still want it, try again from your game page.')
  return c.json({ ok: true, news: !!row.news, recovers: false })
})
open.post('/unsubscribe', async (c) => {
  await limit(c, c.env.READ_LIMIT)
  const key = keyOf(c.req.query('key') ?? (await body(c)).key)
  // These links get forwarded, so they only stop the news: the address may be its owner's way back in.
  // Already gone counts as success.
  await c.env.DB.prepare('UPDATE subscribers SET news = 0 WHERE leave_key = ?').bind(key).run()
  return c.json({ ok: true })
})
