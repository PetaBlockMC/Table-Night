import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../src/lib/api', async (original) => ({ ...(await original<object>()), api: async () => ({ ok: true }) }))
import { startPass } from '../../src/lib/pass'
import RichDoc from '../../src/components/RichDoc.vue'
import {
  checkDoc,
  fromText,
  isEmpty,
  keepPageLinks,
  PAGE_BYTES,
  pictureIds,
  toText,
  UPDATE_BYTES,
  type Doc,
} from '../../shared/richtext'

const realFetch = globalThis.fetch
const PIC = 'p'.repeat(32),
  PAGE = '0b7f6c9e-1234-4abc-8def-0123456789ab'
const t = (text: string, ...marks: object[]) => ({ type: 'text', text, ...(marks.length && { marks }) })
const link = (href: string) => ({ type: 'link', attrs: { href } })
const p = (...content: object[]) => ({ type: 'paragraph', ...(content.length && { content }) })
const li = (...content: object[]) => ({ type: 'listItem', content })
const picture = (o: object = {}) => ({
  type: 'picture',
  attrs: { id: PIC, alt: 'Map', width: 800, height: 600, caption: 'The valley', ...o },
})
const doc = (...content: object[]) => ({ type: 'doc', content }) as unknown as Doc
const all = doc(
  { type: 'heading', attrs: { level: 2 }, content: [t('Barovia')] },
  { type: 'heading', attrs: { level: 3 }, content: [t('Roads')] },
  p(
    t('Plain '),
    t('bold', { type: 'bold' }),
    t('it', { type: 'italic' }),
    { type: 'hardBreak' },
    t('site', link('https://a.test/x?y=1')),
    t('page', link(`wiki:${PAGE}`), { type: 'bold' }),
  ),
  p(),
  { type: 'bulletList', content: [li(p(t('a')), { type: 'bulletList', content: [li(p(t('a1')))] })] },
  { type: 'orderedList', content: [li(p(t('b'))), li(p(t('c')))] },
  { type: 'blockquote', content: [p(t('Beware'))] },
  { type: 'horizontalRule' },
  picture(),
)
const ok = (d: unknown, max = PAGE_BYTES) => expect(checkDoc(d, max)).toEqual({ doc: d })
const bad = (d: unknown, max = PAGE_BYTES) => expect(checkDoc(d, max)).toEqual({ error: expect.any(String) })
const nest = (levels: number): object => {
  let x: object = p()
  for (let i = 1; i < levels; i++) x = { type: 'blockquote', content: [x] }
  return doc(x)
}

describe('checkDoc', () => {
  it('accepts every allowed node and mark', () => ok(all))
  it('accepts exactly the limits', () => {
    ok(doc(...Array.from({ length: 30 }, () => picture())))
    ok(doc(p(t('x'.repeat(20_000)))))
    ok(doc(...Array.from({ length: 2000 }, () => p())), 1e6)
    ok(deepList(8))
  })
  it.each<[string, unknown]>([
    ['not an object', 'hi'],
    ['null', null],
    ['an array', [p()]],
    ['no blocks', doc()],
    ['the wrong root', p()],
    ['an unknown node', doc({ type: 'table', content: [] })],
    ['a node named like a built-in', doc({ type: 'constructor' })],
    ['an unknown mark', doc(p(t('x', { type: 'underline' })))],
    ['an unknown key', doc({ ...p(), onclick: 'x' })],
    ['a key on the root', { ...doc(p()), attrs: {} }],
    ['an unknown attribute', doc({ type: 'orderedList', attrs: { start: 4 }, content: [li(p())] })],
    ['a link with a target', doc(p(t('x', { type: 'link', attrs: { href: 'https://a.test', target: '_top' } })))],
    ['heading level 1', doc({ type: 'heading', attrs: { level: 1 } })],
    ['heading level 4', doc({ type: 'heading', attrs: { level: 4 } })],
    ['a heading without a level', doc({ type: 'heading' })],
    ['empty text', doc(p(t('')))],
    ['missing text', doc(p({ type: 'text' }))],
    ['a break with text', doc(p({ type: 'hardBreak', text: 'x' }))],
    ['marks on a paragraph', doc({ ...p(), marks: [{ type: 'bold' }] })],
    ['a repeated mark', doc(p(t('x', { type: 'bold' }, { type: 'bold' })))],
    ['a nested picture', doc({ type: 'blockquote', content: [picture()] })],
    ['text straight in the document', doc(t('x'))],
    ['a list holding a paragraph', doc({ type: 'bulletList', content: [p()] })],
    ['an empty list', doc({ type: 'bulletList', content: [] })],
    [
      'a list item starting with a list',
      doc({ type: 'bulletList', content: [li({ type: 'bulletList', content: [li(p())] })] }),
    ],
    ['a picture with content', doc({ ...picture(), content: [p()] })],
    ['a short picture id', doc(picture({ id: 'p'.repeat(31) }))],
    ['a picture address', doc(picture({ src: 'https://a.test/x.png' }))],
    ['width 0', doc(picture({ width: 0 }))],
    ['width 1.5', doc(picture({ width: 1.5 }))],
    ['width 1601', doc(picture({ width: 1601 }))],
    ['a long caption', doc(picture({ caption: 'x'.repeat(201) }))],
    ['a long description', doc(picture({ alt: 'x'.repeat(201) }))],
    ['31 pictures', doc(...Array.from({ length: 31 }, () => picture()))],
    ['20,001 characters', doc(p(t('x'.repeat(20_001))))],
  ])('refuses %s', (_label, d) => bad(d))
  it.each([
    'http://a.test',
    'javascript:alert(1)',
    'data:text/html,x',
    '//x.test',
    'https://',
    'https://a b',
    'https://a.test/\n',
    'HTTPS:a.test',
    ' https://a.test',
    'wiki:../x',
    `wiki:${PAGE.toUpperCase()}`,
    'https://a.test/' + 'x'.repeat(2000),
  ])('refuses the link %s', (href) => bad(doc(p(t('x', link(href))))))
  it('refuses too many levels, nodes and bytes', () => {
    bad(deepList(9))
    bad(doc(...Array.from({ length: 2001 }, () => p())), 1e6)
    // 4 bytes each in UTF-8 but 2 in JavaScript.
    bad(doc(p(t('🐉'.repeat(8192)))), UPDATE_BYTES)
    ok(doc(p(t('🐉'.repeat(8000)))), UPDATE_BYTES)
  })
  it('does not overflow on hostile nesting', () => bad(nest(50_000), 1e9))
})
/** A document whose innermost block sits at the given level. */
function deepList(levels: number): Doc {
  let x: object = p()
  for (let i = levels; i > 1; i--) x = { type: 'blockquote', content: [x] }
  return doc(x)
}

describe('text', () => {
  it('reads as plain text', () => {
    expect(
      toText(
        doc(
          { type: 'heading', attrs: { level: 2 }, content: [t('Title')] },
          p(t('One'), { type: 'hardBreak' }, t('Two')),
        ),
      ),
    ).toBe('Title\n\nOne\nTwo')
    expect(
      toText(
        doc(
          {
            type: 'bulletList',
            content: [li(p(t('a')), { type: 'orderedList', content: [li(p(t('b'))), li(p(t('d')))] })],
          },
          { type: 'blockquote', content: [p(t('c'))] },
          { type: 'horizontalRule' },
          p(),
          p(t('end')),
        ),
      ),
    ).toBe('- a\n  1. b\n  2. d\n\n> c\n\n---\n\nend')
  })
  it('names pictures', () => {
    expect(toText(doc(picture()))).toBe('[Picture: Map]')
    expect(toText(doc(picture({ alt: '' })))).toBe('[Picture: The valley]')
    expect(toText(doc(picture({ alt: '', caption: '' })))).toBe('[Picture]')
  })
  it('shows where links go, once', () => {
    expect(toText(doc(p(t('site', link('https://a.test')))))).toBe('site (https://a.test)')
    expect(toText(doc(p(t('https://a.test', link('https://a.test')))))).toBe('https://a.test')
    expect(toText(doc(p(t('a', link('https://a.test')), t('b', { type: 'bold' }, link('https://a.test')))))).toBe(
      'ab (https://a.test)',
    )
    expect(toText(doc(p(t('Strahd', link(`wiki:${PAGE}`)))))).toBe('Strahd')
  })
  it('turns old text into a document', () => {
    expect(fromText('One\nTwo https://a.test.\n\nThree')).toEqual(
      doc(
        p(t('One'), { type: 'hardBreak' }, t('Two '), t('https://a.test', link('https://a.test')), t('.')),
        p(t('Three')),
      ),
    )
    expect(fromText('')).toEqual(doc(p()))
    for (const s of [
      '',
      '\n\n\n',
      'https://[bad',
      'a\n'.repeat(2500),
      'a\n\n'.repeat(1666),
      'https://a.test/' + 'x'.repeat(2100),
    ])
      ok(fromText(s))
  })
  it('knows when there is nothing in it', () => {
    expect(isEmpty(doc(p(), p(t('  '))))).toBe(true)
    expect(isEmpty(doc(p(t('x'))))).toBe(false)
    expect(isEmpty(doc(picture()))).toBe(false)
  })
})
it('lists pictures once each', () => {
  expect(pictureIds(doc(picture(), picture({ id: 'q'.repeat(32) }), picture()))).toEqual([PIC, 'q'.repeat(32)])
})
it('keeps only links to visible pages', () => {
  const copy = structuredClone(all)
  expect(keepPageLinks(all, (id) => id === PAGE)).toEqual(all)
  const out = JSON.stringify(keepPageLinks(all, () => false))
  expect(out).not.toContain(PAGE)
  expect(out).toContain('{"type":"text","text":"page","marks":[{"type":"bold"}]}')
  expect(out).toContain('https://a.test')
  expect(all).toEqual(copy)
})

describe('RichDoc', () => {
  it('renders every node', async () => {
    const w = mount(RichDoc, { props: { doc: all } })
    expect(w.get('h3').text()).toBe('Barovia')
    expect(w.get('h4').text()).toBe('Roads')
    for (const x of ['strong', 'em', 'br', 'ul ul', 'ol', 'blockquote', 'hr']) expect(w.find(x).exists(), x).toBe(true)
    const a = w.get('a')
    expect(a.attributes()).toMatchObject({
      href: 'https://a.test/x?y=1',
      target: '_blank',
      rel: 'noopener noreferrer nofollow',
    })
    const img = w.get('figure img')
    expect(img.attributes()).toMatchObject({
      src: `/i/${PIC}`,
      alt: 'Map',
      width: '800',
      height: '600',
      loading: 'lazy',
    })
    expect(w.get('figcaption').text()).toBe('The valley')
    await w.get('button').trigger('click')
    expect(w.emitted('page')).toEqual([[PAGE]])
    const stop = startPass('key')
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }))
    for (let i = 0; i < 2; i++) {
      await w.get('figure img').trigger('error')
      await flushPromises()
    }
    stop()
    vi.stubGlobal('fetch', realFetch)
    expect(w.find('img').exists()).toBe(false)
    expect(w.text()).toContain('Picture removed')
  })
  it('shows markup as text', () => {
    const w = mount(RichDoc, { props: { doc: doc(p(t('<script>x</script>'))) } })
    expect(w.text()).toBe('<script>x</script>')
    expect(w.find('script').exists()).toBe(false)
  })
})
