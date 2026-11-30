import { mount } from '@vue/test-utils'
import { effectScope, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDemo, type Demo } from '../../src/lib/demo'
import { theme } from '../../src/lib/theme'

const request = vi.hoisted(() => vi.fn())
vi.mock('../../src/lib/api', async (original) => ({ ...(await original<object>()), api: request }))
vi.mock('../../src/components/TurnstileBox.vue', () => ({
  default: { props: ['modelValue'], template: '<i />', methods: { reset() {} } },
}))
import DemoWiki from '../../src/components/DemoWiki.vue'
import HomePage from '../../src/pages/HomePage.vue'

let d: Demo, scope: ReturnType<typeof effectScope>
beforeEach(() => {
  vi.useFakeTimers()
  scope = effectScope()
  d = scope.run(() => useDemo('2027-03-10', 2027))!
})
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
  request.mockReset()
})
const rooms = () => d.talk.state.value.rooms
const texts = () => (d.talk.logs[d.talk.view.value] ?? []).map((m) => m.text)

describe('the sample campaign', () => {
  it('starts in a month that is still ahead, whatever the day', () => {
    expect(d.month.value).toBe(3)
    expect(scope.run(() => useDemo('2026-12-31', 2027))!.month.value).toBe(0)
    expect(scope.run(() => useDemo('2026-12-31', 2026))!.month.value).toBe(11)
    expect(scope.run(() => useDemo('2026-12-31', 2026))!.nights.value).toBeDefined()
  })
  it('marking a night moves the best nights, and the DM can confirm one', () => {
    const before = d.nights.value.length,
      free = '2027-04-30'
    expect(d.nights.value.map((n) => n.date)).not.toContain(free)
    d.pick(free)
    expect(d.nights.value).toHaveLength(before + 1)
    d.confirm(free)
    d.confirm(free)
    expect(d.state.value.games.filter((g) => g.date === free)).toHaveLength(1)
  })
  it('a past night cannot be marked', () => {
    d.pick('2027-03-09')
    expect(d.marks.value['2027-03-09']).toBeUndefined()
  })
})
describe('its table talk', () => {
  it('a player sees only the rooms they may enter, and hears only their own', () => {
    expect(rooms()).toHaveLength(3)
    d.see(false)
    expect(rooms().map((r) => r.id)).not.toContain('crypt')
    expect(Object.keys(d.talk.logs)).toEqual(['main'])
    expect(d.talk.state.value.places).toBeUndefined()
  })
  it('moved into a private room, a player is told so and hears nothing said before', () => {
    d.talk.send({ t: 'move', member: 'pip', room: 'crypt' })
    d.see(false)
    expect(d.talk.view.value).toBe('crypt')
    expect(d.talk.moved.value).toBe('crypt')
    expect(texts()).toEqual([])
    d.talk.draft.value = 'Hello?'
    void d.talk.say()
    expect(texts()).toEqual(['Hello?'])
    expect(d.talk.moved.value).toBe('')
  })
  it('a locked player cannot walk', () => {
    d.talk.send({ t: 'lock', on: true })
    d.see(false)
    d.talk.look('market')
    expect(d.talk.view.value).toBe('main')
    d.see(true)
    d.talk.send({ t: 'lock', on: false })
    d.see(false)
    d.talk.look('market')
    expect(d.talk.view.value).toBe('market')
  })
  it('someone in the room answers, as themselves', () => {
    d.talk.draft.value = 'Roll'
    void d.talk.say()
    vi.advanceTimersByTime(3000)
    const last = d.talk.logs.main!.at(-1)!
    expect(last.from).not.toBe('mira')
    expect(last.key).toBeUndefined()
  })
  it('one the DM says to all is in every room', () => {
    d.talk.draft.value = 'Thunder'
    void d.talk.say(true)
    for (const r of ['main', 'crypt', 'market']) expect(d.talk.logs[r]!.at(-1)!.text).toBe('Thunder')
  })
  it('voice follows the move, and never asks for a microphone', async () => {
    const ask = vi.fn()
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: ask } })
    await d.talk.voice.join()
    expect(d.talk.voice.status.value).toBe('on')
    const inVoice = (id: string) =>
      rooms()
        .find((r) => r.id === id)!
        .voice!.map((p) => p.id)
    expect(inVoice('main')).toContain('pip')
    d.talk.send({ t: 'move', member: 'pip', room: 'market' })
    expect(inVoice('main')).not.toContain('pip')
    expect(inVoice('market')).toContain('pip')
    expect(ask).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
  it('a removed room sends everyone back, and closing forgets what was said', () => {
    d.talk.send({ t: 'remove', room: 'crypt' })
    expect(rooms()).toHaveLength(2)
    expect(d.talk.state.value.places!.sable).toBe('main')
    d.talk.send({ t: 'close' })
    expect(d.talk.state.value.open).toBe(false)
    d.talk.send({ t: 'open' })
    expect(texts()).toEqual([])
  })
})
describe('its wiki and Sage', () => {
  it('a player whose DM hid every page reads none', () => {
    for (const p of d.pages.value) d.show(p.id, false)
    const w = mount(DemoWiki, { props: { demo: d } })
    d.see(false)
    return nextTick(() => {
      expect(w.find('.book').exists()).toBe(false)
      expect(w.text()).toContain("The DM hasn't shared any pages yet.")
    })
  })
  it('hidden pages are for the DM until shown', () => {
    const hidden = d.pages.value.find((p) => p.hidden)!
    d.see(false)
    expect(d.pages.value.map((p) => p.id)).not.toContain(hidden.id)
    d.see(true)
    d.show(hidden.id, true)
    d.see(false)
    expect(d.pages.value.map((p) => p.id)).toContain(hidden.id)
  })
  it('the Sage changes nothing until told to', () => {
    d.ask(d.ideas.value[0]!)
    expect(Object.values(d.marks.value)).toHaveLength(d.began)
    const e = d.said.value.at(-1)!
    d.accept(e)
    expect(Object.values(d.marks.value).length).toBeGreaterThan(d.began)
    expect(e.outcome).toBe('applied')
  })
  it('a page the Sage writes starts hidden', () => {
    const n = d.pages.value.length
    d.ask(d.ideas.value.find((i) => /wiki/.test(i))!)
    d.accept(d.said.value.at(-1)!)
    expect(d.pages.value).toHaveLength(n + 1)
    expect(d.pages.value.at(-1)!.hidden).toBe(true)
  })
})
it('the home page demos send nothing, and leaving puts the theme back', async () => {
  theme.value = 'road'
  const w = mount(HomePage, { attachTo: document.body })
  for (const h of ['game night', 'Table talk', 'wiki', 'Sage', 'theme']) expect(w.text()).toContain(h)
  await w.findAll('.theme-card')[2]!.trigger('click')
  expect(theme.value).toBe('norse')
  const before = JSON.stringify({ ...localStorage })
  await w.find('.talk-say textarea').setValue('Hi')
  await w.find('.talk-say').trigger('submit')
  expect(w.find('.talk-log').text()).toContain('Hi')
  expect(request).not.toHaveBeenCalled()
  expect(JSON.stringify({ ...localStorage })).toBe(before)
  w.unmount()
  expect(theme.value).toBe('road')
})
