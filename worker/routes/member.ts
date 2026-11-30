import { Hono, type MiddlewareHandler } from 'hono'
import { buildProposal, MAX_MESSAGE, type ChatMessage, type ChatReply, type ToolCall } from '../../shared/assistant'
import { addDays, isDate } from '../../shared/dates'
import type { Status } from '../../shared/types'
import { ask } from '../assistant'
import {
  auth,
  body,
  emailOf,
  fail,
  getCampaign,
  hash,
  human,
  limit,
  newToken,
  NOT_VALID,
  site,
  text,
  type App,
} from '../http'
import { upload } from '../images'
import { mailer } from '../mail'
import { setAvatar } from '../avatar'
import { dropPictures } from '../pictureCleanup'
import { mailError } from '../notify'
import { ALL_CHAT, ALL_EMAIL, LIMITS, refund, spend } from '../quota'
import { loadState, olderPosts } from '../state'
import { listWiki } from '../wiki'

/** Anyone in a party, with their private link. */
export const member = new Hono<App>()

member.get('/state', auth, async (c) => c.json(await loadState(c, true)))
/** Only for the picture pass that comes with every answer to a valid key. */
member.get('/pass', auth, (c) => c.json({ ok: true }))
member.get('/posts', auth, async (c) => c.json(await olderPosts(c, c.req.query('before') ?? '')))

/** The address can bring its owner back in, so a link from an email, which may have been forwarded, can't touch it. */
const ownLinkTo =
  (what: string): MiddlewareHandler<App> =>
  async (c, next) => {
    if (c.get('member').via_email) fail(403, `Open this game with your own private link to change your ${what}.`)
    await next()
  }
const ownLink = ownLinkTo('email address')
/** Their row, as long as their link still works: it may be replaced while a request runs. */
const MINE = 'member_id = ?1 AND EXISTS (SELECT 1 FROM members WHERE id = ?1 AND token_hash = ?2)'
member.post('/subscribe', auth, ownLink, async (c) => {
  const me = c.get('member')
  await limit(c)
  const b = await body(c),
    email = emailOf(b.email),
    news = Number(b.news !== false)
  await human(c, b.turnstile, 'subscribe')
  const now = await c.env.DB.prepare(
    'SELECT 1 FROM subscribers WHERE member_id = ?1 AND email = ?2 AND active = 1 AND recover_email = ?2',
  )
    .bind(me.id, email)
    .first()
  if (now) {
    // Saving the address in use also calls off a change to another.
    const [r] = await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE subscribers SET news = ?3 WHERE ${MINE}`).bind(me.id, me.token_hash, news),
      c.env.DB.prepare(`DELETE FROM new_addresses WHERE ${MINE}`).bind(me.id, me.token_hash),
    ])
    if (!r!.meta.changes) fail(401, NOT_VALID)
    return c.json({ ok: true })
  }
  const charges = [
    { scope: `signup:${me.id}`, max: LIMITS.signupsPerPerson },
    { scope: `signup:${me.campaign_id}`, max: LIMITS.signupsPerCampaign },
    { scope: ALL_EMAIL, max: LIMITS.emailsPerSite },
  ]
  if (await spend(c, charges)) fail(429, 'Too many signups today. Try again tomorrow.')
  const key = newToken()
  const r = await c.env.DB.prepare(
    `INSERT INTO new_addresses (member_id, email, news, key_hash, expires)
    SELECT id, ?3, ?4, ?5, datetime('now', '+2 days') FROM members WHERE id = ?1 AND token_hash = ?2
    ON CONFLICT (member_id) DO UPDATE SET email = ?3, news = ?4, key_hash = ?5, expires = datetime('now', '+2 days')`,
  )
    .bind(me.id, me.token_hash, email, news, await hash(key))
    .run()
  if (!r.meta.changes) {
    await refund(c, charges)
    fail(401, NOT_VALID)
  }
  try {
    // Deliberately holds no text written by users: the address hasn't agreed to anything yet.
    await mailer.send(c.env, {
      to: email,
      subject: 'Confirm your Table Night address',
      text: `Someone gave this address for their D&D game calendar. If that was you, confirm here within 2 days:\n\n${site(c.env)}/#/confirm/${key}`,
    })
  } catch (e) {
    console.error(JSON.stringify({ message: 'confirm email failed', error: mailError(e) }))
    await c.env.DB.prepare('DELETE FROM new_addresses WHERE key_hash = ?')
      .bind(await hash(key))
      .run()
    // A send we couldn't make shouldn't use up anyone's tries.
    await refund(c, charges)
    return c.json(
      { error: 'The confirmation email could not be sent. Check the address, then try again in a few minutes.' },
      502,
    )
  }
  return c.json({ ok: true }, 201)
})
member.patch('/subscribe', auth, ownLink, async (c) => {
  const { news } = await body(c)
  if (typeof news !== 'boolean') return fail(400, 'Choose whether you want game news.')
  const me = c.get('member')
  await c.env.DB.prepare(`UPDATE subscribers SET news = ?3 WHERE ${MINE}`)
    .bind(me.id, me.token_hash, Number(news))
    .run()
  return c.json({ ok: true })
})
/** Forgets the address, or with ?pending only one still to be confirmed. */
member.delete('/subscribe', auth, ownLink, async (c) => {
  const me = c.get('member'),
    own = [me.id, me.token_hash]
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM new_addresses WHERE ${MINE}`).bind(...own),
    c.env.DB.prepare(`DELETE FROM subscribers WHERE ${MINE}${c.req.query('pending') ? ' AND active = 0' : ''}`).bind(
      ...own,
    ),
  ])
  return c.json({ ok: true })
})

member.post('/chat', auth, async (c) => {
  const me = c.get('member')
  const { success } = await c.env.CHAT_LIMIT.limit({ key: me.id })
  if (!success) fail(429, 'Give the Sage a moment. Wait a minute and try again.')
  const b = await body(c)
  if (!Array.isArray(b.messages) || !b.messages.length || b.messages.length > 12)
    return fail(400, 'Type a message first.')
  const messages = b.messages.map((m: unknown): ChatMessage => {
    const { role, content, calls, outcome } = (m ?? {}) as Partial<ChatMessage>
    if (
      (role !== 'user' && role !== 'assistant') ||
      typeof content !== 'string' ||
      content.length > MAX_MESSAGE ||
      (!content.trim() && role === 'user')
    )
      return fail(400, `Messages must be 1 to ${MAX_MESSAGE.toLocaleString('en')} characters.`)
    if (role === 'user' || calls === undefined) return { role, content }
    if (!Array.isArray(calls) || calls.length > 20)
      return fail(400, 'That chat could not be read. Reload and try again.')
    return {
      role,
      content,
      outcome: outcome === 'applied' ? 'applied' : 'dismissed',
      calls: calls.map((x: unknown): ToolCall => {
        const t = (x ?? {}) as Partial<ToolCall>
        return typeof t.name === 'string' && t.name.length < 40 && t.args && typeof t.args === 'object'
          ? { name: t.name, args: t.args }
          : fail(400, 'That chat could not be read. Reload and try again.')
      }),
    }
  })
  if (messages.at(-1)?.role !== 'user') fail(400, 'Type a message first.')
  // Trust the visitor's local date only within a day of UTC.
  const utc = new Date().toISOString().slice(0, 10)
  const today = isDate(b.today) && b.today >= addDays(utc, -1) && b.today <= addDays(utc, 1) ? b.today : utc
  await human(c, b.turnstile, 'chat')
  const state = await loadState(c)
  const wiki = (await listWiki(c)).flatMap((x) =>
    x.pages.map((p) => ({ title: p.title, section: x.name, hidden: p.hidden })),
  )
  const charges = [
    { scope: state.campaign.id, max: LIMITS.chatPerCampaign },
    { scope: ALL_CHAT, max: LIMITS.chatPerSite },
  ]
  const full = await spend(c, charges)
  if (full)
    fail(
      429,
      `${full === ALL_CHAT ? 'The Sage is resting for today.' : 'Your party has used all its Sage messages for today.'} Use the calendar as usual, or try again tomorrow.`,
    )
  let answer: Awaited<ReturnType<typeof ask>>
  try {
    answer = await ask(c.env.AI, c.env.AI_MODEL, state, messages, today, wiki)
  } catch (e) {
    console.error(
      JSON.stringify({
        message: 'chat failed',
        error: e instanceof Error ? e.name : 'unknown',
        code: e instanceof Error ? e.message.match(/^\w*:? ?\d{4}/)?.[0] : undefined,
      }),
    )
    // A timed-out answer was still worked on, so it counts. Anything else is given back.
    if (!(e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError'))) await refund(c, charges)
    return c.json({ error: 'The Sage could not answer. Try again.' }, 502)
  }
  const { proposal, problems, accepted } = buildProposal(answer.calls, {
    year: state.campaign.year,
    marks: state.availability[state.me.id] ?? {},
    today,
    isDm: state.me.isDm,
    info: state.campaign.info,
    games: state.games,
  })
  const note = problems.length ? `I left out: ${problems.join('; ')}.` : ''
  const reply =
    [answer.text || (proposal ? 'Here is what I would change.' : ''), note].filter(Boolean).join('\n') ||
    "I didn't catch that. Could you say it another way?"
  return c.json({ reply, proposal, calls: proposal ? accepted : [] } satisfies ChatReply)
})

member.put('/availability', auth, async (c) => {
  const me = c.get('member'),
    k = await getCampaign(c, me.campaign_id),
    { changes } = await body(c)
  if (!changes || typeof changes !== 'object') return fail(400, 'No changes were sent.')
  const entries = Object.entries(changes as Record<string, unknown>)
  if (entries.length > 366) fail(400, 'Too many changes.')
  const set: Record<string, Status> = {},
    clear: string[] = []
  for (const [d, s] of entries) {
    if (!isDate(d) || !d.startsWith(String(k.year))) return fail(400, `Dates must be in ${k.year}.`)
    if (s === null) clear.push(d)
    else if (s === 'yes' || s === 'maybe' || s === 'no') set[d] = s
    else return fail(400, 'Answers must be Yes, Maybe or No.')
  }
  await c.env.DB.batch([
    c.env.DB.prepare(
      'DELETE FROM availability WHERE member_id = ?1 AND date IN (SELECT value FROM json_each(?2))',
    ).bind(me.id, JSON.stringify(clear)),
    c.env.DB.prepare(
      `INSERT INTO availability (member_id, date, status) SELECT ?1, key, value FROM json_each(?2) WHERE true
       ON CONFLICT (member_id, date) DO UPDATE SET status = excluded.status`,
    ).bind(me.id, JSON.stringify(set)),
  ])
  return c.json({ ok: true })
})

member.put('/avatar', auth, ownLinkTo('avatar'), async (c) => {
  const me = c.get('member'),
    { id } = await upload(c, 'avatar')
  // Their link may have been replaced while this was on its way.
  if (!(await setAvatar(c, me.id, id, me.token_hash))) {
    await dropPictures(c.env, [id])
    fail(401, NOT_VALID)
  }
  return c.json({ id })
})
member.delete('/avatar', auth, ownLinkTo('avatar'), async (c) => {
  await limit(c)
  const me = c.get('member')
  if (!(await setAvatar(c, me.id, null, me.token_hash))) fail(401, NOT_VALID)
  return c.json({ ok: true })
})
