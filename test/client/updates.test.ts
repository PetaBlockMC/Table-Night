import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fromText, type Doc } from '../../shared/richtext'
import type { Post } from '../../shared/types'

const request = vi.hoisted(() => vi.fn())
vi.mock('../../src/lib/api', async (original) => ({ ...(await original<object>()), api: request }))
import { ApiError } from '../../src/lib/api'
import { draftKey, readDraft, writeDraft } from '../../src/lib/draft'
import { asking } from '../../src/lib/ask'
import { unsaved } from '../../src/lib/unsaved'
import UpdatesPanel from '../../src/components/UpdatesPanel.vue'
import RichDoc from '../../src/components/RichDoc.vue'
import RichText from '../../src/components/RichText.vue'
import { mkState } from './fixtures'

const post = (id: string, o: Partial<Post> = {}): Post => ({
  id,
  title: `T${id}`,
  body: `Body ${id}`,
  doc: fromText(`Body ${id}`),
  version: 4,
  createdAt: '2027-01-01 00:00:00',
  ...o,
})
/** Stands in for Tiptap. */
const Editor = {
  name: 'RichEditor',
  props: ['modelValue', 'label'],
  emits: ['update:modelValue'],
  template: '<div class="stub" />',
}
const open = (posts: Post[], o: object = {}) =>
  mount(UpdatesPanel, {
    props: { state: mkState({ posts, ...o }), token: 't' },
    global: { stubs: { RichEditor: Editor } },
  })
type W = ReturnType<typeof open>
const button = (w: W, text: string) => w.findAll('button').find((b) => b.text() === text)!
/** Opening looks for an earlier draft first, which takes a moment. */
const press = async (w: W, text: string) => {
  await button(w, text).trigger('click')
  await vi.waitFor(() => expect(w.text().includes('unsaved writing') || w.find('.stub').exists()).toBe(true))
}
const type = async (w: W, text: string) => {
  w.findComponent({ name: 'RichEditor' }).vm.$emit('update:modelValue', fromText(text))
  await flushPromises()
}
const shown = (w: W) => w.findComponent({ name: 'RichEditor' }).props('modelValue') as Doc
beforeEach(() => {
  localStorage.clear()
  request.mockReset()
  request.mockResolvedValue({})
})
enableAutoUnmount(afterEach)
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

it('shows docs, and old text as before', () => {
  const w = open([post('1'), post('2', { doc: null })])
  expect(w.findAllComponents(RichDoc)).toHaveLength(1)
  expect(w.findAllComponents(RichText)).toHaveLength(1)
  expect(w.text()).toContain('Body 2')
})
it('writes a new update', async () => {
  const w = open([])
  await press(w, 'Write an update')
  await w.get('input').setValue('News')
  await type(w, 'Hello')
  await w.get('form').trigger('submit')
  expect(request).toHaveBeenCalledWith('POST', '/dm/posts', 't', {
    title: 'News',
    doc: fromText('Hello'),
    notify: true,
  })
  await flushPromises()
  expect(w.find('form').exists()).toBe(false)
  expect(w.emitted('refresh')).toHaveLength(1)
})
it('does not send an empty update', async () => {
  const w = open([])
  await press(w, 'Write an update')
  await w.get('input').setValue('News')
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(request).not.toHaveBeenCalled()
  expect(w.get('[role=alert]').text()).toBe('Write the update first.')
})
it('editing an old update converts it', async () => {
  const w = open([post('1', { doc: null, body: 'One\n\nTwo' })])
  await press(w, 'Edit')
  expect(shown(w)).toEqual(fromText('One\n\nTwo'))
  await w.get('form').trigger('submit')
  expect(request).toHaveBeenCalledWith('PUT', '/dm/posts/1', 't', {
    title: 'T1',
    doc: fromText('One\n\nTwo'),
    version: 4,
  })
})
it('a refused save keeps the writing', async () => {
  request.mockRejectedValue(new ApiError('This update changed since you opened it.', 409))
  const w = open([post('1')])
  await press(w, 'Edit')
  await type(w, 'Mine')
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(w.text()).toContain('changed since you opened it')
  expect(shown(w)).toEqual(fromText('Mine'))
})
it('asks before discarding changes, and only then', async () => {
  const w = open([post('1')])
  await press(w, 'Edit')
  await button(w, 'Cancel').trigger('click')
  expect(asking.value).toBeNull()
  expect(w.find('form').exists()).toBe(false)
  await press(w, 'Edit')
  await type(w, 'Mine')
  expect(unsaved()).toBe(true)
  await button(w, 'Cancel').trigger('click')
  asking.value!.answer(false)
  await flushPromises()
  expect(w.find('form').exists()).toBe(true)
  await button(w, 'Cancel').trigger('click')
  asking.value!.answer(true)
  await flushPromises()
  expect(w.find('form').exists()).toBe(false)
})

describe('drafts', () => {
  const keep = async (version: number, text = 'Unsaved') =>
    writeDraft(await draftKey('t', 'post:1'), { title: 'Draft title', doc: fromText(text), version, at: Date.now() })
  it('are kept while writing, and cleared by saving', async () => {
    const key = await draftKey('t', 'post:1')
    const w = open([post('1')])
    await press(w, 'Edit')
    await type(w, 'Mine')
    await vi.waitFor(() => expect(readDraft(key)).toMatchObject({ doc: fromText('Mine'), version: 4 }))
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(readDraft(key)).toBeNull()
  })
  it('are kept at once when the app goes to the background', async () => {
    const key = await draftKey('t', 'post:1')
    const w = open([post('1')])
    await press(w, 'Edit')
    await type(w, 'Mine')
    dispatchEvent(new Event('pagehide'))
    expect(readDraft(key)).toMatchObject({ doc: fromText('Mine') })
    w.unmount()
  })
  it('are offered back', async () => {
    await keep(4)
    const w = open([post('1')])
    await press(w, 'Edit')
    expect(w.text()).toContain('You have unsaved writing from')
    expect(w.text()).not.toContain('has changed since')
    await press(w, 'Restore')
    expect(shown(w)).toEqual(fromText('Unsaved'))
    expect((w.get('input').element as HTMLInputElement).value).toBe('Draft title')
    await w.get('form').trigger('submit')
    expect(request.mock.calls[0]![3]).toMatchObject({ title: 'Draft title', version: 4 })
  })
  it('warn when based on an older version, and can be discarded', async () => {
    await keep(3)
    const w = open([post('1')])
    await press(w, 'Edit')
    expect(w.text()).toContain('It has changed since.')
    await press(w, 'Discard')
    expect(shown(w)).toEqual(fromText('Body 1'))
    expect(readDraft(await draftKey('t', 'post:1'))).toBeNull()
  })
})

it('takes no more writing while it saves', async () => {
  const w = open([post('1')])
  await press(w, 'Edit')
  await type(w, 'Mine')
  let finish!: (r: object) => void
  request.mockReturnValueOnce(new Promise((r) => (finish = r)))
  await w.get('form').trigger('submit')
  expect(w.get('form > div').element.hasAttribute('inert')).toBe(true)
  expect(button(w, 'Cancel').attributes('disabled')).toBeDefined()
  finish({})
  await flushPromises()
  expect(w.find('form').exists()).toBe(false)
})

describe('older updates', () => {
  const page = (from: number) => Array.from({ length: 10 }, (_, i) => post(String(from + i)))
  it('load ten at a time', async () => {
    const w = open(page(0), { morePosts: true })
    request.mockResolvedValueOnce({ posts: page(10), more: true })
    await button(w, 'Show older updates').trigger('click')
    await flushPromises()
    expect(request).toHaveBeenLastCalledWith('GET', '/posts?before=9', 't')
    expect(w.findAll('article')).toHaveLength(20)
    request.mockResolvedValueOnce({ posts: [post('20')], more: false })
    await button(w, 'Show older updates').trigger('click')
    await flushPromises()
    expect(request).toHaveBeenLastCalledWith('GET', '/posts?before=19', 't')
    expect(w.findAll('article')).toHaveLength(21)
    expect(button(w, 'Show older updates')).toBeUndefined()
  })
  it('stay joined up when a new update arrives', async () => {
    const w = open(page(0), { morePosts: true })
    request.mockResolvedValueOnce({ posts: page(10), more: true })
    await button(w, 'Show older updates').trigger('click')
    await flushPromises()
    request.mockResolvedValueOnce({ posts: page(9), more: true })
    await w.setProps({ state: mkState({ posts: [post('new'), ...page(0).slice(0, 9)], morePosts: true }) })
    await flushPromises()
    expect(request).toHaveBeenLastCalledWith('GET', '/posts?before=8', 't')
    const titles = w.findAll('article h3').map((h) => h.text())
    expect(titles).toEqual(['Tnew', ...Array.from({ length: 19 }, (_, i) => `T${i}`)])
  })
  it('are not offered when there are none', () => {
    expect(button(open(page(0)), 'Show older updates')).toBeUndefined()
  })
})
