import { addDays } from '../../shared/dates'
import type { Game } from '../../shared/types'

const esc = (s: string) => s.replace(/[\;,]/g, '\\$&').replace(/\r?\n/g, '\\n')
/** Calendar files wrap at 75 bytes, without splitting a character. */
function fold(line: string): string {
  const out: string[] = []
  let part = '',
    size = 0
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length
    if (size + n > 73) {
      out.push(part)
      part = ''
      size = 0
    }
    part += ch
    size += n
  }
  return [...out, part].join('\r\n ')
}
/** A calendar file for one game. Times have no zone, as everyone in a party is taken to be in the same place. */
export function icsFor(g: Game, campaign: string, now = new Date()): string {
  const day = g.date.replaceAll('-', ''),
    stamp = now.toISOString().replace(/[-:]|\.\d+/g, '')
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Table Night//EN',
    'BEGIN:VEVENT',
    `UID:${g.id}@table-night`,
    `DTSTAMP:${stamp}`,
    // No end time is recorded, so a timed game holds four hours.
    ...(g.time
      ? [`DTSTART:${day}T${g.time.replace(':', '')}00`, 'DURATION:PT4H']
      : [`DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${addDays(g.date, 1).replaceAll('-', '')}`]),
    `SUMMARY:${esc(campaign)}`,
    ...(g.place ? [`LOCATION:${esc(g.place)}`] : []),
    ...(g.note ? [`DESCRIPTION:${esc(g.note)}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n')
}
export function saveIcs(g: Game, campaign: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([icsFor(g, campaign)], { type: 'text/calendar' }))
  a.download = `game-${g.date}.ics`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
