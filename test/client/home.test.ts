import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import type { State } from '../../shared/types'

const request = vi.hoisted(() => vi.fn().mockResolvedValue({}))
vi.mock('../../src/lib/api', async (original) => ({ ...(await original<object>()), api: request }))
import GameInfo from '../../src/components/GameInfo.vue'
import HomePanel from '../../src/components/HomePanel.vue'

const state: State = {
  campaign: {
    id: 'c',
    name: 'Strahd',
    year: 2027,
    openJoin: true,
    info: 'Bring dice',
    theme: 'road',
    joinCode: 'j',
    prefs: { cadence: 'weekly', startDate: '2027-01-08', startFlex: 3, weekdays: [5], minPlayers: 0 },
  },
  games: [
    { id: 'g', date: '2027-02-05', time: '', place: 'Keep', note: '' },
    { id: 'h', date: '2027-03-05', time: '', place: 'Tower', note: '' },
  ],
  posts: [],
  morePosts: false,
  subscription: null,
  subscribers: 0,
  me: { id: 'd', name: 'Dee', isDm: true },
  members: [{ id: 'd', name: 'Dee', isDm: true }],
  availability: {},
}
it('a seal on the map shows its game, and choosing it again goes back', async () => {
  const w = mount(HomePanel, {
    props: { state, token: 't', today: '2027-01-01', draftDate: '' },
    global: { stubs: { EmailSignup: true } },
  })
  const card = () => w.find('.next-game')
  expect(card().find('h2').text()).toBe('Next game')
  const seal = w.findAll('.realm-game')[1]!
  await seal.trigger('click')
  expect(card().find('h2').text()).toBe('Confirmed game')
  expect(card().text()).toContain('Friday, March 5')
  expect(card().find('li').text()).toContain('Keep')
  expect(seal.attributes('aria-pressed')).toBe('true')
  await seal.trigger('click')
  expect(card().find('h2').text()).toBe('Next game')
})
it('the DM edits game info in the header; a player cannot', async () => {
  const w = mount(GameInfo, { props: { state, token: 't' } })
  await w.find('button').trigger('click')
  await w.find('textarea').setValue('Bring snacks')
  await w.find('form').trigger('submit')
  await flushPromises()
  expect(request).toHaveBeenCalledWith('PATCH', '/dm/campaign', 't', { info: 'Bring snacks' })
  expect(w.emitted('refresh')).toHaveLength(1)
  const p = mount(GameInfo, { props: { state: { ...state, me: { id: 'p', name: 'Pip', isDm: false } }, token: 't' } })
  expect(p.text()).toContain('Bring dice')
  expect(p.find('button').exists()).toBe(false)
})
