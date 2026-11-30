/** Chat formatting. Messages stay plain text; whoever reads them turns them into parts, never into HTML. */
export type Bit =
  | { t: 'text'; text: string }
  | { t: 'code'; text: string }
  | { t: 'b' | 'i' | 's'; bits: Bit[] }
  | { t: 'link'; href: string; text: string }
export type Part = { t: 'p' | 'quote'; bits: Bit[] } | { t: 'pre'; text: string }

const MARKS = [
  ['**', 'b'],
  ['~~', 's'],
  ['*', 'i'],
  ['_', 'i'],
] as const
/** How far formatting goes inside other formatting. */
const DEEPEST = 4
const word = (c: string | undefined) => !!c && /[\p{L}\p{N}_]/u.test(c)
const space = (c: string | undefined) => !c || /\s/.test(c)

/** The web address at the start of this, without the punctuation a sentence puts after it. */
function address(s: string): string {
  let a = /^https?:\/\/[^\s<>"`]+/.exec(s)?.[0] ?? ''
  for (;;) {
    const last = a.at(-1)
    if (!last) return ''
    const wrapped = last === ')' && a.split('(').length >= a.split(')').length
    if (wrapped || !/[.,!?;:'")\]}*_~]/.test(last)) break
    a = a.slice(0, -1)
  }
  return a.length <= 1000 && URL.canParse(a) ? a : ''
}
/** Where this mark ends, or -1 if it isn't one. */
function closing(s: string, from: number, mark: string): number {
  const start = from + mark.length
  if (space(s[start]) || (mark === '_' && word(s[from - 1]))) return -1
  // Two stars together never open an italic.
  if (mark === '*' && (s[start] === '*' || s[from - 1] === '*')) return -1
  for (let i = start; i < s.length; i++) {
    if (s[i] === '\\') {
      i++
      continue
    }
    // Part of a bold mark, so not the end of this.
    if (mark === '*' && s[i] === '*' && s[i + 1] === '*' && s[i + 2] !== '*') {
      i++
      continue
    }
    if (!s.startsWith(mark, i) || i === start || space(s[i - 1])) continue
    if (mark === '_' && word(s[i + 1])) continue
    // In ***both***, the last mark closes the outer one.
    return mark === '**' && s[i + 2] === '*' ? i + 1 : i
  }
  return -1
}
function bitsOf(s: string, depth = 0): Bit[] {
  const out: Bit[] = []
  let text = ''
  const add = (b: Bit) => {
    if (text) out.push({ t: 'text', text })
    text = ''
    out.push(b)
  }
  scan: for (let i = 0; i < s.length;) {
    const c = s[i]!
    if (c === '\\' && /[\\*_~`>]/.test(s[i + 1] ?? '')) {
      text += s[i + 1]
      i += 2
      continue
    }
    if (c === '`') {
      const end = s.indexOf('`', i + 1)
      if (end > i + 1) {
        add({ t: 'code', text: s.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }
    if (c === 'h' && !word(s[i - 1])) {
      const a = address(s.slice(i, i + 1100))
      if (a) {
        add({ t: 'link', href: a, text: a })
        i += a.length
        continue
      }
    }
    if (depth < DEEPEST)
      for (const [mark, t] of MARKS) {
        if (!s.startsWith(mark, i)) continue
        const end = closing(s, i, mark)
        if (end < 0) continue
        add({ t, bits: bitsOf(s.slice(i + mark.length, end), depth + 1) })
        i = end + mark.length
        continue scan
      }
    text += c
    i++
  }
  if (text) out.push({ t: 'text', text })
  return out
}
export function parseTalk(s: string): Part[] {
  const out: Part[] = []
  for (const [i, chunk] of s.split('```').entries()) {
    // Every other one is between two fences. A last one left open is just text.
    if (i % 2 && s.split('```').length > i + 1) {
      if (chunk.trim()) out.push({ t: 'pre', text: chunk.replace(/^\n|\n$/g, '') })
      continue
    }
    const body = i % 2 ? '```' + chunk : chunk
    let lines: string[] = [],
      quote = false
    const flush = () => {
      const text = lines.join('\n').replace(/^\n+|\n+$/g, '')
      if (text) out.push({ t: quote ? 'quote' : 'p', bits: bitsOf(text) })
      lines = []
    }
    for (const l of body.split('\n')) {
      const q = /^> ?/.exec(l)
      if (!!q !== quote) flush()
      quote = !!q
      lines.push(q ? l.slice(q[0].length) : l)
    }
    flush()
  }
  return out
}

export interface Video {
  id: string
  /** Seconds in. */
  start: number
}
/** The YouTube video an address leads to. */
export function videoOf(href: string): Video | null {
  if (!URL.canParse(href)) return null
  const u = new URL(href),
    host = u.hostname.replace(/^(www|m|music)\./, '')
  const id =
    host === 'youtu.be'
      ? u.pathname.slice(1)
      : host === 'youtube.com' || host === 'youtube-nocookie.com'
        ? u.pathname === '/watch'
          ? u.searchParams.get('v')
          : /^\/(?:shorts|live|embed)\/([^/]+)/.exec(u.pathname)?.[1]
        : null
  if (!id || !/^[\w-]{11}$/.test(id)) return null
  const at = /^(?:(\d{1,3})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s?)?$/.exec(
    u.searchParams.get('t') ?? u.searchParams.get('start') ?? '',
  )
  return { id, start: at ? Number(at[1] ?? 0) * 3600 + Number(at[2] ?? 0) * 60 + Number(at[3] ?? 0) : 0 }
}
const hrefs = (bits: Bit[]): string[] =>
  bits.flatMap((b) => (b.t === 'link' ? [b.href] : 'bits' in b ? hrefs(b.bits) : []))
/** Videos linked in a message, two at most. */
export function videosIn(parts: Part[]): Video[] {
  const all = parts.flatMap((p) => ('bits' in p ? hrefs(p.bits) : [])).flatMap((h) => videoOf(h) ?? [])
  return all.filter((v, i) => all.findIndex((x) => x.id === v.id) === i).slice(0, 2)
}
const PICTOGRAM = '\\p{Extended_Pictographic}[\\u{1F3FB}-\\u{1F3FF}\\uFE0F]*'
const FEW = new RegExp(`^(?:${PICTOGRAM}(?:\\u200D${PICTOGRAM})*\\s?){1,5}$`, 'u')
/** Nothing but a few emojis, which are shown large. */
export const onlyEmojis = (s: string) => s.length < 80 && FEW.test(s)
