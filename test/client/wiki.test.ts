import { flushPromises, mount, shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fromText } from '../../shared/richtext'
import type { WikiEntry, WikiPage } from '../../shared/types'

const request = vi.hoisted(() => vi.fn())
vi.mock('../../src/lib/api', async (original) => ({ ...(await original<object>()), api: request }))
import { ApiError } from '../../src/lib/api'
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
    if (path === '/wiki') return { sections }
    if (path.startsWith('/wiki/search')) return { ids: await found(decodeURIComponent(path.split('q=')[1]!)) }
    if (method === 'GET' && path.startsWith('/wiki/pages/')) {
      const p = pages[path.slice(12)]
      if (!p) throw new ApiError("This page isn't available.", 404)
      return structuredClone(p)
    }
    return {}
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})
const open = async (o: { isDm?: boolean; pageId?: string | null } = {}) => {
  const w = mount(WikiTab, {
    props: {
      token: 't',
      isDm: false,
      pageId: null,
      ...o,
      onOpen: (id: string | null) => void w.setProps({ pageId: id }),
    } as any,
    global: { stubs: { RichEditor: true } },
    attachTo: document.body,
  })
  await flushPromises()
  return w
}
type W = Awaited<ReturnType<typeof open>>
const button = (w: W, text: string) => w.findAll('button').find((b) => b.text() === text)!
const shown = (w: W) => w.find('article h2').exists() && w.get('article h2').text()

describe('reading', () => {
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
    await w.get('.cover img').trigger('error')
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
    expect(await tabs(true)).toEqual(['Home', 'My nights', 'Game nights', 'Wiki', 'Party'])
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
