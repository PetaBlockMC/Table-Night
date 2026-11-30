import { flushPromises, mount, shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { State } from '../../shared/types'

const request = vi.hoisted(() => vi.fn())
vi.mock('../../src/lib/api', async (original) => ({ ...(await original<object>()), api: request }))
import App from '../../src/App.vue'
import HomePanel from '../../src/components/HomePanel.vue'
import PartyPanel from '../../src/components/PartyPanel.vue'
import YearMap from '../../src/components/YearMap.vue'
import ChatTab from '../../src/components/ChatTab.vue'
import RichText from '../../src/components/RichText.vue'

const state: State = {
  campaign: {
    id: 'c',
    name: 'Strahd',
    year: 2027,
    openJoin: true,
    info: '',
    theme: 'road',
    joinCode: 'j',
    prefs: { cadence: 'weekly', startDate: '2027-01-08', startFlex: 3, weekdays: [5], minPlayers: 0 },
  },
  games: [{ id: 'g', date: '2027-02-05', time: '', place: '', note: '' }],
  posts: [],
  morePosts: false,
  subscription: null,
  subscribers: 2,
  me: { id: 'd', name: 'Dee', isDm: true },
  members: [
    { id: 'd', name: 'Dee', isDm: true },
    { id: 'p', name: 'Pip', isDm: false },
  ],
  availability: {},
}
beforeEach(() => {
  request.mockReset()
  request.mockResolvedValue({})
})
afterEach(() => {
  location.hash = ''
})
const button = (w: ReturnType<typeof mount>, text: string) => w.findAll('button').find((b) => b.text() === text)!

describe('removing a game', () => {
  const open = async () => {
    const w = mount(HomePanel, {
      props: { state, token: 't', today: '2027-01-01', draftDate: '' },
      global: { stubs: { EmailSignup: true } },
    })
    await button(w, 'Remove').trigger('click')
    return w
  }
  it('keeps the game when you back out', async () => {
    const w = await open()
    await button(w, 'Keep it').trigger('click')
    expect(request).not.toHaveBeenCalled()
    expect(w.text()).not.toContain('Remove the game on')
  })
  it('emails only when asked', async () => {
    const w = await open()
    await w.find('form input[type=checkbox]').setValue(false)
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(request).toHaveBeenCalledWith('DELETE', '/dm/games/2027-02-05', 't')
  })
})
describe('the party panel', () => {
  const open = () => mount(PartyPanel, { props: { state, token: 't', counts: {} } })
  it('renames a player', async () => {
    const w = open()
    await w.findAll('li')[1]!.findAll('button')[0]!.trigger('click')
    await w.find('li input').setValue('Pippin')
    await w.find('li form').trigger('submit')
    await flushPromises()
    expect(request).toHaveBeenCalledWith('PATCH', '/dm/members/p', 't', { name: 'Pippin' })
  })
  it('deletes only after the name is typed', async () => {
    const w = open()
    await button(w, 'Delete this campaign').trigger('click')
    expect(button(w, 'Delete for everyone').attributes('disabled')).toBeDefined()
    await w.findAll('input').at(-1)!.setValue('Strahd')
    expect(button(w, 'Delete for everyone').attributes('disabled')).toBeUndefined()
    await button(w, 'Delete for everyone').element.closest('form')!.dispatchEvent(new Event('submit'))
    await flushPromises()
    expect(request).toHaveBeenCalledWith('DELETE', '/dm/campaign', 't')
    expect(w.emitted('deleted')).toHaveLength(1)
  })
})
it('the year map marks where a drag begins and rates each night once', async () => {
  const cell = vi.fn(() => ({ label: 'x' }))
  const w = mount(YearMap, { props: { year: 2027, today: '2027-01-01', cell, paint: true } })
  expect(cell).toHaveBeenCalledTimes(365)
  const at = (d: string) => w.find(`[data-date="${d}"]`)
  await at('2027-01-04').trigger('pointerdown', { pointerType: 'mouse', button: 0 })
  await at('2027-01-05').trigger('pointerenter')
  await at('2027-01-06').trigger('pointerenter')
  expect(w.emitted('drag')).toEqual([
    ['2027-01-04', true],
    ['2027-01-05', false],
    ['2027-01-06', false],
  ])
})
it('the Sage cannot apply a blank update', async () => {
  request.mockResolvedValue({
    reply: 'ok',
    calls: [],
    proposal: {
      changes: {},
      settings: {},
      games: [],
      info: null,
      post: { title: 'T', body: 'B' },
      page: { title: 'P', section: 'S', text: 'W' },
      lines: [{ part: 'post', text: 'Post an update: T' }],
    },
  })
  const w = mount(ChatTab, {
    props: {
      token: 't',
      isDm: true,
      today: '2027-01-01',
      beforeSend: async () => {},
      subscribers: 0,
      apply: async () => '',
    },
    global: {
      stubs: {
        TurnstileBox: {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template: '<i />',
          mounted() {
            ;(this as any).$emit('update:modelValue', 'tok')
          },
          methods: { reset() {} },
        },
      },
    },
  })
  await w.find('.sage-tab').trigger('click')
  await flushPromises()
  await w.find('form textarea').setValue('write')
  await w.find('form').trigger('submit')
  await flushPromises()
  expect(button(w, 'Apply').attributes('disabled')).toBeUndefined()
  await w.find('input[maxlength="100"]').setValue('  ')
  expect(button(w, 'Apply').attributes('disabled')).toBeDefined()
})
it('only a damaged private link is a dead end', async () => {
  for (const [hash, dead] of [
    ['#start', false],
    ['#:~:text=dice', false],
    ['#/me/short', true],
    ['', false],
  ] as const) {
    location.hash = hash
    const w = shallowMount(App)
    expect(w.text().includes('dead end'), hash).toBe(dead)
    w.unmount()
  }
})
it('text never becomes HTML', () => {
  const w = mount(RichText, { props: { text: '<b>x</b> https://a.test/(y)' } })
  expect(w.find('b').exists()).toBe(false)
  expect(w.find('a').attributes('href')).toBe('https://a.test/(y)')
})
