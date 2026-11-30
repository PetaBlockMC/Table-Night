import {
  CADENCES,
  MAX_MIN_PLAYERS,
  START_FLEX,
  type Cadence,
  type Game,
  type Marks,
  type Prefs,
  type Status,
} from './types'
import { MONTHS, WEEKDAYS_LONG, addDays, isDate, pretty, yearDates } from './dates'
import { copyWeek, matchPattern, plan, type Change } from './patterns'

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  /** What the assistant proposed in this turn, and what the person did with it. */
  calls?: ToolCall[]
  outcome?: 'applied' | 'dismissed'
}
export const MAX_MESSAGE = 6000
export interface SettingsPatch {
  name?: string
  openJoin?: boolean
  prefs?: Partial<Prefs>
}
export interface GameChange {
  date: string
  remove: boolean
  time: string
  place: string
  note: string
}
/** One readable line of a proposal. `part` says what saves it: a game's date, or one of the named parts. */
export interface Line {
  text: string
  part: string
  done?: boolean
}
export interface Proposal {
  changes: Change
  settings: SettingsPatch
  lines: Line[]
  games: GameChange[]
  post: { title: string; body: string } | null
  /** A new wiki page, hidden until the DM shows it. */
  page: { title: string; section: string; text: string } | null
  /** base is the text this was written against, so a newer edit is never overwritten. */
  info: { text: string; base: string } | null
}
export interface ChatReply {
  reply: string
  proposal: Proposal | null
  calls: ToolCall[]
}
export interface ToolCall {
  name: string
  args: Record<string, unknown>
}

const STATUS = { yes: 'Yes', maybe: 'Maybe', no: 'No', clear: 'Blank' } as const
const ORD: Record<number, string> = { 1: 'first', 2: '2nd', 3: '3rd', 4: '4th', 5: '5th', [-1]: 'last' }
const ints = (v: unknown, ok: (n: number) => boolean): number[] | null =>
  v === undefined || v === null
    ? []
    : Array.isArray(v) && v.every((n) => Number.isInteger(n) && ok(n as number))
      ? [...new Set(v as number[])]
      : null
const inRange = (lo: number, hi: number) => (n: number) => n >= lo && n <= hi
const list = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`)

/**
 * Turns the model's tool calls into exact changes. The model's arguments are untrusted:
 * anything malformed is dropped and reported, never guessed at.
 */
export function buildProposal(
  calls: ToolCall[],
  o: { year: number; marks: Marks; today: string; isDm: boolean; info: string; games: Game[] },
): { proposal: Proposal | null; problems: string[]; accepted: ToolCall[] } {
  const changes: Change = {},
    settings: SettingsPatch = {},
    lines: Line[] = [],
    problems: string[] = [],
    accepted: ToolCall[] = []
  const say = (part: string, text: string) => {
    lines.push({ part, text })
  }
  const games = new Map<string, GameChange>()
  let post: Proposal['post'] = null,
    page: Proposal['page'] = null,
    info: string | null = null
  const str = (v: unknown, max: number): string | null =>
    typeof v === 'string' && v.trim().length <= max ? v.replace(/\r\n?/g, '\n').trim() : null
  const marks: Marks = { ...o.marks }
  const take = (c: Change, label: string) => {
    const n = Object.keys(c).length,
      replaced = Object.keys(c).filter((d) => o.marks[d]).length
    say(
      'nights',
      n
        ? `${label} (${n} night${n === 1 ? '' : 's'}${replaced ? `, replacing ${replaced} answered` : ''})`
        : `${label}: already set, or in the past`,
    )
    for (const [d, s] of Object.entries(c)) {
      changes[d] = s
      if (s) marks[d] = s
      else delete marks[d]
    }
  }
  // Half a request is worse than none: refuse rather than silently dropping the tail.
  if (calls.length > 20)
    return { proposal: null, problems: ['everything, because that was too many changes at once'], accepted: [] }
  for (const { name, args: a } of calls) {
    const before = lines.length,
      kept = { ...a }
    try {
      if (name === 'mark_dates' || name === 'mark_pattern') {
        const st = a.status
        if (typeof st !== 'string' || !Object.hasOwn(STATUS, st)) {
          problems.push('an answer I did not recognise')
          continue
        }
        const to = st === 'clear' ? null : (st as Status),
          as = STATUS[st as keyof typeof STATUS],
          only = a.only_blank === true && to !== null
        if (name === 'mark_dates') {
          const ds = Array.isArray(a.dates) ? a.dates : []
          if (
            !ds.length ||
            ds.length > 366 ||
            !ds.every((d): d is string => isDate(d) && d.startsWith(String(o.year)))
          ) {
            problems.push(`dates outside ${o.year}`)
            continue
          }
          const u = [...new Set(ds)].sort()
          take(
            plan(u, () => to, marks, o.today, only),
            `${as}: ${u.length > 6 ? `${u.slice(0, 5).map(pretty).join('; ')}; and ${u.length - 5} more` : u.map(pretty).join('; ')}`,
          )
          continue
        }
        const ordinals = ints(a.ordinals, (n) => n === -1 || (n >= 1 && n <= 5)),
          weekdays = ints(a.weekdays, inRange(0, 6)),
          months = ints(a.months, inRange(1, 12))
        const from = a.from ?? `${o.year}-01-01`,
          until = a.to ?? `${o.year}-12-31`
        if (!ordinals || !weekdays || !months || !isDate(from) || !isDate(until) || from > until) {
          problems.push('a pattern I could not read')
          continue
        }
        const days = weekdays.length ? weekdays : [0, 1, 2, 3, 4, 5, 6],
          mode = a.mode === 'week' ? ('week' as const) : ('weekday' as const)
        const dates = matchPattern(o.year, { mode, ordinals, weekdays: days, months: months.map((m) => m - 1) }).filter(
          (d) => d >= from && d <= until,
        )
        const nth = ordinals.length ? list(ordinals.map((n) => ORD[n]!)) : 'every'
        const dayText = days.length === 7 ? 'day' : list([...days].sort().map((d) => WEEKDAYS_LONG[d]!))
        const when = months.length ? ` in ${list([...months].sort((x, y) => x - y).map((m) => MONTHS[m - 1]!))}` : ''
        const span =
          from !== `${o.year}-01-01` || until !== `${o.year}-12-31` ? `, ${pretty(from)} to ${pretty(until)}` : ''
        take(
          plan(dates, () => to, marks, o.today, only),
          `${as}: ${mode === 'week' && ordinals.length ? `${dayText} in the ${nth} week of the month` : `${nth} ${dayText}`}${when}${span}`,
        )
      } else if (name === 'mark_interval') {
        const st = a.status,
          until = a.to ?? `${o.year}-12-31`,
          every = a.every as number
        if (
          typeof st !== 'string' ||
          !Object.hasOwn(STATUS, st) ||
          !isDate(a.start) ||
          !a.start.startsWith(String(o.year)) ||
          !isDate(until) ||
          until < a.start ||
          !Number.isInteger(every) ||
          !inRange(1, 26)(every)
        ) {
          problems.push('a repeat I could not read')
          continue
        }
        const to = st === 'clear' ? null : (st as Status),
          dates: string[] = []
        for (let d = a.start; d <= until && d.startsWith(String(o.year)); d = addDays(d, every * 7)) dates.push(d)
        take(
          plan(dates, () => to, marks, o.today, a.only_blank === true && to !== null),
          `${STATUS[st as keyof typeof STATUS]}: every ${every === 1 ? 'week' : every === 2 ? 'other week' : `${every} weeks`} from ${pretty(a.start)}${until !== `${o.year}-12-31` ? ` to ${pretty(until)}` : ''}`,
        )
      } else if (name === 'copy_week') {
        if (
          !isDate(a.source) ||
          !a.source.startsWith(String(o.year)) ||
          !Number.isInteger(a.every) ||
          !inRange(1, 26)(a.every as number)
        ) {
          problems.push('a week I could not read')
          continue
        }
        take(
          copyWeek(o.year, a.source, a.every as number, marks, o.today, a.only_blank === true),
          `Copy the week of ${pretty(a.source)} every ${a.every === 1 ? 'week' : `${a.every} weeks`}`,
        )
      } else if (
        name === 'schedule_game' ||
        name === 'remove_game' ||
        name === 'write_update' ||
        name === 'edit_info'
      ) {
        if (!o.isDm) {
          problems.push('the game page, which only the DM can change')
          continue
        }
        if (name === 'write_update') {
          const title = str(a.title, 100),
            text = str(a.body, 5000)
          if (!title || !text) problems.push('an update without a usable title and text')
          else if (post) problems.push('a second update; I can write one at a time')
          else {
            post = { title: title.replace(/\s+/g, ' '), body: text }
            say('post', `Post an update: ${post.title}`)
          }
        } else if (name === 'edit_info') {
          const t = str(a.text, 5000),
            old: string = info ?? o.info
          const full: string | null =
            t === null
              ? null
              : a.mode === 'append'
                ? [old, t].filter(Boolean).join('\n')
                : a.mode === 'replace'
                  ? t
                  : null
          if (full === null || full.length > 5000)
            problems.push('a game info edit that was unclear or over 5,000 characters')
          else {
            info = full
            say(
              'info',
              full ? (a.mode === 'append' ? 'Add to the game info' : 'Replace the game info') : 'Clear the game info',
            )
          }
        } else {
          const d = a.date,
            had = o.games.find((g) => g.date === d)
          if (!isDate(d) || !d.startsWith(String(o.year)) || d < o.today) {
            problems.push(`a game date that has passed or is outside ${o.year}`)
            continue
          }
          if (name === 'remove_game') {
            if (!had) {
              problems.push(`the game on ${pretty(d)}, which isn't scheduled`)
              continue
            }
            games.set(d, { date: d, remove: true, time: '', place: '', note: '' })
            say(d, `Remove the game: ${pretty(d)}`)
            continue
          }
          // Anything not mentioned stays as it was.
          const time = a.time === undefined ? (had?.time ?? '') : str(a.time, 5),
            place = a.place === undefined ? (had?.place ?? '') : str(a.place, 120),
            note = a.note === undefined ? (had?.note ?? '') : str(a.note, 500)
          if (time === null || place === null || note === null || (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) {
            problems.push('a game time, place or note I could not use')
            continue
          }
          games.set(d, { date: d, remove: false, time, place, note })
          say(
            d,
            `${had ? 'Update the game' : 'Schedule a game'}: ${[pretty(d) + (time ? ` at ${time}` : ''), place, note].filter(Boolean).join(', ')}`,
          )
        }
      } else if (name === 'write_wiki_page') {
        if (!o.isDm) {
          problems.push('the wiki, which only the DM can write')
          continue
        }
        const title = str(a.title, 80)?.replace(/\s+/g, ' '),
          section = str(a.section, 40)?.replace(/\s+/g, ' '),
          text = str(a.text, 5000)
        if (!title || !section || !text) problems.push('a wiki page without a usable title, section and text')
        else if (page) problems.push('a second wiki page; I can write one at a time')
        else {
          page = { title, section, text }
          say('page', `New hidden wiki page: ${title}, in ${section}`)
        }
      } else if (name === 'change_settings') {
        if (!o.isDm) {
          problems.push('campaign settings, which only the DM can change')
          continue
        }
        const p: Partial<Prefs> = {}
        const drop = (key: string, what: string) => {
          delete kept[key]
          problems.push(what)
        }
        if (a.cadence !== undefined) {
          if (typeof a.cadence === 'string' && Object.hasOwn(CADENCES, a.cadence)) {
            p.cadence = a.cadence as Cadence
            say('settings', `Play: ${CADENCES[p.cadence].toLowerCase()}`)
          } else drop('cadence', 'how often you play')
        }
        if (a.start_date !== undefined) {
          if (isDate(a.start_date) && a.start_date.startsWith(String(o.year))) {
            p.startDate = a.start_date
            say('settings', `First session: around ${pretty(p.startDate)}`)
          } else drop('start_date', `a start date outside ${o.year}`)
        }
        if (a.start_flex !== undefined) {
          // The settings form offers exactly these choices.
          if (START_FLEX.includes(a.start_flex as number)) {
            p.startFlex = a.start_flex as number
            say('settings', p.startFlex ? `Start date can move: ${p.startFlex} days either way` : 'Start date: exact')
          } else drop('start_flex', 'how far the start can move')
        }
        if (a.weekdays !== undefined) {
          const w = ints(a.weekdays, inRange(0, 6))
          if (w) {
            p.weekdays = w.sort()
            say('settings', `Preferred nights: ${w.length ? list(w.map((d) => WEEKDAYS_LONG[d]!)) : 'any'}`)
          } else drop('weekdays', 'the preferred nights')
        }
        if (a.min_players !== undefined) {
          if (Number.isInteger(a.min_players) && inRange(0, MAX_MIN_PLAYERS)(a.min_players as number)) {
            p.minPlayers = a.min_players as number
            say('settings', `Players needed: ${p.minPlayers || 'everyone'}`)
          } else drop('min_players', 'the players needed')
        }
        if (Object.keys(p).length) settings.prefs = { ...settings.prefs, ...p }
        if (a.campaign_name !== undefined) {
          const s = typeof a.campaign_name === 'string' ? a.campaign_name.trim().replace(/\s+/g, ' ') : ''
          if (s && s.length <= 60) {
            settings.name = s
            say('settings', `Campaign name: ${s}`)
          } else drop('campaign_name', 'the campaign name')
        }
        if (typeof a.open_join === 'boolean') {
          settings.openJoin = a.open_join
          say('settings', `Players adding themselves: ${a.open_join ? 'allowed' : 'off'}`)
        }
      } else problems.push('something I cannot do here')
    } finally {
      // Only what made it into the proposal is shown to the model again later.
      if (lines.length > before) accepted.push({ name, args: kept })
    }
  }
  // Later calls can undo earlier ones; keep only real differences.
  for (const [d, s] of Object.entries(changes)) if ((o.marks[d] ?? null) === s) delete changes[d]
  const infoChange = info !== null && info !== o.info ? { text: info, base: o.info } : null
  const any = Object.keys(changes).length || Object.keys(settings).length || games.size || post || page || infoChange
  return {
    proposal: any
      ? {
          changes,
          settings,
          lines,
          games: [...games.values()].sort((x, y) => Number(y.remove) - Number(x.remove)),
          post,
          page,
          info: infoChange,
        }
      : null,
    problems: [...problems, ...(any ? [] : lines.map((l) => l.text))],
    accepted,
  }
}

export const marksByMonth = (year: number, marks: Marks, from: string) => {
  const out: string[] = []
  for (let m = 0; m < 12; m++) {
    const parts = (['yes', 'maybe', 'no'] as const).flatMap((s) => {
      const ds = yearDates(year).filter((d) => d >= from && Number(d.slice(5, 7)) === m + 1 && marks[d] === s)
      return ds.length ? [`${s} ${ds.map((d) => Number(d.slice(8))).join(',')}`] : []
    })
    if (parts.length) out.push(`${MONTHS[m]}: ${parts.join('; ')}`)
  }
  return out.join('\n') || 'none'
}
