import type { Context } from 'hono'
import { pretty } from '../shared/dates'
import { followingGame } from '../shared/planner'
import { hash, newToken, site, type App } from './http'
import { mailer } from './mail'
import { ALL_EMAIL, LIMITS, refund, spend } from './quota'
import { loadState } from './state'

/** Error codes only: messages can contain the address. */
export const mailError = (e: unknown) => (e instanceof Error && 'code' in e ? String(e.code) : 'unknown')

/** Emails each confirmed subscriber separately, so nobody sees another address. */
export async function notify(
  c: Context<App>,
  campaign: string,
  subject: string,
  message: string,
  about?: string,
): Promise<{ sent: number; failed: number; note?: string }> {
  const id = c.get('member').campaign_id
  const { results } = await c.env.DB.prepare(
    'SELECT member_id, email, leave_key FROM subscribers WHERE campaign_id = ? AND active = 1 AND news = 1',
  )
    .bind(id)
    .all<{ member_id: string; email: string; leave_key: string }>()
  if (!results.length) return { sent: 0, failed: 0 }
  const news = `news:${id}`
  if (
    await spend(c, [
      { scope: news, max: LIMITS.newsPerCampaign },
      { scope: ALL_EMAIL, max: LIMITS.emailsPerSite, n: results.length },
    ])
  )
    return { sent: 0, failed: results.length, note: "Saved, but not emailed: today's email limit has been reached." }
  // State is read after the change being announced. The date is UTC, which is close enough for "which game is next".
  const state = await loadState(c),
    today = new Date().toISOString().slice(0, 10),
    next = followingGame(state, today, about)
  const mails = await Promise.all(
    results.map(async (r) => {
      const token = newToken()
      return { ...r, token, hash: await hash(token) }
    }),
  )
  await c.env.DB.batch(
    mails.map((m) =>
      c.env.DB.prepare(
        "INSERT INTO email_links (token_hash, member_id, expires) VALUES (?, ?, datetime('now', '+60 days'))",
      ).bind(m.hash, m.member_id),
    ),
  )
  const done = await Promise.allSettled(
    mails.map(async (r) => {
      const answered = next && state.availability[r.member_id]?.[next.date]
      const ask = !next
        ? 'Please keep your availability up to date:'
        : `The following game is ${next.confirmed ? '' : 'likely around '}${pretty(next.date)}. ${answered ? `You answered ${answered} for that night. Please check the nights around it are still right:` : 'Please update your availability for it:'}`
      await mailer.send(c.env, {
        to: r.email,
        leaveKey: r.leave_key,
        subject,
        text: `${campaign}\n\n${message}\n\n${ask}\n${site(c.env)}/#/me/${r.token}\n\nThis link is yours alone and works for 60 days. Please don't forward it: anyone who has it can change your answers and your email updates.`,
      })
    }),
  )
  const bad = done.flatMap((d, i) =>
    d.status === 'rejected' ? [{ hash: mails[i]!.hash, error: mailError(d.reason) }] : [],
  )
  if (bad.length) {
    console.error(JSON.stringify({ message: 'news email failed', errors: bad.map((b) => b.error) }))
    // Nobody received these links, and emails we couldn't send shouldn't count.
    await c.env.DB.prepare('DELETE FROM email_links WHERE token_hash IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(bad.map((b) => b.hash)))
      .run()
    await refund(c, [{ scope: ALL_EMAIL, n: bad.length }, ...(bad.length === done.length ? [{ scope: news }] : [])])
  }
  return { sent: done.length - bad.length, failed: bad.length }
}
