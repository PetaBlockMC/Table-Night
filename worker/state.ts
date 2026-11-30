import type { Context } from 'hono'
import type { Campaign, Game, Marks, Post, Prefs, State, Status } from '../shared/types'
import { getCampaign, type App, type MemberRow } from './http'

/** m***@x***.com. Custom domains can name a person, so only the ending is shown. */
const mask = (email: string) => email.replace(/^(.)[^@]*@(.).*(\.[^.]+)$/, '$1***@$2***$3')

export async function loadState(c: Context<App>): Promise<State> {
  const me = c.get('member'),
    k = await getCampaign(c, me.campaign_id)
  // Other years' answers and games are kept, but only the current year is shown.
  const year = [`${k.year}-01-01`, `${k.year}-12-31`]
  const [members, marks, games, posts, sub, subs] = await c.env.DB.batch([
    c.env.DB.prepare(
      'SELECT id, name, is_dm FROM members WHERE campaign_id = ? ORDER BY is_dm DESC, created_at, name',
    ).bind(k.id),
    c.env.DB.prepare(
      'SELECT a.member_id, a.date, a.status FROM availability a JOIN members m ON m.id = a.member_id WHERE m.campaign_id = ? AND a.date BETWEEN ? AND ?',
    ).bind(k.id, ...year),
    c.env.DB.prepare(
      'SELECT id, date, time, place, note FROM games WHERE campaign_id = ? AND date BETWEEN ? AND ? ORDER BY date',
    ).bind(k.id, ...year),
    c.env.DB.prepare(
      'SELECT id, title, body, created_at AS createdAt FROM posts WHERE campaign_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50',
    ).bind(k.id),
    c.env.DB.prepare('SELECT email, active FROM subscribers WHERE member_id = ?').bind(me.id),
    c.env.DB.prepare('SELECT count(*) AS n FROM subscribers WHERE campaign_id = ? AND active = 1').bind(k.id),
  ])
  const mine = sub?.results[0] as { email: string; active: number } | undefined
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
  }
  if (me.is_dm) campaign.joinCode = k.join_code
  const state: State = {
    games: (games?.results ?? []) as Game[],
    posts: (posts?.results ?? []) as Post[],
    // Masked so a DM who reissues a player's link can't read their address.
    subscription: mine ? { email: mask(mine.email), active: !!mine.active } : null,
    ...(me.via_email && { viaEmail: true }),
    ...(me.is_dm && { subscribers: (subs?.results[0] as { n: number } | undefined)?.n ?? 0 }),
    campaign,
    availability,
    me: { id: me.id, name: me.name, isDm: !!me.is_dm },
    members: ((members?.results ?? []) as MemberRow[]).map((m) => ({ id: m.id, name: m.name, isDm: !!m.is_dm })),
  }
  return state
}
