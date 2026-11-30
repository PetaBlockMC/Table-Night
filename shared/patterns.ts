import type { Marks, Status } from './types'
import { addDays, daysInMonth, toDate, weekday, yearDates } from './dates'

export type Change = Record<string, Status | null>
/** 1-5, or -1 for the last. An empty list means every one. */
export interface Pattern {
  mode: 'weekday' | 'week'
  ordinals: number[]
  weekdays: number[]
  months: number[]
}

/** weekday mode: "3rd Friday". week mode: "Friday of the 3rd calendar row" (weeks start on Sunday). */
export function matchPattern(year: number, p: Pattern): string[] {
  return yearDates(year).filter((s) => {
    const d = toDate(s),
      day = d.getUTCDate(),
      m = d.getUTCMonth(),
      wd = d.getUTCDay()
    if (!p.weekdays.includes(wd) || (p.months.length && !p.months.includes(m))) return false
    if (!p.ordinals.length) return true
    const total = daysInMonth(year, m)
    let nth: number, last: boolean
    if (p.mode === 'weekday') {
      nth = Math.ceil(day / 7)
      last = day + 7 > total
    } else {
      const offset = new Date(Date.UTC(year, m, 1)).getUTCDay()
      nth = Math.ceil((day + offset) / 7)
      last = nth === Math.ceil((total + offset) / 7)
    }
    return p.ordinals.includes(nth) || (last && p.ordinals.includes(-1))
  })
}

/** Keeps only real changes: today onward, optionally leaving marked nights alone. */
export function plan(
  dates: string[],
  to: (s: string) => Status | null,
  marks: Marks,
  from: string,
  onlyBlank: boolean,
): Change {
  const out: Change = {}
  for (const s of dates) {
    const next = to(s),
      now = marks[s] ?? null
    if (s < from || next === now || (onlyBlank && now)) continue
    out[s] = next
  }
  return out
}

/** Repeats the Sunday-Saturday week containing `source` every `every` weeks through the year's end. */
export function copyWeek(
  year: number,
  source: string,
  every: number,
  marks: Marks,
  from: string,
  onlyBlank: boolean,
): Change {
  const start = addDays(source, -weekday(source))
  const dates: string[] = [],
    src: Record<string, string> = {}
  for (let w = every; w <= 53; w += every)
    for (let i = 0; i < 7; i++) {
      const s = addDays(start, w * 7 + i)
      if (!s.startsWith(String(year))) continue
      dates.push(s)
      src[s] = addDays(start, i)
    }
  // Blank source nights copy nothing, so they never erase an answer.
  return plan(
    dates.filter((s) => marks[src[s]!]),
    (s) => marks[src[s]!] ?? null,
    marks,
    from,
    onlyBlank,
  )
}
