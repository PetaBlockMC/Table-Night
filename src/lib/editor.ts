import { Extension, Mark, Node as TiptapNode, type AnyExtension, type Editor } from '@tiptap/core'
import { Fragment, Slice, type Node } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import PictureNode from '../components/PictureNode.vue'
import type { Uploaded } from './upload'
import { goodLink, MAX_CAPTION, MAX_LEVELS, MAX_SIDE, PICTURE_ID } from '../../shared/richtext'

/** Only the address is kept. Addresses the server would refuse are never links here. */
const Link = Mark.create({
  name: 'link',
  inclusive: false,
  addAttributes: () => ({ href: { default: '' } }),
  parseHTML: () => [
    {
      tag: 'a[href]',
      getAttrs: (el) => {
        const href = el.getAttribute('href')
        return goodLink(href) ? { href } : false
      },
    },
  ],
  renderHTML: ({ HTMLAttributes }) => [
    'a',
    { ...HTMLAttributes, class: 'link', rel: 'noopener noreferrer nofollow' },
    0,
  ],
})

/** The level of the deepest block, counting the document's own blocks as 1. */
const levels = (n: Node): number => {
  let deepest = 0
  n.forEach((x) => {
    if (x.isBlock) deepest = Math.max(deepest, levels(x))
  })
  return deepest + (n.type.name === 'doc' ? 0 : 1)
}
/** Typing can't nest past the limit; pasting past it flattens what was pasted to paragraphs. */
const Levels = Extension.create({
  name: 'levels',
  addProseMirrorPlugins: () => [
    new Plugin({
      filterTransaction: (tr, state) =>
        !tr.docChanged ||
        levels(tr.doc) <= MAX_LEVELS ||
        levels(tr.doc) <= levels(state.doc) ||
        ['paste', 'drop'].includes(tr.getMeta('uiEvent')) ||
        tr.getMeta('preventUpdate') !== undefined, // content being loaded
      appendTransaction: (_trs, _old, state) => {
        if (levels(state.doc) <= MAX_LEVELS) return null
        const { tr } = state,
          { paragraph } = state.schema.nodes
        const deep: { from: number; to: number; flat: Node[] }[] = []
        state.doc.forEach((top, from) => {
          if (levels(top) <= MAX_LEVELS) return
          const flat: Node[] = []
          top.descendants((n) => {
            if (n.isTextblock) flat.push(paragraph!.create(null, n.content))
            return !n.isTextblock
          })
          deep.push({ from, to: from + top.nodeSize, flat })
        })
        for (const { from, to, flat } of deep.reverse()) tr.replace(from, to, new Slice(Fragment.from(flat), 0, 0))
        return tr
      },
    }),
  ],
})
/** Pasting an address links it, or links the selected words to it. */
const PasteLink = Extension.create({
  name: 'pasteLink',
  addProseMirrorPlugins() {
    const { editor } = this
    return [
      new Plugin({
        props: {
          handlePaste: (_view, event) => {
            const href = event.clipboardData?.getData('text/plain').trim()
            if (!href?.startsWith('https://') || !goodLink(href)) return false
            const mark = { type: 'link', attrs: { href } }
            return editor.state.selection.empty
              ? editor.commands.insertContent({ type: 'text', text: href, marks: [mark] })
              : editor.commands.setMark('link', { href })
          },
        },
      }),
    ]
  },
})

const short = (v: string | null) => (v ?? '').slice(0, MAX_CAPTION)
const PictureBlock = TiptapNode.create({
  name: 'picture',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({
    id: { default: '' },
    alt: { default: '' },
    width: { default: 1 },
    height: { default: 1 },
    caption: { default: '' },
  }),
  // Only what this editor copied itself. Other sites' pictures are dropped.
  parseHTML: () => [
    {
      tag: 'figure[data-picture]',
      getAttrs: (el) => {
        const id = el.dataset.picture ?? '',
          width = Number(el.dataset.width),
          height = Number(el.dataset.height)
        const side = (n: number) => Number.isInteger(n) && n >= 1 && n <= MAX_SIDE
        return PICTURE_ID.test(id) && side(width) && side(height)
          ? { id, width, height, alt: short(el.dataset.alt ?? ''), caption: short(el.dataset.caption ?? '') }
          : false
      },
    },
  ],
  renderHTML: ({ node: { attrs } }) => [
    'figure',
    {
      'data-picture': attrs.id,
      'data-width': attrs.width,
      'data-height': attrs.height,
      'data-alt': attrs.alt,
      'data-caption': attrs.caption,
    },
  ],
  addNodeView: () => VueNodeViewRenderer(PictureNode),
})

/** Marks where a picture will go while it is uploaded. It moves with the writing, and is never part of it. */
const marks = new PluginKey<DecorationSet>('uploads')
type MarkChange = { add: number; pos: number } | { remove: number }
const Uploads = Extension.create<{ onFiles: (files: File[], pos: number) => void }>({
  name: 'uploads',
  addOptions: () => ({ onFiles: () => {} }),
  addProseMirrorPlugins() {
    const { onFiles } = this.options
    return [
      new Plugin<DecorationSet>({
        key: marks,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, old) => {
            const set = old.map(tr.mapping, tr.doc),
              change = tr.getMeta(marks) as MarkChange | undefined
            if (!change) return set
            if ('remove' in change) return set.remove(set.find(undefined, undefined, (s) => s.id === change.remove))
            const dom = () => {
              const el = document.createElement('div')
              el.className = 'upload-mark'
              el.textContent = 'A picture is on its way…'
              return el
            }
            return set.add(tr.doc, [Decoration.widget(change.pos, dom, { key: String(change.add), id: change.add })])
          },
        },
        props: {
          decorations: (state) => marks.getState(state),
          handlePaste: (view, event) => {
            const files = [...(event.clipboardData?.files ?? [])],
              html = event.clipboardData?.getData('text/html') ?? ''
            // Word and others add a picture of the text. The text is what was wanted.
            if (!files.length || new DOMParser().parseFromString(html, 'text/html').body.textContent.trim())
              return false
            onFiles(files, view.state.selection.from)
            return true
          },
          handleDrop: (view, event, _slice, moved) => {
            const files = [...(event.dataTransfer?.files ?? [])]
            if (moved || !files.length) return false
            event.preventDefault()
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
            onFiles(files, at?.pos ?? view.state.selection.from)
            return true
          },
        },
      }),
    ]
  },
})
export const markUpload = (e: Editor, key: number, pos: number) =>
  e.view.dispatch(e.state.tr.setMeta(marks, { add: key, pos } satisfies MarkChange))
export const unmarkUpload = (e: Editor, key: number) =>
  e.view.dispatch(e.state.tr.setMeta(marks, { remove: key } satisfies MarkChange))
/** Pictures sit between top-level blocks, so one asked for inside a list goes after the list. */
export function placePicture(e: Editor, key: number, p: Uploaded) {
  const { state } = e,
    mark = marks.getState(state)!.find(undefined, undefined, (s) => s.id === key)[0],
    $pos = state.doc.resolve(Math.min(mark?.from ?? state.doc.content.size, state.doc.content.size)),
    blank = $pos.depth === 1 && $pos.parent.type.name === 'paragraph' && !$pos.parent.content.size,
    at = $pos.depth ? (blank ? $pos.before(1) : $pos.after(1)) : $pos.pos
  const node = state.schema.nodes.picture!.create({ ...p, alt: '', caption: '' })
  e.view.dispatch(state.tr.insert(at, node).setMeta(marks, { remove: key } satisfies MarkChange))
}

/** The kit's own nodes, holding only what ours may hold. */
const Kit = StarterKit.extend({
  addExtensions() {
    return this.parent!().map((x) => {
      if (x.name === 'blockquote')
        return (x as TiptapNode).extend({ content: '(paragraph | bulletList | orderedList | blockquote)+' })
      if (x.name === 'listItem')
        return (x as TiptapNode).extend({ content: 'paragraph (paragraph | bulletList | orderedList)*' })
      if (x.name === 'orderedList') return (x as TiptapNode).extend({ addAttributes: () => ({}) })
      return x
    })
  },
})
/** Exactly what shared/richtext.ts allows, so whatever is written or pasted can be saved. */
export const extensions = (onFiles: (files: File[], pos: number) => void = () => {}): AnyExtension[] => [
  Kit.configure({
    heading: { levels: [2, 3] },
    link: false,
    strike: false,
    code: false,
    codeBlock: false,
    underline: false,
  }),
  Link,
  PictureBlock,
  Uploads.configure({ onFiles }),
  Levels,
  PasteLink,
]
