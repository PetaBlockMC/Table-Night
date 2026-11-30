import { enableAutoUnmount, flushPromises, mount, shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fromText } from '../../shared/richtext'
import type { WikiEntry, WikiPage } from '../../shared/types'

const realFetch = globalThis.fetch
const request = vi.hoisted(() => vi.fn())
vi.mock('../../src/lib/api', async (original) => ({ ...(await original<object>()), api: request }))
const upload = vi.hoisted(() => vi.fn())
vi.mock('../../src/lib/upload', async (original) => ({ ...(await original<object>()), uploadPicture: upload }))
import { ApiError } from '../../src/lib/api'
import { startPass } from '../../src/lib/pass'
import { asking } from '../../src/lib/ask'
import WikiTab from '../../src/components/WikiTab.vue'
import UpdatesPanel from '../../src/components/UpdatesPanel.vue'
import HomePanel from '../../src/components/HomePanel.vue'
import CampaignPage from '../../src/pages/CampaignPage.vue'
import { mkState } from './fixtures'

const entry = (id: string, o: Partial<WikiEntry> = {}): WikiEntry => ({
  id,
  title: `Title ${id}`,
  hidden: false,
  updatedAt: '2027-03-01 12:00:00',
  ...o,
})
let sections: { id: string; name: string; pages: WikiEntry[] }[]
let pages: Record<string, WikiPage>
let found: (q: string) => Promise<string[]>
const mkPage = (id: string, o: Partial<WikiPage> = {}): WikiPage => ({
  ...entry(id),
  section: 's1',
  doc: fromText(`Text of ${id}`),
  version: 3,
  cover: null,
  ...o,
})
let wide = true
beforeEach(() => {
  localStorage.clear()
  wide = true
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q === '(min-width: 64rem)' ? wide : false,
    addEventListener() {},
    removeEventListener() {},
  }))
  sections = [
    { id: 's1', name: 'Places', pages: [entry('a'), entry('b')] },
    { id: 's2', name: 'People', pages: [entry('c')] },
  ]
  pages = { a: mkPage('a'), b: mkPage('b'), c: mkPage('c', { section: 's2' }) }
  found = async () => []
  request.mockReset()
  request.mockImplementation(async (method: string, path: string) => {
    if (path === '/wiki') return structuredClone({ sections })
    if (path.startsWith('/wiki/search')) return { ids: await found(decodeURIComponent(path.split('q=')[1]!)) }
    if (method === 'GET' && path.startsWith('/wiki/pages/')) {
      const p = pages[path.slice(12)]
      if (!p) throw new ApiError("This page isn't available.", 404)
      return structuredClone(p)
    }
    return {}
  })
})
enableAutoUnmount(afterEach)
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})
/** Stands in for Tiptap. */
const Editor = {
  name: 'RichEditor',
  props: ['modelValue'],
  emits: ['update:modelValue', 'update:busy'],
  template: '<div class="stub" />',
}
const open = async (o: { isDm?: boolean; pageId?: string | null } = {}) => {
  const w = mount(WikiTab, {
    props: {
      token: 't',
      isDm: false,
      pageId: null,
      ...o,
      onOpen: (id: string | null) => void w.setProps({ pageId: id }),
    } as any,
    global: { stubs: { RichEditor: Editor } },
    attachTo: document.body,
  })
  await flushPromises()
  return w
}
type W = Awaited<ReturnType<typeof open>>
const button = (w: W, text: string) => w.findAll('button').find((b) => b.text() === text)!
const shown = (w: W) => w.find('article h2').exists() && w.get('article h2').text()

describe('reading', () => {
  it('looks again when the game changes elsewhere', async () => {
    const w = await open({ isDm: true })
    sections[0]!.pages.push(entry('z'))
    await w.setProps({ changed: 1 } as any)
    await flushPromises()
    expect(w.find('[data-page=z]').exists()).toBe(true)
  })
  it('lists sections and pages in order, and opens the first on a wide screen', async () => {
    const w = await open()
    expect(w.findAll('[aria-label="Wiki pages"] h3').map((h) => h.text())).toEqual(['Places', 'People'])
    expect(w.findAll('nav [data-page]').map((b) => b.text())).toEqual(['Title a', 'Title b', 'Title c'])
    expect(shown(w)).toBe('Title a')
    expect(w.text()).toContain('Text of a')
    expect(w.text()).toMatch(/Updated .*2027/)
    expect(w.get('[data-page=a]').attributes('aria-current')).toBe('page')
    expect(document.activeElement).toBe(document.body)
  })
  it('shows the list first on a phone, and comes back to it', async () => {
    wide = false
    const w = await open()
    expect(shown(w)).toBe(false)
    await w.get('[data-page=b]').trigger('click')
    await flushPromises()
    expect(shown(w)).toBe('Title b')
    expect(w.find('[aria-label="Wiki pages"]').exists()).toBe(false)
    expect(document.activeElement).toBe(w.get('article h2').element)
    await button(w, 'Back to the list').trigger('click')
    await flushPromises()
    expect(shown(w)).toBe(false)
    expect(document.activeElement).toBe(w.get('[data-page=b]').element)
  })
  it('goes to the previous and next page within the section', async () => {
    const w = await open()
    expect(button(w, 'Previous: Title a')).toBeUndefined()
    await button(w, 'Next: Title b').trigger('click')
    await flushPromises()
    expect(shown(w)).toBe('Title b')
    expect(w.findAll('button').some((b) => b.text().startsWith('Next:'))).toBe(false)
    await button(w, 'Previous: Title a').trigger('click')
    await flushPromises()
    expect(shown(w)).toBe('Title a')
  })
  it('shows the page asked for last, however slow the others are', async () => {
    const w = await open()
    let late: (p: WikiPage) => void
    request.mockImplementationOnce(() => new Promise((r) => (late = r)))
    await w.get('[data-page=b]').trigger('click')
    await w.get('[data-page=c]').trigger('click')
    await flushPromises()
    late!(mkPage('b'))
    await flushPromises()
    expect(shown(w)).toBe('Title c')
  })
  it('follows links between pages', async () => {
    const id = '0b7f6c9e-1234-4abc-8def-0123456789ab'
    pages[id] = mkPage(id, { title: 'Linked' })
    pages.a!.doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Go', marks: [{ type: 'link', attrs: { href: `wiki:${id}` } }] }],
        },
      ],
    }
    const w = await open()
    await button(w, 'Go').trigger('click')
    await flushPromises()
    expect(shown(w)).toBe('Linked')
  })
  it('shows a cover, and says when it has gone', async () => {
    pages.a!.cover = { id: 'p'.repeat(32), alt: 'Castle', width: 800, height: 400 }
    const w = await open()
    expect(w.get('.cover img').attributes()).toMatchObject({ src: `/i/${'p'.repeat(32)}`, alt: 'Castle', width: '800' })
    const stop = startPass('key')
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }))
    for (let i = 0; i < 2; i++) {
      await w.get('.cover img').trigger('error')
      await flushPromises()
    }
    stop()
    vi.stubGlobal('fetch', realFetch)
    expect(w.find('.cover img').exists()).toBe(false)
  })
  it('begins with a drop capital only when there is a letter to draw', async () => {
    expect((await open()).find('.illuminated').exists()).toBe(true)
    pages.a!.doc = fromText('"Quoted"')
    expect((await open()).find('.illuminated').exists()).toBe(false)
    pages.a!.doc = { type: 'doc', content: [{ type: 'horizontalRule' }, ...fromText('x').content] }
    expect((await open()).find('.illuminated').exists()).toBe(false)
  })
  it('says when a page has gone, and looks at the list again', async () => {
    const w = await open({ pageId: 'zz' })
    expect(w.text()).toContain("This page isn't available.")
    expect(request.mock.calls.filter((c) => c[1] === '/wiki')).toHaveLength(2)
  })
  it('offers another try when the list cannot be read', async () => {
    request.mockRejectedValueOnce(new ApiError('Could not reach the server.', 0))
    const w = await open()
    expect(w.text()).toContain('Could not reach the server.')
    await button(w, 'Try again').trigger('click')
    await flushPromises()
    expect(shown(w)).toBe('Title a')
  })
  it('explains an empty wiki to each reader', async () => {
    sections = []
    expect((await open()).text()).toContain("The DM hasn't shared any pages yet.")
    const dm = await open({ isDm: true })
    expect(dm.text()).toContain('Build your world here')
    expect(button(dm, 'Add a page')).toBeDefined()
  })
})

describe('search', () => {
  const type = async (w: W, q: string) => {
    await w.get('input[type=search]').setValue(q)
    await vi.advanceTimersByTimeAsync(299)
    const before = request.mock.calls.filter((c) => c[1].startsWith('/wiki/search')).length
    await vi.advanceTimersByTimeAsync(2)
    await flushPromises()
    return request.mock.calls.filter((c) => c[1].startsWith('/wiki/search')).length - before
  }
  it('waits, then shows only matches', async () => {
    const w = await open()
    vi.useFakeTimers()
    found = async () => ['c', 'a']
    expect(await type(w, 'castle & moat')).toBe(1)
    expect(request).toHaveBeenLastCalledWith('GET', '/wiki/search?q=castle%20%26%20moat', 't')
    expect(w.findAll('nav [data-page]').map((b) => b.text())).toEqual(['Title c', 'Title a'])
    found = async () => []
    await type(w, 'none')
    expect(w.text()).toContain('No pages match.')
    await w.get('input[type=search]').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect((w.get('input[type=search]').element as HTMLInputElement).value).toBe('')
    expect(w.findAll('nav [data-page]')).toHaveLength(3)
  })
  it('ignores an older answer that arrives late', async () => {
    const w = await open()
    vi.useFakeTimers()
    let late: (ids: string[]) => void
    found = () => new Promise((r) => (late = r))
    await type(w, 'first')
    found = async () => ['b']
    await type(w, 'second')
    late!(['a', 'c'])
    await flushPromises()
    expect(w.findAll('nav [data-page]').map((b) => b.text())).toEqual(['Title b'])
  })
})

describe('in the campaign', () => {
  const campaign = async (isDm: boolean) => {
    request.mockImplementation(async (_m: string, path: string) =>
      path === '/state' ? mkState({ me: { id: 'p', name: 'Pip', isDm } }) : { sections: [] },
    )
    const w = shallowMount(CampaignPage, { props: { token: 't' } })
    await flushPromises()
    return w
  }
  it('has its tab between Game nights and Party, for everyone', async () => {
    const tabs = async (dm: boolean) => (await campaign(dm)).findAll('.leaf').map((b) => b.text())
    expect(await tabs(true)).toEqual(['Home', 'My nights', 'Game nights', 'Wiki', 'Table talk', 'Party'])
    expect(await tabs(false)).toEqual(['Home', 'My nights', 'Game nights', 'Wiki'])
  })
  it('opens from a link in an update, and remembers the page', async () => {
    const w = await campaign(false)
    w.findComponent(HomePanel).vm.$emit('page', 'b')
    await flushPromises()
    expect(w.findComponent(WikiTab).props('pageId')).toBe('b')
    const leaf = (t: string) => w.findAll('.leaf').find((b) => b.text() === t)!
    await leaf('Home').trigger('click')
    expect(w.findComponent(WikiTab).exists()).toBe(false)
    await leaf('Wiki').trigger('click')
    expect(w.findComponent(WikiTab).props('pageId')).toBe('b')
  })
  it('updates pass their links on', () => {
    const doc = fromText('x')
    const w = mount(UpdatesPanel, {
      props: {
        state: mkState({
          posts: [{ id: '1', title: 'T', body: 'x', doc, version: 1, createdAt: '2027-01-01 00:00:00' }],
        }),
        token: 't',
      },
    })
    w.findComponent({ name: 'RichDoc' }).vm.$emit('page', 'b')
    expect(w.emitted('page')).toEqual([['b']])
  })
})

describe('writing', () => {
  const dm = () => open({ isDm: true })
  const sent = (method: string) => request.mock.calls.filter((c) => c[0] === method).map((c) => c.slice(1))
  const editorUp = (w: W) => vi.waitFor(() => expect(w.find('.stub').exists()).toBe(true))
  const edit = async (w: W) => {
    await button(w, 'Edit').trigger('click')
    await editorUp(w)
  }
  const type = async (w: W, text: string) => {
    w.findComponent({ name: 'RichEditor' }).vm.$emit('update:modelValue', fromText(text))
    await flushPromises()
  }
  const shownText = (w: W) => w.findComponent({ name: 'RichEditor' }).props('modelValue')

  it('is not offered to players', async () => {
    const w = await open()
    for (const t of ['Edit', 'Add a page', 'Sections', 'Delete', 'Hide from players', 'Show to players'])
      expect(button(w, t), t).toBeUndefined()
  })
  it('adds a hidden page, then opens it', async () => {
    const w = await dm()
    await button(w, 'Add a page').trigger('click')
    await editorUp(w)
    await w.get('input[name=title]').setValue('Ravenloft')
    await type(w, 'A castle')
    await w.get('select[name=section]').setValue('s2')
    const original = request.getMockImplementation()!
    request.mockImplementation(async (m: string, p: string, ...rest: unknown[]) => {
      if (m === 'POST' && p === '/dm/wiki/pages') {
        sections[1]!.pages.push(entry('n', { title: 'Ravenloft', hidden: true }))
        pages.n = mkPage('n', { title: 'Ravenloft', hidden: true, section: 's2' })
        return { id: 'n' }
      }
      return original(m, p, ...rest)
    })
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(sent('POST')).toEqual([
      ['/dm/wiki/pages', 't', { title: 'Ravenloft', doc: fromText('A castle'), section: 's2', cover: null }],
    ])
    expect(shown(w)).toBe('Ravenloft')
    expect(w.text()).toContain('Only you can see this page.')
    expect(w.get('[data-page=n]').text()).toContain('Hidden')
    expect(button(w, 'Show to players')).toBeDefined()
  })
  it('begins the first page of an empty wiki', async () => {
    sections = []
    const w = await dm()
    await button(w, 'Add a page').trigger('click')
    await editorUp(w)
    await w.get('input[name=title]').setValue('First')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(sent('POST')[0]![2]).toEqual({ title: 'First', doc: fromText(''), cover: null })
  })
  it('shows and hides with one tap, leaving the writing alone', async () => {
    const w = await dm()
    await edit(w)
    await type(w, 'Half written')
    await button(w, 'Hide from players').trigger('click')
    await flushPromises()
    expect(sent('PATCH')).toEqual([['/dm/wiki/pages/a', 't', { hidden: true }]])
    expect(shownText(w)).toEqual(fromText('Half written'))
  })
  it('saves the version it was based on, with the cover', async () => {
    pages.a!.cover = { id: 'p'.repeat(32), alt: 'Castle', width: 8, height: 4 }
    const w = await dm()
    await edit(w)
    await type(w, 'New')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(sent('PUT')).toEqual([
      [
        '/dm/wiki/pages/a',
        't',
        { title: 'Title a', doc: fromText('New'), cover: { id: 'p'.repeat(32), alt: 'Castle' }, version: 3 },
      ],
    ])
    expect(w.find('form').exists()).toBe(false)
    expect(document.activeElement!.textContent!.trim()).toBe('Edit')
  })
  it('changes the cover', async () => {
    upload.mockResolvedValueOnce({ id: 'q'.repeat(32), width: 8, height: 4 })
    const w = await dm()
    await edit(w)
    const input = w.get('input[type=file]')
    const pick = async (f: File) => {
      Object.defineProperty(input.element, 'files', { value: [f], configurable: true })
      await input.trigger('change')
      await flushPromises()
    }
    await pick(new File(['x'], 'a.svg', { type: 'image/svg+xml' }))
    expect(w.text()).toContain('Use a JPEG, PNG or WebP picture.')
    await pick(new File(['x'], 'a.png', { type: 'image/png' }))
    expect(w.get('.cover-edit img').attributes('src')).toBe(`/i/${'q'.repeat(32)}`)
    await w.get('input[name=cover-alt]').setValue('A map')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(sent('PUT')[0]![2]).toMatchObject({ cover: { id: 'q'.repeat(32), alt: 'A map' } })
    await edit(w)
    pages.a!.cover = null
    expect(button(w, 'Remove cover')).toBeUndefined()
  })
  it('takes no more writing while it saves', async () => {
    const w = await dm()
    await edit(w)
    let finish!: (r: object) => void
    request.mockReturnValueOnce(new Promise((r) => (finish = r)))
    await w.get('form').trigger('submit')
    expect(w.get('form > div').element.hasAttribute('inert')).toBe(true)
    expect(button(w, 'Cancel').attributes('disabled')).toBeDefined()
    finish({ version: 4 })
    await flushPromises()
    expect(w.find('form').exists()).toBe(false)
  })
  it('keeps the writing when the page changed meanwhile', async () => {
    const w = await dm()
    await edit(w)
    await type(w, 'Mine')
    request.mockRejectedValueOnce(new ApiError('This page changed since you opened it. Nothing was saved.', 409))
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(w.text()).toContain('This page changed since you opened it.')
    expect(shownText(w)).toEqual(fromText('Mine'))
  })
  it('asks before leaving unsaved writing for another page', async () => {
    const w = await dm()
    await edit(w)
    await type(w, 'Mine')
    await w.get('[data-page=b]').trigger('click')
    asking.value!.answer(false)
    await flushPromises()
    expect(shownText(w)).toEqual(fromText('Mine'))
    await w.get('[data-page=b]').trigger('click')
    asking.value!.answer(true)
    await flushPromises()
    expect(shown(w)).toBe('Title b')
    // Each page has its own draft, and so does a new one.
    await edit(w)
    expect(w.text()).not.toContain('unsaved writing')
    await button(w, 'Cancel').trigger('click')
    await w.get('[data-page=a]').trigger('click')
    await flushPromises()
    await button(w, 'Edit').trigger('click')
    await vi.waitFor(() => expect(w.text()).toContain('You have unsaved writing'))
  })
  it('deletes only after asking, inside the page', async () => {
    const w = await dm()
    await button(w, 'Delete').trigger('click')
    expect(w.text()).toContain('Delete this page?')
    await button(w, 'Keep').trigger('click')
    expect(sent('DELETE')).toEqual([])
    await button(w, 'Delete').trigger('click')
    const b = w
      .findAll('button')
      .filter((x) => x.text() === 'Delete')
      .at(-1)!
    delete pages.a
    sections[0]!.pages.shift()
    await b.trigger('click')
    await flushPromises()
    expect(sent('DELETE')).toEqual([['/dm/wiki/pages/a', 't']])
    expect(shown(w)).toBe('Title b')
  })
  it('moves pages', async () => {
    const w = await dm()
    expect(w.get('[aria-label="Move Title a up"]').attributes('disabled')).toBeDefined()
    await w.get('[aria-label="Move Title a down"]').trigger('click')
    await flushPromises()
    await w.get('[aria-label="Section of Title a"]').setValue('s2')
    await flushPromises()
    expect(sent('POST')).toEqual([
      ['/dm/wiki/pages/a/move', 't', { dir: 'down' }],
      ['/dm/wiki/pages/a/move', 't', { section: 's2' }],
    ])
  })
  it('arranges sections', async () => {
    sections.push({ id: 's3', name: 'Empty', pages: [] })
    const w = await dm()
    await button(w, 'Sections').trigger('click')
    expect(w.get('[aria-label="Delete Places"]').attributes('disabled')).toBeDefined()
    await w.get('[aria-label="Delete Empty"]').trigger('click')
    await flushPromises()
    expect(sent('DELETE')).toEqual([['/dm/wiki/sections/s3', 't']])
    const up = w.get('[aria-label="Move People up"]')
    sections = [sections[1]!, sections[0]!]
    await up.trigger('click')
    await flushPromises()
    expect(sent('POST').at(-1)).toEqual(['/dm/wiki/sections/s2/move', 't', { dir: 'up' }])
    expect((document.activeElement as HTMLElement).getAttribute('aria-label')).toBe('Move People down')
    const name = w.get('input[aria-label="Name of Places"]')
    await name.setValue('Lands')
    await name.trigger('change')
    await flushPromises()
    expect(sent('PATCH')).toEqual([['/dm/wiki/sections/s1', 't', { name: 'Lands' }]])
    await w.get('input[aria-label="New section"]').setValue('Gods')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(sent('POST').at(-1)).toEqual(['/dm/wiki/sections', 't', { name: 'Gods' }])
  })
})
