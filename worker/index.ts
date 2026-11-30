import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { verifyTurnstile } from './turnstile'
import { ask } from './assistant'
import { buildProposal, type ChatMessage, type ChatReply } from '../shared/assistant'
import { addDays, isDate } from '../shared/dates'
import { CADENCES, MAX_MEMBERS, type Campaign, type Marks, type Prefs, type State, type Status } from '../shared/types'

interface MemberRow { id: string; campaign_id: string; name: string; is_dm: number }
interface CampaignRow { id: string; name: string; year: number; join_code: string; open_join: number; prefs: string }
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

app.use('*', bodyLimit({ maxSize: 64 * 1024 }))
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

// Everything below needs a private link.
app.use('*', async (c, next) => {
  const t = bearer(c)
  const m = t ? await c.env.DB.prepare('SELECT id, campaign_id, name, is_dm FROM members WHERE token_hash = ?').bind(await hash(t)).first<MemberRow>() : null
  if (!m) return fail(401, 'This private link is not valid. Ask your DM for a new one.')
  c.set('member', m)
  await next()
})

async function loadState(c: Context<App>): Promise<State> {
  const me = c.get('member'), k = await getCampaign(c, me.campaign_id)
  const [members, marks] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT id, name, is_dm FROM members WHERE campaign_id = ? ORDER BY is_dm DESC, created_at, name').bind(k.id),
    c.env.DB.prepare('SELECT a.member_id, a.date, a.status FROM availability a JOIN members m ON m.id = a.member_id WHERE m.campaign_id = ?').bind(k.id),
  ])
  const availability: Record<string, Marks> = {}
  for (const r of (marks?.results ?? []) as { member_id: string; date: string; status: Status }[])
    (availability[r.member_id] ??= {})[r.date] = r.status
  const campaign: Campaign = { id: k.id, name: k.name, year: k.year, openJoin: !!k.open_join, prefs: JSON.parse(k.prefs) as Prefs }
  if (me.is_dm) campaign.joinCode = k.join_code
  const state: State = {
    campaign, availability, me: { id: me.id, name: me.name, isDm: !!me.is_dm },
    members: ((members?.results ?? []) as MemberRow[]).map((m) => ({ id: m.id, name: m.name, isDm: !!m.is_dm })),
  }
  return state
}
app.get('/state', async (c) => c.json(await loadState(c)))

const CHAT_PER_CAMPAIGN = 100, CHAT_PER_SITE = 500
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
    const { role, content } = (m ?? {}) as Partial<ChatMessage>
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string' || !content.trim() || content.length > 2000) return fail(400, 'Messages must be 1 to 1,000 characters.')
    if (role === 'user' && content.length > 1000) return fail(400, 'Messages must be 1 to 1,000 characters.')
    return { role, content }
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
    console.error(JSON.stringify({ message: 'chat failed', error: e instanceof Error ? e.name : 'unknown' }))
    return c.json({ error: 'The Sage could not answer. Try again.' }, 502)
  }
  const { proposal, problems } = buildProposal(answer.calls, { year: state.campaign.year, marks: state.availability[state.me.id] ?? {}, today, isDm: state.me.isDm })
  const note = problems.length ? `I left out: ${problems.join('; ')}.` : ''
  const reply = [answer.text || (proposal ? 'Here is what I would change.' : ''), note].filter(Boolean).join('\n') || "I didn't catch that. Could you say it another way?"
  return c.json({ reply, proposal } satisfies ChatReply)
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
  const open = typeof b.openJoin === 'boolean' ? Number(b.openJoin) : k.open_join
  await c.env.DB.prepare('UPDATE campaigns SET name = ?, prefs = ?, open_join = ? WHERE id = ?').bind(name, prefs, open, k.id).run()
  return c.json({ ok: true })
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
