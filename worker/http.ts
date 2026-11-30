import type { Context, MiddlewareHandler, Next } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { isDate } from '../shared/dates'
import { CADENCES, MAX_MEMBERS, MAX_MIN_PLAYERS, START_FLEX, type Prefs } from '../shared/types'
import { givePass } from './pass'
import { verifyTurnstile } from './turnstile'

export interface MemberRow {
  id: string
  campaign_id: string
  name: string
  is_dm: number
  via_email?: number
  /** Of the key they came with. */
  token_hash: string
}
export interface CampaignRow {
  id: string
  name: string
  year: number
  join_code: string
  open_join: number
  prefs: string
  info: string
  theme: string
}
export type App = { Bindings: Env; Variables: { member: MemberRow } }

export const fail = (status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 507, message: string): never => {
  throw new HTTPException(status, { message })
}

export function newToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(24))
  return btoa(String.fromCharCode(...b))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
}
export async function hash(token: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
export const bearer = (c: Context<App>) => c.req.header('Authorization')?.match(/^Bearer ([\w-]{32})$/)?.[1]

export async function body(c: Context<App>): Promise<Record<string, unknown>> {
  const b: unknown = await c.req.json().catch(() => null)
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail(400, 'That request could not be read.')
  return b as Record<string, unknown>
}
export function text(v: unknown, label: string, max: number): string {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : ''
  return s && s.length <= max ? s : fail(400, `${label} must be 1 to ${max} characters.`)
}
/** Longer text: keeps line breaks, may be empty. */
export function prose(v: unknown, label: string, max: number): string {
  const s = v === undefined ? '' : typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : null
  return s !== null && s.length <= max
    ? s
    : fail(400, `${label} must be at most ${max.toLocaleString('en')} characters.`)
}
export const int = (v: unknown, lo: number, hi: number): v is number =>
  Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi

export function parsePrefs(v: unknown, year: number): Prefs {
  const p = (v && typeof v === 'object' ? v : {}) as Partial<Prefs>
  if (typeof p.cadence !== 'string' || !Object.hasOwn(CADENCES, p.cadence))
    return fail(400, 'Choose how often you play.')
  if (!isDate(p.startDate) || !p.startDate.startsWith(String(year)))
    return fail(400, `The start date must be in ${year}.`)
  if (!START_FLEX.includes(p.startFlex!)) return fail(400, 'Choose how flexible the start date is.')
  if (!Array.isArray(p.weekdays) || !p.weekdays.every((d) => int(d, 0, 6))) return fail(400, 'Choose valid weekdays.')
  if (!int(p.minPlayers, 0, MAX_MIN_PLAYERS)) return fail(400, 'Choose a valid minimum number of players.')
  return {
    cadence: p.cadence,
    startDate: p.startDate,
    startFlex: p.startFlex!,
    weekdays: [...new Set(p.weekdays)].sort(),
    minPlayers: p.minPlayers,
  }
}

/** Writes and emails: strict. Looking up an invite: looser, so a whole table on one connection can join at once. */
export async function limit(c: Context<App>, limiter: RateLimit = c.env.CREATE_LIMIT) {
  const { success } = await limiter.limit({ key: c.req.header('CF-Connecting-IP') ?? 'local' })
  if (!success) fail(429, 'Too many attempts. Wait a minute and try again.')
}
export async function human(c: Context<App>, token: unknown, action: string) {
  if (!(await verifyTurnstile(c.env, token, action))) fail(403, "The bot check didn't pass. Try again.")
}
export async function getCampaign(c: Context<App>, id: string): Promise<CampaignRow> {
  const row = await c.env.DB.prepare('SELECT * FROM campaigns WHERE id = ?').bind(id).first<CampaignRow>()
  return row ?? fail(404, 'This campaign no longer exists.')
}
export const keyOf = (v: unknown) =>
  typeof v === 'string' && /^[\w-]{32}$/.test(v) ? v : fail(404, 'This email link is not valid.')
export function emailOf(v: unknown): string {
  const email = text(v, 'Your email', 254).toLowerCase()
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email))
    fail(400, 'Enter a valid email address.')
  return email
}
export const nameTaken = (e: unknown) => e instanceof Error && e.message.includes('UNIQUE')
/** Inserts atomically so the cap and the open-join switch can't be raced. */
export async function addMember(
  c: Context<App>,
  campaignId: string,
  name: string,
  code: string | null,
): Promise<string> {
  const token = newToken()
  try {
    const r = await c.env.DB.prepare(
      `INSERT INTO members (id, campaign_id, name, token_hash)
       SELECT ?1, c.id, ?3, ?4 FROM campaigns c
       WHERE c.id = ?2 AND (?5 IS NULL OR (c.open_join = 1 AND c.join_code = ?5))
         AND (SELECT count(*) FROM members WHERE campaign_id = c.id) < ?6`,
    )
      .bind(crypto.randomUUID(), campaignId, name, await hash(token), code, MAX_MEMBERS)
      .run()
    if (!r.meta.changes) fail(409, `The party is full (${MAX_MEMBERS}) or closed to new players.`)
  } catch (e) {
    if (nameTaken(e))
      fail(
        409,
        'Someone in this party already uses that name. If that is you, use your private link or ask the DM for a new one.',
      )
    throw e
  }
  return token
}

export const NOT_VALID = 'This private link is not valid. Ask your DM for a new one.'
/** Named on each route rather than applied by position, so an unknown path is a plain 404. */
export const auth: MiddlewareHandler<App> = (c, next) =>
  enter(
    c,
    async () => {
      await givePass(c, c.get('member').campaign_id)
      await next()
    },
    bearer(c),
  )
/** Browsers can't send Authorization with a WebSocket, so its key comes as the second subprotocol. */
export const socketAuth: MiddlewareHandler<App> = (c, next) =>
  enter(c, next, c.req.header('Sec-WebSocket-Protocol')?.match(/^table-talk, ?([\w-]{32})$/)?.[1])
async function enter(c: Context<App>, next: Next, t: string | undefined) {
  const m = t
    ? await c.env.DB.prepare(
        // An emailed link acts as the player, never as the DM: emails get forwarded.
        `SELECT id, campaign_id, name, is_dm, 0 AS via_email, token_hash FROM members WHERE token_hash = ?1
     UNION ALL SELECT m.id, m.campaign_id, m.name, 0, 1, e.token_hash FROM email_links e JOIN members m ON m.id = e.member_id
     WHERE e.token_hash = ?1 AND e.expires > datetime('now') LIMIT 1`,
      )
        .bind(await hash(t))
        .first<MemberRow>()
    : null
  if (!m) return fail(401, NOT_VALID)
  c.set('member', m)
  await next()
}
/** Whether the key they came with still works: it may be replaced while a request runs. */
export async function stillIn(c: Context<App>): Promise<boolean> {
  const row = await c.env.DB.prepare(
    `SELECT 1 FROM members WHERE token_hash = ?1
    UNION ALL SELECT 1 FROM email_links WHERE token_hash = ?1 AND expires > datetime('now') LIMIT 1`,
  )
    .bind(c.get('member').token_hash)
    .first()
  return !!row
}
export const dmOnly: MiddlewareHandler<App> = async (c, next) => {
  if (!c.get('member').is_dm) fail(403, 'Only the DM can do that.')
  await next()
}
/** The site's address, without a trailing slash. */
export const site = (env: Env): string => (env.PUBLIC_URL as string).replace(/\/+$/, '')
