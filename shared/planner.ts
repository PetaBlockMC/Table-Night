import type { Prefs, State } from './types'
import { addDays, addMonths, diffDays, weekday, yearDates } from './dates'

export interface Night {
  date: string
  yes: string[]
  maybe: string[]
  no: string[]
  blank: string[]
  /** Players (DM excluded) who said yes or maybe. */
  players: number
  needed: number
  dmIn: boolean
  playable: boolean
  everyone: boolean
  score: number
}
export interface Slot {
  ideal: string
  night: Night | null
}

export function rateNight(date: string, s: Pick<State, 'members' | 'availability' | 'campaign'>): Night {
  const n: Night = {
    date,
    yes: [],
    maybe: [],
    no: [],
    blank: [],
    players: 0,
    needed: 0,
    dmIn: false,
    playable: false,
    everyone: false,
    score: 0,
  }
  let total = 0
  for (const m of s.members) {
    const st = s.availability[m.id]?.[date]
    n[st ?? 'blank'].push(m.name)
    const coming = st === 'yes' || st === 'maybe'
    if (m.isDm) n.dmIn = coming
    else {
      total++
      if (coming) n.players++
    }
  }
  const { minPlayers, weekdays } = s.campaign.prefs
  n.needed = Math.max(1, Math.min(minPlayers || total, total))
  n.playable = n.dmIn && total > 0 && n.players >= n.needed
  n.everyone = n.playable && n.players === total
  // Attendance first; preferred weekday then breaks near-ties.
  n.score = n.yes.length * 10 + n.maybe.length * 6 + (weekdays.includes(weekday(date)) ? 4 : 0)
  return n
}

export function bestNights(s: State, from: string): Night[] {
  return yearDates(s.campaign.year)
    .filter((d) => d >= from)
    .map((d) => rateNight(d, s))
    .filter((n) => n.playable)
    .sort((a, b) => Number(b.everyone) - Number(a.everyone) || b.score - a.score || a.date.localeCompare(b.date))
}

const DAYS = { weekly: 7, biweekly: 14, triweekly: 21, fourweekly: 28, monthly: 30 } as const
const idealDate = (p: Prefs, k: number) =>
  p.cadence === 'monthly' ? addMonths(p.startDate, k) : addDays(p.startDate, k * DAYS[p.cadence])

/** The first beat of the same rhythm that falls in `year`, stepping on or back from the start date. */
export function startInYear(p: Prefs, year: number): string {
  if (p.startDate.startsWith(String(year))) return p.startDate
  const step = Number(p.startDate.slice(0, 4)) < year ? 1 : -1
  let k = 0
  while (Number(idealDate(p, k).slice(0, 4)) * step < year * step) k += step
  // Going back lands on the year's last beat, so keep going to its first.
  if (step < 0) while (idealDate(p, k - 1).startsWith(String(year))) k--
  return idealDate(p, k)
}

/** The session after `after` (the game being announced or cancelled), or else after the next confirmed game. */
export function followingGame(
  s: State,
  from: string,
  after = s.games.find((g) => g.date >= from)?.date,
): { date: string; confirmed: boolean } | null {
  const booked = s.games.find((g) => g.date >= from && (!after || g.date > after))
  if (booked) return { date: booked.date, confirmed: true }
  const clear = after ? addDays(after, Math.ceil(DAYS[s.campaign.prefs.cadence] / 2)) : from
  const start = clear > from ? clear : from
  for (const x of planSchedule(s, start)) {
    const date = x.night?.date ?? x.ideal
    if (date >= start) return { date, confirmed: false }
  }
  return null
}

/**
 * Walks a fixed rhythm from the start date, choosing the best playable night near each beat.
 * A confirmed game near a beat is that beat's session, and no suggestion crowds any confirmed game.
 */
export function planSchedule(s: State, from: string): Slot[] {
  const p = s.campaign.prefs,
    gap = DAYS[p.cadence],
    year = String(s.campaign.year)
  const flex = Math.floor((gap - 1) / 2),
    apart = Math.ceil(gap / 2),
    out: Slot[] = []
  const booked = s.games.map((g) => g.date),
    used = new Set<string>()
  let prev = ''
  for (let k = 0; ; k++) {
    const ideal = idealDate(p, k)
    if (!ideal.startsWith(year)) break
    const reach = k === 0 ? p.startFlex : flex
    const off = (d: string) => Math.abs(diffDays(d, ideal))
    const game = booked
      .filter((d) => off(d) <= reach && !used.has(d))
      .sort((a, b) => off(a) - off(b) || a.localeCompare(b))[0]
    if (game) {
      used.add(game)
      if (game > prev) prev = game
      if (game >= from) out.push({ ideal, night: rateNight(game, s) })
      continue
    }
    let best: Night | null = null,
      bestValue = -Infinity
    for (let o = -reach; o <= reach; o++) {
      const d = addDays(ideal, o)
      if (d < from || !d.startsWith(year) || (prev && diffDays(d, prev) < apart)) continue
      if (booked.some((g) => Math.abs(diffDays(d, g)) < apart)) continue
      const n = rateNight(d, s)
      const value = n.score + (n.everyone ? 20 : 0) - Math.abs(o) * 0.5
      if (n.playable && value > bestValue) {
        best = n
        bestValue = value
      }
    }
    if (best) prev = best.date
    if (best || addDays(ideal, reach) >= from) out.push({ ideal, night: best })
  }
  return out
}
