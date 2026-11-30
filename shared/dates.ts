/** Dates are plain YYYY-MM-DD strings; all maths is in UTC so DST can't shift a day. */
export const toDate = (s: string) => new Date(s + 'T00:00:00Z')
export const iso = (d: Date) => d.toISOString().slice(0, 10)
export const make = (y: number, m: number, d: number) => iso(new Date(Date.UTC(y, m, d)))
export const addDays = (s: string, n: number) => iso(new Date(toDate(s).getTime() + n * 864e5))
export const diffDays = (a: string, b: string) => Math.round((toDate(a).getTime() - toDate(b).getTime()) / 864e5)
export const weekday = (s: string) => toDate(s).getUTCDay()
export const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
export const isDate = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(toDate(s).getTime()) && iso(toDate(s)) === s
export const monthDates = (y: number, m: number) =>
  Array.from({ length: daysInMonth(y, m) }, (_, i) => make(y, m, i + 1))
export const yearDates = (y: number) => Array.from({ length: 12 }, (_, m) => monthDates(y, m)).flat()
export const addMonths = (s: string, n: number) => {
  const d = toDate(s),
    y = d.getUTCFullYear(),
    m = d.getUTCMonth() + n
  const first = new Date(Date.UTC(y, m, 1))
  return make(
    first.getUTCFullYear(),
    first.getUTCMonth(),
    Math.min(d.getUTCDate(), daysInMonth(first.getUTCFullYear(), first.getUTCMonth())),
  )
}
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
export const pretty = (s: string) => {
  const d = toDate(s)
  return `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]!.slice(0, 3)} ${d.getUTCDate()}`
}
export const todayLocal = () => {
  const d = new Date()
  return make(d.getFullYear(), d.getMonth(), d.getDate())
}
