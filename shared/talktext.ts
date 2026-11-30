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

/** What a message is made of before marks are looked for: letters, and things marks can't reach into. */
type Atom = { c: string; plain?: boolean } | { bit: Bit }
const char = (a: Atom | undefined) => (a && 'c' in a && !a.plain ? a.c : undefined)
/** Something that isn't a space, as a mark needs beside it. */
const solid = (a: Atom | undefined) => !!a && ('bit' in a || !space(a.c))
const wordy = (a: Atom | undefined) => !!a && 'c' in a && word(a.c)

/** Leaves out the punctuation a sentence puts after an address. */
function address(raw: string, before: string): string {
  const count = (c: string) => raw.split(c).length - 1
  const spare = { ')': count(')') - count('('), ']': count(']') - count('['), '}': count('}') - count('{') }
  let end = raw.length
  for (; end; end--) {
    const c = raw[end - 1]!
    if (c in spare) {
      if (spare[c as ')']-- <= 0) break
    } else if ('*_~'.includes(c)) {
      // Part of the address, unless a mark was opened before it.
      if (!(c === '_' ? /(?:^|[^\p{L}\p{N}_])_(?:\S|$)/u : c === '*' ? /\*/ : /~~/).test(before)) break
    } else if (!/[.,!?;:'"]/.test(c)) break
  }
  const a = raw.slice(0, end)
  return a.length <= 1000 && URL.canParse(a) ? a : ''
}
function atomsOf(s: string): Atom[] {
  const out: Atom[] = []
  for (let i = 0; i < s.length;) {
    const c = s[i]!
    if (c === '\\' && /[\\*_~`>]/.test(s[i + 1] ?? '')) {
      out.push({ c: s[i + 1]!, plain: true })
      i += 2
      continue
    }
    if (c === '`') {
      const end = s.indexOf('`', i + 1)
      if (end > i + 1) {
        out.push({ bit: { t: 'code', text: s.slice(i + 1, end) } })
        i = end + 1
        continue
      }
    }
    if (c === 'h' && !/[\p{L}\p{N}]/u.test(s[i - 1] ?? '')) {
      const raw = /^https?:\/\/[^\s<>"`]+/.exec(s.slice(i))?.[0] ?? ''
      const a = raw && address(raw, s.slice(0, i))
      if (a) {
        out.push({ bit: { t: 'link', href: a, text: a } })
        i += a.length
        continue
      }
      // Looked at once only.
      for (const x of raw) out.push({ c: x })
      i += raw.length
      if (raw) continue
    }
    out.push({ c })
    i++
  }
  return out
}
const at = (a: Atom[], i: number, mark: string) => [...mark].every((c, n) => char(a[i + n]) === c)
/** Where this mark ends, or -1 if it isn't one. */
function closing(a: Atom[], from: number, mark: string): number {
  const start = from + mark.length
  if (!solid(a[start]) || (mark === '_' && wordy(a[from - 1]))) return -1
  // Two stars together never open an italic.
  if (mark === '*' && (char(a[start]) === '*' || char(a[from - 1]) === '*')) return -1
  for (let i = start; i < a.length; i++) {
    // Part of a bold mark, so not the end of this.
    if (mark === '*' && at(a, i, '**') && char(a[i + 2]) !== '*') {
      i++
      continue
    }
    if (!at(a, i, mark) || i === start || !solid(a[i - 1])) continue
    if (mark === '_' && wordy(a[i + 1])) continue
    // In ***both***, the last mark closes the outer one.
    return mark === '**' && char(a[i + 2]) === '*' ? i + 1 : i
  }
  return -1
}
function bitsOf(a: Atom[], depth = 0): Bit[] {
  const out: Bit[] = []
  let text = ''
  const add = (b: Bit) => {
    if (text) out.push({ t: 'text', text })
    text = ''
    out.push(b)
  }
  scan: for (let i = 0; i < a.length;) {
    const x = a[i]!
    if ('bit' in x) {
      add(x.bit)
      i++
      continue
    }
    if (depth < DEEPEST && char(x) && '*_~'.includes(x.c))
      for (const [mark, t] of MARKS) {
        if (!at(a, i, mark)) continue
        const end = closing(a, i, mark)
        if (end < 0) continue
        add({ t, bits: bitsOf(a.slice(i + mark.length, end), depth + 1) })
        i = end + mark.length
        continue scan
      }
    text += x.c
    i++
  }
  if (text) out.push({ t: 'text', text })
  return out
}
export function parseTalk(s: string): Part[] {
  const out: Part[] = [],
    chunks = s.split('```')
  for (const [i, chunk] of chunks.entries()) {
    // Every other one is between two fences. A last one left open is just text.
    if (i % 2 && chunks.length > i + 1) {
      if (chunk.trim()) out.push({ t: 'pre', text: chunk.replace(/^\n|\n$/g, '') })
      continue
    }
    const body = i % 2 ? '```' + chunk : chunk
    let lines: string[] = [],
      quote = false
    const flush = () => {
      const text = lines.join('\n').replace(/^\n+|\n+$/g, '')
      if (text) out.push({ t: quote ? 'quote' : 'p', bits: bitsOf(atomsOf(text)) })
      lines = []
    }
    for (const l of body.split('\n')) {
      // With its space, so faces like >:( are left alone.
      const q = /^>(?: |$)/.exec(l)
      if (!!q !== quote) flush()
      quote = !!q
      lines.push(q ? l.slice(q[0].length) : l)
    }
    flush()
  }
  // Marks around nothing are shown as they were typed.
  return out.length || !s ? out : [{ t: 'p', bits: [{ t: 'text', text: s }] }]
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
