import type { Context } from 'hono'
import type { Campaign, Game, Marks, Post, Prefs, State, Status } from '../shared/types'
import { themeOf } from '../shared/themes'
import { parseDoc } from './docs'
import { fail, getCampaign, type App, type MemberRow } from './http'
import { readable } from './wiki'

/** m***@x***.com. Custom domains can name a person, so only the ending is shown. */
const mask = (email: string) => email.replace(/^(.)[^@]*@(.).*(\.[^.]+)$/, '$1***@$2***$3')

const POSTS = 10
type PostRow = Omit<Post, 'doc'> & { doc: string | null }
/** One more than a page, so the caller knows if there are others. */
const postsQuery = (c: Context<App>, campaign: string, docs: boolean, before: string | null = null) =>
  c.env.DB.prepare(
    `SELECT id, title, body, ${docs ? 'doc' : 'NULL'} AS doc, version, created_at AS createdAt FROM posts
    WHERE campaign_id = ?1 AND (?2 IS NULL OR (created_at, rowid) < (SELECT created_at, rowid FROM posts WHERE id = ?2))
    ORDER BY created_at DESC, rowid DESC LIMIT ${POSTS + 1}`,
  ).bind(campaign, before)
async function toPosts(c: Context<App>, rows: unknown[]) {
  const posts = (rows as PostRow[]).slice(0, POSTS).map((p): Post => ({ ...p, doc: parseDoc(p.doc) })),
    rich = posts.filter((p) => p.doc),
    docs = await readable(
      c,
      rich.map((p) => p.doc!),
    )
  rich.forEach((p, i) => {
    p.doc = docs[i]!
  })
  return { posts, more: rows.length > POSTS }
}
/** The page of updates older than the given one. */
export async function olderPosts(c: Context<App>, before: string): Promise<{ posts: Post[]; more: boolean }> {
  const id = c.get('member').campaign_id
  const [at, rows] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT 1 FROM posts WHERE id = ? AND campaign_id = ?').bind(before, id),
    postsQuery(c, id, true, before),
  ])
  if (!at?.results.length) fail(404, 'That update was removed. Reload the page.')
  return toPosts(c, rows!.results)
}

interface Mine {
  email: string | null
  active: number
  news: number
  recovers: number
  pending: string | null
  wanted: number
}
/** Their address, and one that waits to be confirmed. */
function address(m: Mine | undefined): State['subscription'] {
  const pending = m?.pending ? mask(m.pending) : undefined
  if (m?.active && m.email)
    return {
      email: mask(m.email),
      active: true,
      news: !!m.news,
      recovers: !!m.recovers,
      ...(pending && { pending }),
    }
  if (pending) return { email: pending, active: false, news: !!m!.wanted, recovers: false }
  return m?.email ? { email: mask(m.email), active: false, news: !!m.news, recovers: false } : null
}
/** The text of updates only, unless their documents are asked for. */
export async function loadState(c: Context<App>, docs = false): Promise<State> {
  const me = c.get('member'),
    k = await getCampaign(c, me.campaign_id)
  // Other years' answers and games are kept, but only the current year is shown.
  const year = [`${k.year}-01-01`, `${k.year}-12-31`]
  const [members, marks, games, posts, sub, subs] = await c.env.DB.batch([
    c.env.DB.prepare(
      'SELECT id, name, is_dm, avatar FROM members WHERE campaign_id = ? ORDER BY is_dm DESC, created_at, name',
    ).bind(k.id),
    c.env.DB.prepare(
      'SELECT a.member_id, a.date, a.status FROM availability a JOIN members m ON m.id = a.member_id WHERE m.campaign_id = ? AND a.date BETWEEN ? AND ?',
    ).bind(k.id, ...year),
    c.env.DB.prepare(
      'SELECT id, date, time, place, note FROM games WHERE campaign_id = ? AND date BETWEEN ? AND ? ORDER BY date',
    ).bind(k.id, ...year),
    postsQuery(c, k.id, docs),
    c.env.DB.prepare(
      `SELECT s.email, s.active, s.news, s.active AND s.email IS s.recover_email AS recovers, n.email AS pending, n.news AS wanted
      FROM members m LEFT JOIN subscribers s ON s.member_id = m.id LEFT JOIN new_addresses n ON n.member_id = m.id WHERE m.id = ?`,
    ).bind(me.id),
    c.env.DB.prepare('SELECT count(*) AS n FROM subscribers WHERE campaign_id = ? AND active = 1 AND news = 1').bind(
      k.id,
    ),
  ])
  const mine = sub?.results[0] as Mine | undefined
  const availability: Record<string, Marks> = {}
  for (const r of (marks?.results ?? []) as { member_id: string; date: string; status: Status }[])
    (availability[r.member_id] ??= {})[r.date] = r.status
  const campaign: Campaign = {
    id: k.id,
    name: k.name,
    year: k.year,
    openJoin: !!k.open_join,
    prefs: JSON.parse(k.prefs) as Prefs,
    info: k.info,
    theme: themeOf(k.theme),
  }
  if (me.is_dm) campaign.joinCode = k.join_code
  const latest = await toPosts(c, posts?.results ?? [])
  const state: State = {
    games: (games?.results ?? []) as Game[],
    posts: latest.posts,
    morePosts: latest.more,
    // Masked so a DM who reissues a player's link can't read their address.
    subscription: address(mine),
    ...(me.via_email && { viaEmail: true }),
    ...(me.is_dm && { subscribers: (subs?.results[0] as { n: number } | undefined)?.n ?? 0 }),
    campaign,
    availability,
    me: { id: me.id, name: me.name, isDm: !!me.is_dm },
    members: ((members?.results ?? []) as (MemberRow & { avatar: string | null })[]).map((m) => ({
      id: m.id,
      name: m.name,
      isDm: !!m.is_dm,
      ...(m.avatar && { avatar: m.avatar }),
    })),
  }
  return state
}
