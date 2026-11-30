import { splitLinks } from './links'

/** Updates and wiki pages: a small subset of Tiptap's JSON. Everything else is refused, never stripped. */
export interface Mark {
  type: 'bold' | 'italic' | 'link'
  attrs?: { href: string }
}
export interface Inline {
  type: 'text' | 'hardBreak'
  text?: string
  marks?: Mark[]
}
export interface Picture {
  type: 'picture'
  attrs: { id: string; alt: string; width: number; height: number; caption: string }
}
export interface Block {
  type:
    'paragraph' | 'heading' | 'bulletList' | 'orderedList' | 'listItem' | 'blockquote' | 'horizontalRule' | 'picture'
  attrs?: Record<string, unknown>
  content?: (Block | Inline)[]
}
export interface Doc {
  type: 'doc'
  content: Block[]
}
export const MAX_TEXT = 20_000,
  UPDATE_BYTES = 32 * 1024,
  PAGE_BYTES = 64 * 1024,
  MAX_LEVELS = 8,
  MAX_PICTURES = 30,
  MAX_SIDE = 1600,
  MAX_CAPTION = 200
const MAX_NODES = 2000

export const WIKI_LINK = /^wiki:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/
export const PICTURE_ID = /^[\w-]{32}$/
export function goodLink(href: unknown): href is string {
  if (typeof href !== 'string' || href.length > 2000) return false
  if (WIKI_LINK.test(href)) return true
  return href.startsWith('https://') && !/[\s\u0000-\u001f\u007f]/.test(href) && URL.canParse(href)
}

type Node = Record<string, unknown>
const isNode = (v: unknown): v is Node => !!v && typeof v === 'object' && !Array.isArray(v)
const only = (v: Node, ...keys: string[]) => Object.keys(v).every((k) => keys.includes(k))
const INLINE = ['text', 'hardBreak'],
  LISTS = ['bulletList', 'orderedList'],
  TOP = ['paragraph', 'heading', ...LISTS, 'blockquote', 'horizontalRule', 'picture'],
  INNER = ['paragraph', ...LISTS]
/** What each node may hold. Nothing listed means it holds nothing. */
const HOLDS: Record<string, string[]> = {
  doc: TOP,
  paragraph: INLINE,
  heading: INLINE,
  bulletList: ['listItem'],
  orderedList: ['listItem'],
  listItem: INNER,
  blockquote: ['paragraph', ...LISTS, 'blockquote'],
}
const FILLED = ['doc', ...LISTS, 'listItem', 'blockquote']
const text200 = (v: unknown) => typeof v === 'string' && v.length <= MAX_CAPTION
const side = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_SIDE

function goodMarks(v: unknown): boolean {
  if (v === undefined) return true
  if (!Array.isArray(v) || new Set(v.map((m) => (isNode(m) ? m.type : m))).size !== v.length) return false
  return v.every(
    (m) =>
      isNode(m) &&
      (m.type === 'link'
        ? only(m, 'type', 'attrs') && isNode(m.attrs) && only(m.attrs, 'href') && goodLink(m.attrs.href)
        : (m.type === 'bold' || m.type === 'italic') && only(m, 'type')),
  )
}
function goodAttrs(n: Node): boolean {
  const a = n.attrs
  if (n.type === 'heading') return isNode(a) && only(a, 'level') && (a.level === 2 || a.level === 3)
  if (n.type === 'picture')
    return (
      isNode(a) &&
      only(a, 'id', 'alt', 'width', 'height', 'caption') &&
      typeof a.id === 'string' &&
      PICTURE_ID.test(a.id) &&
      text200(a.alt) &&
      text200(a.caption) &&
      side(a.width) &&
      side(a.height)
    )
  return a === undefined
}

/** The one check, run before every save. The message is for people. */
export const checkDoc = (v: unknown, maxBytes: number) =>
  check(v, maxBytes, MAX_NODES, MAX_LEVELS, MAX_PICTURES, MAX_TEXT)
/** Well formed, but perhaps too long to save: unsaved writing the editor can still open. */
export const isDoc = (v: unknown): v is Doc => 'doc' in check(v, Infinity, Infinity, 100, Infinity, Infinity)
function check(
  v: unknown,
  maxBytes: number,
  maxNodes: number,
  maxLevels: number,
  maxPictures: number,
  maxText: number,
): { doc: Doc } | { error: string } {
  let nodes = 0,
    pictures = 0,
    problem = ''
  const visit = (n: unknown, holder: string, level: number): boolean => {
    if (!isNode(n) || typeof n.type !== 'string' || !HOLDS[holder]!.includes(n.type)) return false
    if (++nodes > maxNodes) {
      problem = 'This is too long. Split it up.'
      return false
    }
    if (n.type === 'text')
      return only(n, 'type', 'text', 'marks') && typeof n.text === 'string' && n.text !== '' && goodMarks(n.marks)
    if (n.type === 'hardBreak') return only(n, 'type', 'marks') && goodMarks(n.marks)
    if (level > maxLevels) {
      problem = 'Lists and quotes are nested too deeply.'
      return false
    }
    if (n.type === 'picture' && ++pictures > maxPictures) {
      problem = `Use at most ${maxPictures} pictures.`
      return false
    }
    return only(n, 'type', 'attrs', 'content') && goodAttrs(n) && holds(n, n.type, level + 1)
  }
  const holds = (n: Node, type: string, level: number): boolean => {
    const { content } = n
    if (content === undefined) return !FILLED.includes(type)
    if (!Array.isArray(content) || !Object.hasOwn(HOLDS, type)) return false
    if (!content.length && FILLED.includes(type)) return false
    if (type === 'listItem' && (!isNode(content[0]) || content[0].type !== 'paragraph')) return false
    return content.every((x) => visit(x, type, level))
  }
  if (!isNode(v) || v.type !== 'doc' || !only(v, 'type', 'content') || !holds(v, 'doc', 1))
    return { error: problem || 'Part of this could not be read. Nothing was saved.' }
  const doc = v as unknown as Doc
  if (toText(doc).length > maxText) return { error: `Use at most ${maxText.toLocaleString('en')} characters.` }
  if (new TextEncoder().encode(JSON.stringify(doc)).length > maxBytes)
    return { error: 'This is too long, counting its formatting. Split it up.' }
  return { doc }
}

const hrefOf = (n: Inline) => n.marks?.find((m) => m.type === 'link')?.attrs?.href
function inlineText(content: Inline[]): string {
  let out = ''
  for (let i = 0; i < content.length;) {
    const href = hrefOf(content[i]!)
    let words = ''
    // A link in several styles is several nodes, but one link.
    do {
      const n = content[i++]!
      words += n.type === 'hardBreak' ? '\n' : n.text!
    } while (i < content.length && href && hrefOf(content[i]!) === href)
    out += href?.startsWith('https:') && words !== href ? `${words} (${href})` : words
  }
  return out
}
const lines = (s: string, first: string, rest: string) =>
  s
    .split('\n')
    .map((l, i) => ((i ? rest : first) + l).trimEnd())
    .join('\n')
function blockText(b: Block): string {
  const inner = () => (b.content as Block[]).map(blockText).filter(Boolean)
  switch (b.type) {
    case 'paragraph':
    case 'heading':
      return inlineText((b.content ?? []) as Inline[]).trim()
    case 'bulletList':
      return inner()
        .map((s) => lines(s, '- ', '  '))
        .join('\n')
    case 'orderedList':
      return inner()
        .map((s, i) => lines(s, `${i + 1}. `, '   '))
        .join('\n')
    case 'listItem':
      return inner().join('\n')
    case 'blockquote':
      return lines(inner().join('\n\n'), '> ', '> ')
    case 'horizontalRule':
      return '---'
    case 'picture': {
      const { alt, caption } = b.attrs as Picture['attrs']
      return alt || caption ? `[Picture: ${alt || caption}]` : '[Picture]'
    }
  }
}
export const toText = (doc: Doc): string => doc.content.map(blockText).filter(Boolean).join('\n\n')

const inline = (s: string): Inline[] =>
  splitLinks(s).flatMap((x, i): Inline[] =>
    !x
      ? []
      : [{ type: 'text', text: x, ...(i % 2 && goodLink(x) && { marks: [{ type: 'link', attrs: { href: x } }] }) }],
  )
const paragraph = (content: Inline[]): Block => ({ type: 'paragraph', ...(content.length && { content }) })
export function fromText(text: string): Doc {
  const parts = text
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n\s*\n/)
  const doc: Doc = {
    type: 'doc',
    content: parts.map((s) =>
      paragraph(
        s.split('\n').flatMap((l, i): Inline[] => [...(i ? [{ type: 'hardBreak' as const }] : []), ...inline(l)]),
      ),
    ),
  }
  // Thousands of tiny lines: keep the words.
  return 'error' in checkDoc(doc, PAGE_BYTES)
    ? { type: 'doc', content: [paragraph(inline(text.trim().replace(/\s+/g, ' ')))] }
    : doc
}

export const pictureIds = (doc: Doc): string[] => [
  ...new Set(doc.content.flatMap((b) => (b.type === 'picture' ? [(b.attrs as Picture['attrs']).id] : []))),
]
/** A copy in which links to pages the reader can't see are only words. */
export function keepPageLinks(doc: Doc, visible: (pageId: string) => boolean): Doc {
  const keep = (m: Mark) => {
    const id = m.attrs?.href.match(WIKI_LINK)?.[1]
    return id === undefined || visible(id)
  }
  const walk = <T extends Block | Inline>(n: T): T => {
    const { marks, ...rest } = n as Inline
    const left = marks?.filter(keep),
      content = (n as Block).content
    return {
      ...rest,
      ...(left?.length && { marks: left }),
      ...(content && { content: content.map((x) => walk(x)) }),
    } as T
  }
  return { type: 'doc', content: doc.content.map((b) => walk(b)) }
}
export const isEmpty = (doc: Doc): boolean => !toText(doc).trim()
