import { Extension, Mark, type AnyExtension, type Node as TiptapNode } from '@tiptap/core'
import { Fragment, Slice, type Node } from '@tiptap/pm/model'
import { Plugin } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { goodLink, MAX_LEVELS } from '../../shared/richtext'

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
export const extensions = (): AnyExtension[] => [
  Kit.configure({
    heading: { levels: [2, 3] },
    link: false,
    strike: false,
    code: false,
    codeBlock: false,
    underline: false,
  }),
  Link,
  Levels,
  PasteLink,
]
