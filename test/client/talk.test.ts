import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pin, pinned, useTalk, type Talk } from '../../src/lib/talk'
import TalkDesk from '../../src/components/TalkDesk.vue'
import TalkDock from '../../src/components/TalkDock.vue'
import TalkTab from '../../src/components/TalkTab.vue'
import type { FromClient, FromServer, TalkMessage, TalkState } from '../../shared/talk'

class Socket {
  static all: Socket[] = []
  static OPEN = 1
  readyState = 0
  sent: FromClient[] = []
  onopen?: () => void
  onmessage?: (e: { data: string }) => void
  onclose?: (e: { code: number }) => void
  constructor(
    public url: string,
    public protocols: string[],
  ) {
    Socket.all.push(this)
  }
  send(s: string) {
    this.sent.push(s === 'ping' ? ('ping' as any) : JSON.parse(s))
  }
  close(code = 1000) {
    this.readyState = 3
    this.onclose?.({ code })
  }
  up() {
    this.readyState = 1
    this.onopen?.()
  }
  get(...ms: FromServer[]) {
    for (const m of ms) this.onmessage?.({ data: JSON.stringify(m) })
  }
}
const members = [
  { id: 'd', name: 'Dee', isDm: true },
  { id: 'p', name: 'Pip', isDm: false },
  { id: 'm', name: 'Mo', isDm: false },
]
const room = (id: string, o: object = {}) => ({ id, name: id, open: true, here: [] as string[], ...o })
const opened = (o: Partial<TalkState> = {}): TalkState => ({
  t: 'state',
  open: true,
  locked: false,
  rooms: [room('main')],
  room: 'main',
  ...o,
})
const asDm = (o: Partial<TalkState> = {}) =>
  opened({
    room: null,
    places: {},
    online: [],
    rooms: [room('main', { guests: [] }), room('crypt', { open: false, guests: ['p'] })],
    ...o,
  })
const msg = (id: number, r: string, o: Partial<TalkMessage> = {}): TalkMessage => ({
  id,
  room: r,
  from: 'm',
  name: 'Mo',
  dm: false,
  all: false,
  text: `say ${id}`,
  at: 0,
  ...o,
})
let talk: Talk, host: ReturnType<typeof mount>
const now = () => Socket.all.at(-1)!
beforeEach(() => {
  vi.useFakeTimers()
  Socket.all = []
  vi.stubGlobal('WebSocket', Socket)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  host = mount(defineComponent({ setup: () => ((talk = useTalk('k'.repeat(32))), () => h('i')) }))
  now().up()
})
afterEach(() => {
  host.unmount()
  pin(false)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the connection', () => {
  it('sends the key as a subprotocol, never in the address', () => {
    expect(now().protocols).toEqual(['table-talk', 'k'.repeat(32)])
    expect(now().url).not.toContain('kkkk')
  })
  it('comes back after a drop, and keeps what was being said', () => {
    now().get(opened(), { t: 'log', room: 'main', messages: [] })
    talk.draft.value = 'hello'
    talk.say()
    expect(talk.draft.value).toBe('')
    talk.draft.value = 'more'
    now().close(1006)
    expect(talk.draft.value).toBe('hello\nmore')
    expect(talk.error.value).toMatch('may not have been sent')
    vi.advanceTimersByTime(5000)
    expect(Socket.all).toHaveLength(2)
  })
  it('stops when the link no longer works', () => {
    now().close(4001)
    vi.advanceTimersByTime(600_000)
    expect(Socket.all).toHaveLength(1)
    expect(talk.ended.value).toBe(true)
  })
  it('notices a connection that has silently died', () => {
    vi.advanceTimersByTime(30_000)
    expect(now().sent).toEqual(['ping'])
    vi.advanceTimersByTime(15_000)
    expect(Socket.all).toHaveLength(2)
  })
  it('a pong keeps it alive', () => {
    vi.advanceTimersByTime(30_000)
    now().onmessage!({ data: 'pong' })
    vi.advanceTimersByTime(15_000)
    expect(Socket.all).toHaveLength(1)
  })
})
describe('messages', () => {
  it('counts what came while the room was not on screen, but not your own or what was already there', () => {
    now().get(opened(), { t: 'log', room: 'main', messages: [msg(1, 'main')] })
    expect(talk.total.value).toBe(0)
    now().get({ t: 'msg', message: msg(2, 'main') }, { t: 'msg', message: msg(3, 'main', { from: 'p', key: 'x' }) })
    expect(talk.total.value).toBe(1)
    talk.watch(true)
    expect(talk.total.value).toBe(0)
  })
  it('a refused message comes back to the box', () => {
    now().get(opened())
    talk.draft.value = 'hello'
    talk.say()
    const { key } = now().sent.at(-1) as { key: string }
    now().get({ t: 'no', error: 'Slow down a little.', key })
    expect([talk.draft.value, talk.error.value, talk.pending.value]).toEqual([
      'hello',
      'Slow down a little.',
      undefined,
    ])
  })
  it('a moved player keeps nothing from the room they left', () => {
    now().get(opened(), { t: 'log', room: 'main', messages: [msg(1, 'main')] })
    now().get(
      { t: 'moved', room: 'crypt', by: 'dm' },
      { t: 'log', room: 'crypt', messages: [] },
      opened({ room: 'crypt', rooms: [room('main'), room('crypt', { open: false })] }),
    )
    expect(Object.keys(talk.logs)).toEqual(['crypt'])
    expect([talk.view.value, talk.moved.value]).toEqual(['crypt', 'crypt'])
  })
  it('closing forgets everything on the page', () => {
    now().get(opened(), { t: 'log', room: 'main', messages: [msg(1, 'main')] })
    now().get({ t: 'state', open: false, locked: false, rooms: [], room: null })
    expect(Object.keys(talk.logs)).toEqual([])
  })
})
describe('screens', () => {
  const tab = (isDm: boolean) => mount(TalkTab, { props: { talk, isDm, members, me: isDm ? 'd' : 'p' } })
  it('only the DM can open it', async () => {
    now().get({ t: 'state', open: false, locked: false, rooms: [], room: null })
    expect(tab(false).text()).toContain("The DM hasn't opened the chat.")
    await tab(true).find('button').trigger('click')
    expect(now().sent).toEqual([{ t: 'open' }])
  })
  it('a player sees no controls, and is told the DM can read every room', () => {
    now().get(opened())
    const w = tab(false)
    expect(w.text()).toContain('The DM can read every room.')
    expect(w.text()).not.toMatch(/Close the chat|Add room|To all rooms/)
  })
  it('Enter sends to the room on screen; Shift+Enter does not', async () => {
    now().get(opened())
    const w = tab(false),
      box = w.find('textarea')
    await box.setValue('hello')
    await box.trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(now().sent).toEqual([])
    await box.trigger('keydown', { key: 'Enter' })
    expect(now().sent).toMatchObject([{ t: 'say', room: 'main', text: 'hello' }])
  })
  it('the DM looks into rooms without going in, and players walk', async () => {
    now().get(asDm())
    const w = tab(true)
    await w.findAll('.talk-door')[1]!.trigger('click')
    expect(now().sent).toEqual([])
    expect(talk.view.value).toBe('crypt')
    now().get(opened({ rooms: [room('main'), room('inn')] }))
    await nextTick()
    const p = tab(false)
    await p.findAll('.talk-door')[1]!.trigger('click')
    expect(now().sent).toEqual([{ t: 'go', room: 'inn' }])
    expect(talk.view.value).toBe('main')
  })
  it('locked rooms can not be walked into', async () => {
    now().get(opened({ locked: true, rooms: [room('main'), room('inn')] }))
    expect(
      tab(false)
        .findAll('.talk-door')
        .map((d) => d.attributes('disabled') !== undefined),
    ).toEqual([false, true])
  })
  it('the DM moves one player, gathers everyone, and lets someone in', async () => {
    now().get(asDm())
    talk.view.value = 'crypt'
    const w = mount(TalkDesk, { props: { talk, members } })
    await w.find('select').setValue('crypt')
    await w
      .findAll('button')
      .find((b) => b.text().startsWith('Bring everyone'))!
      .trigger('click')
    await w.findAll('input[type=checkbox].checkbox')[1]!.setValue(true)
    expect(now().sent).toEqual([
      { t: 'move', member: 'p', room: 'crypt' },
      { t: 'gather', room: 'crypt', members: ['p', 'm'] },
      { t: 'guest', room: 'crypt', member: 'm', on: true },
    ])
  })
  it('asks before closing or removing', async () => {
    now().get(asDm())
    const w = mount(TalkDesk, { props: { talk, members } }),
      press = (t: string) =>
        w
          .findAll('button')
          .find((b) => b.text() === t)!
          .trigger('click')
    await press('Close the chat')
    await press('Remove')
    expect(now().sent).toEqual([])
    await press('Close and delete')
    expect(now().sent).toEqual([{ t: 'close' }])
  })
  it('the pinned bar opens a room, and is remembered', async () => {
    now().get(asDm())
    pin(true)
    expect([pinned.value, localStorage.getItem('talk-pinned')]).toEqual([true, '1'])
    const w = mount(TalkDock, { props: { talk, isDm: true, onTab: false }, attachTo: document.body })
    expect(w.find('.talk-room').exists()).toBe(false)
    await w.findAll('.talk-door')[1]!.trigger('click')
    await flushPromises()
    expect(w.find('.talk-room').exists()).toBe(true)
    expect(document.activeElement?.tagName).toBe('TEXTAREA')
    await w.find('.talk-fold').trigger('click')
    expect(w.find('.talk-room').exists()).toBe(false)
    w.unmount()
  })
})
