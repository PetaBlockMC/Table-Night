import { flushPromises, mount, shallowMount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

const request = vi.hoisted(() => vi.fn().mockResolvedValue({}))
vi.mock('../../src/lib/api', async (original) => ({ ...(await original<object>()), api: request }))
import CampaignPage from '../../src/pages/CampaignPage.vue'
import JoinPage from '../../src/pages/JoinPage.vue'
import { mkState } from './fixtures'
import ThemePicker from '../../src/components/ThemePicker.vue'
import { art, monthArt, setTheme, startTheme, theme } from '../../src/lib/theme'
import style from '../../src/style.css?raw'
import css from '../../src/themes.css?raw'
import { THEMES, themeOf, type Theme } from '../../shared/themes'

const others = (Object.keys(THEMES) as Theme[]).filter((t) => t !== 'road')
beforeEach(() => {
  request.mockReset().mockResolvedValue({})
  theme.value = null
})
describe('choosing', () => {
  it('shows every look, marks the one in use, and saves another', async () => {
    const w = mount(ThemePicker, { props: { theme: 'road', token: 't' } }),
      cards = w.findAll('.theme-card')
    expect(cards.map((c) => c.attributes('aria-pressed'))).toEqual(['true', 'false', 'false', 'false', 'false'])
    await cards[0]!.trigger('click')
    expect(request).not.toHaveBeenCalled()
    await cards[2]!.trigger('click')
    expect(request).toHaveBeenCalledWith('PATCH', '/dm/campaign', 't', { theme: 'norse' })
    await flushPromises()
    expect(w.emitted('refresh')).toHaveLength(1)
  })
  it('keeps the keyboard where it was while saving', async () => {
    request.mockReturnValue(new Promise(() => {}))
    const w = mount(ThemePicker, { props: { theme: 'road', token: 't' } })
    await w.findAll('.theme-card')[1]!.trigger('click')
    expect(w.findAll('.theme-card[disabled]')).toEqual([])
    await w.findAll('.theme-card')[2]!.trigger('click')
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('says why when it could not be saved', async () => {
    request.mockRejectedValue(new Error('No luck'))
    const w = mount(ThemePicker, { props: { theme: 'road', token: 't' } })
    await w.findAll('.theme-card')[1]!.trigger('click')
    await flushPromises()
    expect(w.find('[role=alert]').text()).toBe('No luck')
  })
})
describe('the page', () => {
  it('wears the look, and drops it for pages outside a game', async () => {
    setTheme('fey')
    await nextTick()
    expect(document.documentElement.dataset.realm).toBe('fey')
    startTheme(false)
    await nextTick()
    expect(document.documentElement.dataset.realm).toBe('road')
  })
  it('is not changed by a game that answers after its page is gone', async () => {
    const s = mkState()
    s.campaign.theme = 'fey'
    for (const [page, answer] of [
      [JoinPage, { name: 'X', year: 2027, open: true, theme: 'fey' }],
      [CampaignPage, s],
    ] as const) {
      let answered!: (v: unknown) => void
      request.mockReturnValueOnce(new Promise((f) => (answered = f)))
      const w = shallowMount(page, { props: { token: 't'.repeat(32) } })
      w.unmount()
      startTheme(false)
      document.title = 'Table Night'
      answered(answer)
      await flushPromises()
      expect([theme.value, document.title]).toEqual(['road', 'Table Night'])
    }
  })
  it('keeps the look while moving between pages of a game', () => {
    setTheme('gothic')
    startTheme(true)
    expect(theme.value).toBe('gothic')
  })
  it('a look this version does not know is the default', () => {
    expect(['nope', null, undefined, 'toString', 'norse'].map(themeOf)).toEqual([
      'road',
      'road',
      'road',
      'road',
      'norse',
    ])
  })
})
describe('paintings', () => {
  it.each(others)('%s has its own of everything', (t) => {
    const names = 'map sage seal compass thumb dragon-body dragon-wing-near dragon-wing-far'.split(' ')
    for (const n of [...names, ...Array.from({ length: 12 }, (_, i) => `m${i + 1}`)])
      expect(art(n, t), n).not.toBe(art(n, 'road'))
    theme.value = t
    expect(monthArt(3)).toBe(art('m4', t))
  })
  it('every painting the stylesheet names is there', () => {
    const files = Object.keys(import.meta.glob('../../src/art/**/*.webp'))
    const named = [...css.matchAll(/url\('\.\/([^']+)'\)/g)].map((m) => m[1])
    expect(named.length).toBeGreaterThan(30)
    for (const f of named) expect(files, f).toContain(`../../src/${f}`)
  })
})
it('borders only use colours known to the whole page', () => {
  // Custom properties are worked out where they are written, so one set further down would blank them.
  const edges = [...(style + css).matchAll(/--edge-\w+:([^;]*);/g)].map((m) => m[1]!)
  const used = new Set(edges.flatMap((e) => [...e.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!)))
  const root = [...(style + css).matchAll(/:root[^{]*\{([^}]*)\}/g)].map((m) => m[1]).join('')
  for (const name of used) expect(root, name).toContain(`${name}:`)
})
