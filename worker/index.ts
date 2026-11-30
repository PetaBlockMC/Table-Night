import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { mailer, type Mail } from './mail'
import { followingGame } from '../shared/planner'
import { verifyTurnstile } from './turnstile'
import { ask } from './assistant'
import { buildProposal, MAX_MESSAGE, type ChatMessage, type ChatReply, type ToolCall } from '../shared/assistant'
import { addDays, isDate, pretty } from '../shared/dates'
import { CADENCES, MAX_MEMBERS, type Campaign, type Game, type Marks, type Post, type Prefs, type State, type Status } from '../shared/types'

interface MemberRow { id: string; campaign_id: string; name: string; is_dm: number; via_email?: number }
interface CampaignRow { id: string; name: string; year: number; join_code: string; open_join: number; prefs: string; info: string }
type App = { Bindings: Env; Variables: { member: MemberRow } }

const fail = (status: 400 | 401 | 403 | 404 | 409 | 429, message: string): never => {
  throw new HTTPException(status, { message })
}

function newToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(24))
  return btoa(String.fromCharCode(...b)).replaceAll('+', '-').replaceAll('/', '_')
}
async function hash(token: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
const bearer = (c: Context<App>) => c.req.header('Authorization')?.match(/^Bearer ([\w-]{32})$/)?.[1]

async function body(c: Context<App>): Promise<Record<string, unknown>> {
  const b: unknown = await c.req.json().catch(() => null)
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail(400, 'That request could not be read.')
  return b as Record<string, unknown>
}
function text(v: unknown, label: string, max: number): string {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : ''
  return s && s.length <= max ? s : fail(400, `${label} must be 1 to ${max} characters.`)
}
/** Longer text: keeps line breaks, may be empty. */
function prose(v: unknown, label: string, max: number): string {
  const s = v === undefined ? '' : typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : null
  return s !== null && s.length <= max ? s : fail(400, `${label} must be at most ${max.toLocaleString('en')} characters.`)
}
const int = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi

function parsePrefs(v: unknown, year: number): Prefs {
  const p = (v && typeof v === 'object' ? v : {}) as Partial<Prefs>
  if (typeof p.cadence !== 'string' || !Object.hasOwn(CADENCES, p.cadence)) return fail(400, 'Choose how often you play.')
  if (!isDate(p.startDate) || !p.startDate.startsWith(String(year))) return fail(400, `The start date must be in ${year}.`)
  if (!int(p.startFlex, 0, 31)) return fail(400, 'Choose how flexible the start date is.')
  if (!Array.isArray(p.weekdays) || !p.weekdays.every((d) => int(d, 0, 6))) return fail(400, 'Choose valid weekdays.')
  if (!int(p.minPlayers, 0, MAX_MEMBERS)) return fail(400, 'Choose a valid minimum number of players.')
  return { cadence: p.cadence, startDate: p.startDate, startFlex: p.startFlex, weekdays: [...new Set(p.weekdays)].sort(), minPlayers: p.minPlayers }
}

async function limit(c: Context<App>) {
  const { success } = await c.env.CREATE_LIMIT.limit({ key: c.req.header('CF-Connecting-IP') ?? 'local' })
  if (!success) fail(429, 'Too many attempts. Wait a minute and try again.')
}
async function human(c: Context<App>, token: unknown, action: string) {
  if (!await verifyTurnstile(c.env, token, action)) fail(403, "The bot check didn't pass. Try again.")
}
async function getCampaign(c: Context<App>, id: string): Promise<CampaignRow> {
  const row = await c.env.DB.prepare('SELECT * FROM campaigns WHERE id = ?').bind(id).first<CampaignRow>()
  return row ?? fail(404, 'This campaign no longer exists.')
}
async function campaignByCode(c: Context<App>): Promise<CampaignRow> {
  const code = bearer(c)
  const row = code ? await c.env.DB.prepare('SELECT * FROM campaigns WHERE join_code = ?').bind(code).first<CampaignRow>() : null
  return row ?? fail(404, 'This invitation is no longer valid. Ask your DM for a new one.')
}
/** Inserts atomically so the cap and the open-join switch can't be raced. */
async function addMember(c: Context<App>, campaignId: string, name: string, code: string | null): Promise<string> {
  const token = newToken()
  try {
    const r = await c.env.DB.prepare(
      `INSERT INTO members (id, campaign_id, name, token_hash)
       SELECT ?1, c.id, ?3, ?4 FROM campaigns c
       WHERE c.id = ?2 AND (?5 IS NULL OR (c.open_join = 1 AND c.join_code = ?5))
         AND (SELECT count(*) FROM members WHERE campaign_id = c.id) < ?6`,
    ).bind(crypto.randomUUID(), campaignId, name, await hash(token), code, MAX_MEMBERS).run()
    if (!r.meta.changes) fail(409, `The party is full (${MAX_MEMBERS}) or closed to new players.`)
  } catch (e) {
    if (e instanceof Error && e.message.includes('UNIQUE')) fail(409, 'Someone in this party already uses that name. If that is you, use your private link or ask the DM for a new one.')
    throw e
  }
  return token
}

const app = new Hono<App>().basePath('/api')

app.use('*', bodyLimit({ maxSize: 96 * 1024 }))
app.use('*', async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
})
app.onError((e, c) => {
  if (e instanceof HTTPException) return c.json({ error: e.message }, e.status)
  console.error(JSON.stringify({ message: 'unhandled', path: c.req.path, error: String(e) }))
  return c.json({ error: 'Something went wrong. Try again.' }, 500)
})
app.notFound((c) => c.json({ error: 'Not found.' }, 404))

app.post('/campaigns', async (c) => {
  await limit(c)
  const b = await body(c)
  const name = text(b.name, 'Campaign name', 60), dm = text(b.dmName, 'Your name', 30)
  if (!int(b.year, 2024, 2100)) return fail(400, 'Choose a valid year.')
  const prefs = parsePrefs(b.prefs, b.year)
  await human(c, b.turnstile, 'create')
  const id = crypto.randomUUID(), token = newToken()
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO campaigns (id, name, year, join_code, prefs) VALUES (?, ?, ?, ?, ?)')
      .bind(id, name, b.year, newToken(), JSON.stringify(prefs)),
    c.env.DB.prepare('INSERT INTO members (id, campaign_id, name, is_dm, token_hash) VALUES (?, ?, ?, 1, ?)')
      .bind(crypto.randomUUID(), id, dm, await hash(token)),
  ])
  return c.json({ token }, 201)
})

app.get('/join', async (c) => {
  const k = await campaignByCode(c)
  return c.json({ name: k.name, year: k.year, open: !!k.open_join })
})
app.post('/join', async (c) => {
  await limit(c)
  const k = await campaignByCode(c)
  if (!k.open_join) fail(403, 'This party is closed to new players. Ask your DM for a private link.')
  const b = await body(c), name = text(b.name, 'Your name', 30)
  await human(c, b.turnstile, 'join')
  return c.json({ token: await addMember(c, k.id, name, k.join_code) }, 201)
})

const keyOf = (v: unknown) => typeof v === 'string' && /^[\w-]{32}$/.test(v) ? v : fail(404, 'This email link is not valid.')
// Both need a press or a mail provider's POST, so link scanners can't trigger them.
app.post('/confirm', async (c) => {
  await limit(c)
  const r = await c.env.DB.prepare(`UPDATE subscribers SET active = 1, confirm_hash = NULL, confirm_expires = NULL
    WHERE confirm_hash = ? AND confirm_expires > datetime('now')`).bind(await hash(keyOf((await body(c)).key))).run()
  if (!r.meta.changes) fail(404, 'This link has expired or was already used. If you still want emails, sign up again from your game page.')
  return c.json({ ok: true })
})
app.post('/unsubscribe', async (c) => {
  const key = keyOf(c.req.query('key') ?? (await body(c)).key)
  // Already gone counts as success.
  await c.env.DB.prepare('DELETE FROM subscribers WHERE leave_key = ?').bind(key).run()
  return c.json({ ok: true })
})

// Everything below needs a private link.
app.use('*', async (c, next) => {
  const t = bearer(c)
  const m = t ? await c.env.DB.prepare(
    // An emailed link acts as the player, never as the DM: emails get forwarded.
    `SELECT id, campaign_id, name, is_dm, 0 AS via_email FROM members WHERE token_hash = ?1
     UNION ALL SELECT m.id, m.campaign_id, m.name, 0, 1 FROM email_links e JOIN members m ON m.id = e.member_id
     WHERE e.token_hash = ?1 AND e.expires > datetime('now') LIMIT 1`).bind(await hash(t)).first<MemberRow>() : null
  if (!m) return fail(401, 'This private link is not valid. Ask your DM for a new one.')
  c.set('member', m)
  await next()
})

async function loadState(c: Context<App>): Promise<State> {
  const me = c.get('member'), k = await getCampaign(c, me.campaign_id)
  const [members, marks, games, posts, sub, subs] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT id, name, is_dm FROM members WHERE campaign_id = ? ORDER BY is_dm DESC, created_at, name').bind(k.id),
    c.env.DB.prepare('SELECT a.member_id, a.date, a.status FROM availability a JOIN members m ON m.id = a.member_id WHERE m.campaign_id = ?').bind(k.id),
    c.env.DB.prepare('SELECT id, date, time, place, note FROM games WHERE campaign_id = ? ORDER BY date').bind(k.id),
    c.env.DB.prepare('SELECT id, title, body, created_at AS createdAt FROM posts WHERE campaign_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50').bind(k.id),
    c.env.DB.prepare('SELECT email, active FROM subscribers WHERE member_id = ?').bind(me.id),
    c.env.DB.prepare('SELECT count(*) AS n FROM subscribers WHERE campaign_id = ? AND active = 1').bind(k.id),
  ])
  const mine = sub?.results[0] as { email: string; active: number } | undefined
  const availability: Record<string, Marks> = {}
  for (const r of (marks?.results ?? []) as { member_id: string; date: string; status: Status }[])
    (availability[r.member_id] ??= {})[r.date] = r.status
  const campaign: Campaign = { id: k.id, name: k.name, year: k.year, openJoin: !!k.open_join, prefs: JSON.parse(k.prefs) as Prefs, info: k.info }
  if (me.is_dm) campaign.joinCode = k.join_code
  const state: State = {
    games: (games?.results ?? []) as Game[], posts: (posts?.results ?? []) as Post[],
    // Masked so a DM who reissues a player's link can't read their address.
    subscription: mine ? { email: mine.email.replace(/^(.).*@/, '$1***@'), active: !!mine.active } : null,
    ...(me.via_email && { viaEmail: true }),
    ...(me.is_dm && { subscribers: (subs?.results[0] as { n: number } | undefined)?.n ?? 0 }),
    campaign, availability, me: { id: me.id, name: me.name, isDm: !!me.is_dm },
    members: ((members?.results ?? []) as MemberRow[]).map((m) => ({ id: m.id, name: m.name, isDm: !!m.is_dm })),
  }
  return state
}
app.get('/state', async (c) => c.json(await loadState(c)))

const CHAT_PER_CAMPAIGN = 100, CHAT_PER_SITE = 500
/** Adds n to today's total for a scope, and says whether it stays within max. */
async function within(c: Context<App>, scope: string, max: number, n = 1): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10)
  const count = await c.env.DB.prepare(`INSERT INTO chat_usage (scope, day, count) VALUES (?1, ?2, ?3)
    ON CONFLICT (scope, day) DO UPDATE SET count = count + ?3 RETURNING count`).bind(scope, day, n).first<number>('count')
  return count !== null && count <= max
}
const SIGNUPS_PER_CAMPAIGN = 30, SIGNUPS_PER_PERSON = 3, NEWS_PER_CAMPAIGN = 10, EMAILS_PER_SITE = 500

app.post('/subscribe', async (c) => {
  const me = c.get('member')
  await limit(c)
  const b = await body(c), email = text(b.email, 'Your email', 254).toLowerCase()
  if (!/^[^\s@<>",;:\\()[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email)) fail(400, 'Enter a valid email address.')
  await human(c, b.turnstile, 'subscribe')
  const now = await c.env.DB.prepare('SELECT email, active FROM subscribers WHERE member_id = ?').bind(me.id).first<{ email: string; active: number }>()
  if (now?.active && now.email === email) return c.json({ ok: true })
  if (!await within(c, `signup:${me.id}`, SIGNUPS_PER_PERSON) || !await within(c, `signup:${me.campaign_id}`, SIGNUPS_PER_CAMPAIGN) || !await within(c, 'email:*', EMAILS_PER_SITE))
    fail(429, 'Too many signups today. Try again tomorrow.')
  const key = newToken()
  await c.env.DB.prepare(`INSERT INTO subscribers (member_id, campaign_id, email, active, confirm_hash, confirm_expires, leave_key)
    VALUES (?1, ?2, ?3, 0, ?4, datetime('now', '+2 days'), ?5)
    ON CONFLICT (member_id) DO UPDATE SET email = ?3, active = 0, confirm_hash = ?4, confirm_expires = datetime('now', '+2 days'), leave_key = ?5`)
    .bind(me.id, me.campaign_id, email, await hash(key), newToken()).run()
  try {
    // Deliberately holds no text written by users: the address hasn't agreed to anything yet.
    await mailer.send(c.env, { to: email, subject: 'Confirm your Table Night emails',
      text: `Someone asked for D&D game updates at this address. If that was you, confirm here within 2 days:\n\n${c.env.PUBLIC_URL}/#/confirm/${key}` })
  } catch (e) {
    console.error(JSON.stringify({ message: 'confirm email failed', error: mailError(e) }))
    await c.env.DB.prepare('DELETE FROM subscribers WHERE member_id = ? AND active = 0').bind(me.id).run()
    // A send we couldn't make shouldn't use up anyone's tries.
    for (const scope of [`signup:${me.id}`, `signup:${me.campaign_id}`, 'email:*']) await within(c, scope, Infinity, -1)
    return c.json({ error: 'The confirmation email could not be sent. Check the address, then try again in a few minutes.' }, 502)
  }
  return c.json({ ok: true }, 201)
})
app.delete('/subscribe', async (c) => {
  await c.env.DB.prepare('DELETE FROM subscribers WHERE member_id = ?').bind(c.get('member').id).run()
  return c.json({ ok: true })
})
/** Error codes only: messages can contain the address. */
const mailError = (e: unknown) => e instanceof Error && 'code' in e ? String(e.code) : 'unknown'

/** Emails each confirmed subscriber separately, so nobody sees another address. */
async function notify(c: Context<App>, campaign: string, subject: string, message: string, about?: string): Promise<{ sent: number; failed: number; note?: string }> {
  const id = c.get('member').campaign_id
  const { results } = await c.env.DB.prepare('SELECT member_id, email, leave_key FROM subscribers WHERE campaign_id = ? AND active = 1').bind(id).all<{ member_id: string; email: string; leave_key: string }>()
  if (!results.length) return { sent: 0, failed: 0 }
  if (!await within(c, `news:${id}`, NEWS_PER_CAMPAIGN) || !await within(c, 'email:*', EMAILS_PER_SITE, results.length))
    return { sent: 0, failed: results.length, note: "Saved, but not emailed: today's email limit has been reached." }
  // State is read after the change being announced. The date is UTC, which is close enough for "which game is next".
  const state = await loadState(c), today = new Date().toISOString().slice(0, 10), next = followingGame(state, today, about)
  const done = await Promise.allSettled(results.map(async (r) => {
    const token = newToken()
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM email_links WHERE expires <= datetime('now')"),
      c.env.DB.prepare("INSERT INTO email_links (token_hash, member_id, expires) VALUES (?, ?, datetime('now', '+60 days'))").bind(await hash(token), r.member_id),
    ])
    const answered = next && state.availability[r.member_id]?.[next.date]
    const ask = !next ? 'Please keep your availability up to date:'
      : `The following game is ${next.confirmed ? '' : 'likely around '}${pretty(next.date)}. ${answered ? `You answered ${answered} for that night. Please check the nights around it are still right:` : 'Please update your availability for it:'}`
    await mailer.send(c.env, { to: r.email, leaveKey: r.leave_key, subject, text:
      `${campaign}\n\n${message}\n\n${ask}\n${c.env.PUBLIC_URL}/#/me/${token}\n\nThis link is yours alone and works for 60 days. Anyone you forward it to can change your answers.` } satisfies Mail)
  }))
  const bad = done.filter((d) => d.status === 'rejected')
  if (bad.length) console.error(JSON.stringify({ message: 'news email failed', errors: bad.map((d) => mailError(d.reason)) }))
  return { sent: done.length - bad.length, failed: bad.length }
}

/** Counts a message against the daily caps. Holds totals only, never text or who sent it. */
async function countChat(c: Context<App>, campaignId: string) {
  const day = new Date().toISOString().slice(0, 10)
  const bump = `INSERT INTO chat_usage (scope, day, count) VALUES (?, ?, 1) ON CONFLICT (scope, day) DO UPDATE SET count = count + 1 RETURNING count`
  const total = async (scope: string) => (await c.env.DB.prepare(bump).bind(scope, day).first<number>('count')) ?? Infinity
  if (await total(campaignId) > CHAT_PER_CAMPAIGN) fail(429, 'Your party has used all its Sage messages for today. Use the calendar as usual, or try again tomorrow.')
  if (await total('*') > CHAT_PER_SITE) fail(429, 'The Sage is resting for today. Use the calendar as usual, or try again tomorrow.')
  c.executionCtx.waitUntil(c.env.DB.prepare('DELETE FROM chat_usage WHERE day < ?').bind(day).run())
}

app.post('/chat', async (c) => {
  const me = c.get('member')
  const { success } = await c.env.CHAT_LIMIT.limit({ key: me.id })
  if (!success) fail(429, 'Give the Sage a moment. Wait a minute and try again.')
  const b = await body(c)
  if (!Array.isArray(b.messages) || !b.messages.length || b.messages.length > 12) return fail(400, 'Type a message first.')
  const messages = b.messages.map((m: unknown): ChatMessage => {
    const { role, content, calls, outcome } = (m ?? {}) as Partial<ChatMessage>
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string' || content.length > MAX_MESSAGE || (!content.trim() && role === 'user'))
      return fail(400, `Messages must be 1 to ${MAX_MESSAGE.toLocaleString('en')} characters.`)
    if (role === 'user' || calls === undefined) return { role, content }
    if (!Array.isArray(calls) || calls.length > 20) return fail(400, 'That chat could not be read. Reload and try again.')
    return { role, content, outcome: outcome === 'applied' ? 'applied' : 'dismissed', calls: calls.map((x: unknown): ToolCall => {
      const t = (x ?? {}) as Partial<ToolCall>
      return typeof t.name === 'string' && t.name.length < 40 && t.args && typeof t.args === 'object' ? { name: t.name, args: t.args } : fail(400, 'That chat could not be read. Reload and try again.')
    }) }
  })
  if (messages.at(-1)?.role !== 'user') fail(400, 'Type a message first.')
  // Trust the visitor's local date only within a day of UTC.
  const utc = new Date().toISOString().slice(0, 10)
  const today = isDate(b.today) && b.today >= addDays(utc, -1) && b.today <= addDays(utc, 1) ? b.today : utc
  await human(c, b.turnstile, 'chat')
  const state = await loadState(c)
  await countChat(c, state.campaign.id)
  let answer: Awaited<ReturnType<typeof ask>>
  try { answer = await ask(c.env.AI, state, messages, today) } catch (e) {
    console.error(JSON.stringify({ message: 'chat failed', error: e instanceof Error ? e.name : 'unknown', code: e instanceof Error ? e.message.match(/^\w*:? ?\d{4}/)?.[0] : undefined }))
    return c.json({ error: 'The Sage could not answer. Try again.' }, 502)
  }
  const { proposal, problems } = buildProposal(answer.calls, { year: state.campaign.year, marks: state.availability[state.me.id] ?? {}, today, isDm: state.me.isDm, info: state.campaign.info, games: state.games })
  const note = problems.length ? `I left out: ${problems.join('; ')}.` : ''
  const reply = [answer.text || (proposal ? 'Here is what I would change.' : ''), note].filter(Boolean).join('\n') || "I didn't catch that. Could you say it another way?"
  return c.json({ reply, proposal, calls: proposal ? answer.calls : [] } satisfies ChatReply)
})

app.put('/availability', async (c) => {
  const me = c.get('member'), k = await getCampaign(c, me.campaign_id), { changes } = await body(c)
  if (!changes || typeof changes !== 'object') return fail(400, 'No changes were sent.')
  const entries = Object.entries(changes as Record<string, unknown>)
  if (entries.length > 366) fail(400, 'Too many changes.')
  const set: Record<string, Status> = {}, clear: string[] = []
  for (const [d, s] of entries) {
    if (!isDate(d) || !d.startsWith(String(k.year))) return fail(400, `Dates must be in ${k.year}.`)
    if (s === null) clear.push(d)
    else if (s === 'yes' || s === 'maybe' || s === 'no') set[d] = s
    else return fail(400, 'Answers must be Yes, Maybe or No.')
  }
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM availability WHERE member_id = ?1 AND date IN (SELECT value FROM json_each(?2))').bind(me.id, JSON.stringify(clear)),
    c.env.DB.prepare(
      `INSERT INTO availability (member_id, date, status) SELECT ?1, key, value FROM json_each(?2) WHERE true
       ON CONFLICT (member_id, date) DO UPDATE SET status = excluded.status`,
    ).bind(me.id, JSON.stringify(set)),
  ])
  return c.json({ ok: true })
})

const dm = new Hono<App>()
dm.use('*', async (c, next) => {
  if (!c.get('member').is_dm) fail(403, 'Only the DM can do that.')
  await next()
})
dm.patch('/campaign', async (c) => {
  const k = await getCampaign(c, c.get('member').campaign_id), b = await body(c)
  const name = b.name === undefined ? k.name : text(b.name, 'Campaign name', 60)
  const prefs = b.prefs === undefined ? k.prefs : JSON.stringify(parsePrefs(b.prefs, k.year))
  const info = b.info === undefined ? k.info : prose(b.info, 'Game info', 5000)
  const open = typeof b.openJoin === 'boolean' ? Number(b.openJoin) : k.open_join
  // With infoBase, save only if the info hasn't changed since it was read.
  const base = typeof b.infoBase === 'string' ? b.infoBase : null
  const r = await c.env.DB.prepare('UPDATE campaigns SET name = ?1, prefs = ?2, open_join = ?3, info = ?4 WHERE id = ?5 AND (?6 IS NULL OR info = ?6)').bind(name, prefs, open, info, k.id, base).run()
  if (!r.meta.changes) fail(409, 'The game info changed since this was written. Nothing was saved; ask again.')
  return c.json({ ok: true })
})
dm.put('/games/:date', async (c) => {
  const k = await getCampaign(c, c.get('member').campaign_id), b = await body(c), date = c.req.param('date')
  if (!isDate(date) || !date.startsWith(String(k.year))) return fail(400, `Games must be in ${k.year}.`)
  const time = prose(b.time, 'The time', 5), place = prose(b.place, 'The place', 120).replace(/\s+/g, ' '), note = prose(b.note, 'The note', 500)
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail(400, 'Enter a valid time.')
  const r = await c.env.DB.prepare(`INSERT INTO games (id, campaign_id, date, time, place, note)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE (SELECT count(*) FROM games WHERE campaign_id = ?2) < 366
    ON CONFLICT (campaign_id, date) DO UPDATE SET time = ?4, place = ?5, note = ?6`).bind(crypto.randomUUID(), k.id, date, time, place, note).run()
  if (!r.meta.changes) fail(409, 'That is too many games.')
  const what = [`Game night: ${pretty(date)}, ${k.year}${time ? ` at ${time}` : ''}`, place && `Where: ${place}`, note].filter(Boolean).join('\n')
  return c.json(b.notify === true ? await notify(c, k.name, `${k.name}: game on ${pretty(date)}`, what, date) : {})
})
dm.delete('/games/:date', async (c) => {
  const k = await getCampaign(c, c.get('member').campaign_id), date = c.req.param('date')
  const r = await c.env.DB.prepare('DELETE FROM games WHERE campaign_id = ? AND date = ?').bind(k.id, date).run()
  if (!r.meta.changes) fail(404, 'That game was already removed.')
  return c.json(c.req.query('notify') === '1' ? await notify(c, k.name, `${k.name}: game on ${pretty(date)} is off`, `The game on ${pretty(date)}, ${k.year} has been cancelled.`, date) : {})
})
dm.post('/posts', async (c) => {
  const k = await getCampaign(c, c.get('member').campaign_id), b = await body(c)
  const title = text(b.title, 'The title', 100), message = prose(b.body, 'The update', 5000)
  if (!message) fail(400, 'Write the update first.')
  const r = await c.env.DB.prepare('INSERT INTO posts (id, campaign_id, title, body) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT count(*) FROM posts WHERE campaign_id = ?2) < 500')
    .bind(crypto.randomUUID(), k.id, title, message).run()
  if (!r.meta.changes) fail(409, 'That is too many updates. Delete some old ones first.')
  return c.json(b.notify === true ? await notify(c, k.name, `${k.name}: ${title}`, `${title}\n\n${message}`) : {}, 201)
})
dm.put('/posts/:id', async (c) => {
  const b = await body(c), title = text(b.title, 'The title', 100), message = prose(b.body, 'The update', 5000)
  if (!message) fail(400, 'Write the update first.')
  const r = await c.env.DB.prepare('UPDATE posts SET title = ?, body = ? WHERE id = ? AND campaign_id = ?').bind(title, message, c.req.param('id'), c.get('member').campaign_id).run()
  if (!r.meta.changes) fail(404, 'That update was already removed.')
  return c.json({})
})
dm.delete('/posts/:id', async (c) => {
  const r = await c.env.DB.prepare('DELETE FROM posts WHERE id = ? AND campaign_id = ?').bind(c.req.param('id'), c.get('member').campaign_id).run()
  if (!r.meta.changes) fail(404, 'That update was already removed.')
  return c.json({})
})
dm.post('/join-code', async (c) => {
  await c.env.DB.prepare('UPDATE campaigns SET join_code = ? WHERE id = ?').bind(newToken(), c.get('member').campaign_id).run()
  return c.json({ ok: true })
})
dm.post('/members', async (c) => {
  const name = text((await body(c)).name, 'Player name', 30)
  return c.json({ token: await addMember(c, c.get('member').campaign_id, name, null) }, 201)
})
dm.post('/members/:id/link', async (c) => {
  const token = newToken()
  const r = await c.env.DB.prepare('UPDATE members SET token_hash = ? WHERE id = ? AND campaign_id = ?')
    .bind(await hash(token), c.req.param('id'), c.get('member').campaign_id).run()
  if (!r.meta.changes) fail(404, 'That player is no longer in the party.')
  // A new link shuts out every old one, including those in emails.
  await c.env.DB.prepare('DELETE FROM email_links WHERE member_id = ?').bind(c.req.param('id')).run()
  return c.json({ token })
})
dm.delete('/members/:id', async (c) => {
  const id = c.req.param('id'), camp = c.get('member').campaign_id
  const own = 'SELECT id FROM members WHERE id = ? AND campaign_id = ? AND is_dm = 0'
  const [, r] = await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM availability WHERE member_id IN (${own})`).bind(id, camp),
    c.env.DB.prepare(`DELETE FROM members WHERE id IN (${own})`).bind(id, camp),
  ])
  if (!r?.meta.changes) fail(404, 'That player is no longer in the party.')
  return c.json({ ok: true })
})
app.route('/dm', dm)

export default app
