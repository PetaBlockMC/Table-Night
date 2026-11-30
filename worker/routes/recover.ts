import { Hono, type Context } from 'hono'
import { body, emailOf, fail, hash, human, keyOf, limit, newToken, site, type App } from '../http'
import { mailer } from '../mail'
import { mailError } from '../notify'
import { ALL_EMAIL, LIMITS, refund, spend } from '../quota'
import { tellTalk } from '../talk'

/** Getting back into games through a confirmed address. */
export const recover = new Hono<App>()

/** Confirmed for recovery, and still the address in use. */
const AGREED = 's.active = 1 AND s.email = s.recover_email'
const GONE = 'This recovery link has expired or was already used. Ask for a new one.'

async function keep(c: Context<App>, kind: 'mail' | 'page', email: string): Promise<string> {
  const key = newToken()
  await c.env.DB.prepare(
    "INSERT INTO recoveries (key_hash, kind, email, expires) VALUES (?, ?, ?, datetime('now', '+30 minutes'))",
  )
    .bind(await hash(key), kind, email)
    .run()
  return key
}
async function write(c: Context<App>, email: string) {
  const known = await c.env.DB.prepare(`SELECT 1 FROM subscribers s WHERE s.recover_email = ? AND ${AGREED}`)
    .bind(email)
    .first()
  if (!known) return
  const charges = [
    { scope: `recover:${await hash(email)}`, max: LIMITS.recoveriesPerAddress },
    { scope: ALL_EMAIL, max: LIMITS.emailsPerSite },
  ]
  if (await spend(c, charges)) return
  try {
    // Says nothing about the games, in case the mailbox is shared.
    await mailer.send(c.env, {
      to: email,
      subject: 'Recover your Table Night games',
      text: `Someone asked to get back into the games connected to this address. If that was you, open this within 30 minutes. It works once:\n\n${site(c.env)}/#/recover/${await keep(c, 'mail', email)}\n\nPlease don't forward it: whoever opens it can take your place in those games.`,
    })
  } catch (e) {
    console.error(JSON.stringify({ message: 'recovery email failed', error: mailError(e) }))
    await refund(c, charges)
  }
}
/** Answers the same, and just as fast, whether or not the address is known. */
recover.post('/', async (c) => {
  await limit(c)
  const b = await body(c),
    email = emailOf(b.email)
  await human(c, b.turnstile, 'recover')
  c.executionCtx.waitUntil(
    write(c, email).catch((e: unknown) =>
      console.error(JSON.stringify({ message: 'recovery failed', error: e instanceof Error ? e.name : 'unknown' })),
    ),
  )
  return c.json({ ok: true })
})
/** Trades the emailed key, once, for one that stays with the open page. A press does this, so link scanners can't. */
recover.post('/open', async (c) => {
  await limit(c)
  const row = await c.env.DB.prepare(
    "DELETE FROM recoveries WHERE key_hash = ? AND kind = 'mail' AND expires > datetime('now') RETURNING email",
  )
    .bind(await hash(keyOf((await body(c)).key)))
    .first<{ email: string }>()
  if (!row) return fail(404, GONE)
  const { results } = await c.env.DB.prepare(
    `SELECT m.id AS member, m.name, m.is_dm, k.name AS campaign, k.year FROM subscribers s
    JOIN members m ON m.id = s.member_id JOIN campaigns k ON k.id = s.campaign_id
    WHERE s.recover_email = ? AND ${AGREED} ORDER BY k.year DESC, k.name, m.name`,
  )
    .bind(row.email)
    .all<{ member: string; name: string; is_dm: number; campaign: string; year: number }>()
  return c.json({
    key: await keep(c, 'page', row.email),
    games: results.map(({ is_dm, ...g }) => ({ ...g, isDm: !!is_dm })),
  })
})
/** The player this page asks for, only if it may act on them. Part of every write, since things change meanwhile. */
const ALLOWED = `SELECT s.member_id FROM recoveries r JOIN subscribers s ON s.recover_email = r.email
  WHERE r.key_hash = ?1 AND r.kind = 'page' AND r.expires > datetime('now') AND ${AGREED} AND s.member_id = ?2`
async function asked(c: Context<App>) {
  await limit(c)
  const b = await body(c)
  return [await hash(keyOf(b.key)), typeof b.member === 'string' ? b.member : fail(404, GONE)] as const
}
recover.post('/link', async (c) => {
  const [key, id] = await asked(c),
    token = newToken(),
    fresh = await hash(token)
  // Whoever had the old link may have asked for an address of their own, so that goes too.
  const sweep = (table: 'email_links' | 'new_addresses') =>
    c.env.DB.prepare(
      `DELETE FROM ${table} WHERE member_id = ?1 AND EXISTS (SELECT 1 FROM members WHERE id = ?1 AND token_hash = ?2)`,
    ).bind(id, fresh)
  const [r] = await c.env.DB.batch<{ campaign_id: string }>([
    c.env.DB.prepare(`UPDATE members SET token_hash = ?3 WHERE id IN (${ALLOWED}) RETURNING campaign_id`).bind(
      key,
      id,
      fresh,
    ),
    sweep('email_links'),
    sweep('new_addresses'),
  ])
  const m = r!.results[0] ?? fail(404, GONE)
  await tellTalk(c.env, m.campaign_id, (t) => t.expel(id, false))
  return c.json({ token })
})
recover.post('/forget', async (c) => {
  const [key, id] = await asked(c)
  const [r] = await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM subscribers WHERE member_id IN (${ALLOWED})`).bind(key, id),
    c.env.DB.prepare(
      `DELETE FROM recoveries WHERE email = (SELECT email FROM recoveries WHERE key_hash = ?)
      AND NOT EXISTS (SELECT 1 FROM subscribers s WHERE s.recover_email = recoveries.email AND ${AGREED})`,
    ).bind(key),
  ])
  if (!r!.meta.changes) fail(404, GONE)
  return c.json({ ok: true })
})
