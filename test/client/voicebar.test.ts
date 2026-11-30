import { mount } from '@vue/test-utils'
import { computed, nextTick, reactive, ref, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TalkDock from '../../src/components/TalkDock.vue'
import VoiceBar from '../../src/components/VoiceBar.vue'

const members = [
  { id: 'd', name: 'Dee', isDm: true },
  { id: 'p', name: 'Pip', isDm: false },
  { id: 'm', name: 'Mo', isDm: false },
]
let t: any
const button = (w: any, text: string) => w.findAll('button').find((b: any) => b.text() === text)
const bar = (isDm = false) =>
  mount(VoiceBar, { props: { talk: t, isDm, members, me: isDm ? 'd' : 'p' }, global: { stubs: { PassImage: true } } })
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  const state = ref<any>({
    open: true,
    calls: true,
    room: 'main',
    rooms: [
      { id: 'main', name: 'The table', open: true, here: [], voice: [{ id: 'm', dm: false, muted: true }] },
      { id: 'crypt', name: 'Crypt', open: false, here: [], voice: [] },
    ],
  })
  const view = ref('main')
  t = {
    state,
    view,
    room: computed(() => state.value.rooms.find((r: any) => r.id === view.value)),
    online: ref(true),
    unread: () => 0,
    voice: {
      status: ref('off'),
      muted: ref(true),
      mic: ref(true),
      room: ref('main'),
      aloud: ref(false),
      callers: shallowRef([]),
      reached: reactive(new Set()),
      speaking: reactive(new Set()),
      volumes: reactive({}),
      note: ref(''),
      silent: ref(false),
      tunable: true,
      ...Object.fromEntries(
        ['join', 'leave', 'toggle', 'volume', 'unsilence', 'stand', 'shout'].map((x) => [x, vi.fn()]),
      ),
    },
  }
})
const inVoice = async () => {
  t.voice.status.value = 'on'
  t.voice.callers.value = [
    { id: 'x', member: 'm', dm: false, muted: true, send: true, hear: true },
    { id: 'y', member: 'd', dm: true, muted: true, send: false, hear: false },
  ]
  await nextTick()
}

describe('the voice bar', () => {
  it('is not there when the site has no voice', () => {
    t.state.value.calls = false
    expect(bar().text()).toBe('')
  })
  it('shows who is in voice, and joins', async () => {
    const w = bar()
    expect(w.findAll('li').map((x) => x.text())).toEqual([expect.stringContaining('Mo, muted')])
    await button(w, 'Join voice').trigger('click')
    expect(t.voice.join).toHaveBeenCalledWith(undefined, 'p')
    const dm = bar(true)
    t.view.value = 'crypt'
    await nextTick()
    await button(dm, 'Join voice').trigger('click')
    expect(t.voice.join).toHaveBeenCalledWith('crypt', 'dm:d')
  })
  it('mutes, turns people down, and leaves', async () => {
    const w = bar()
    await inVoice()
    await button(w, 'Unmute').trigger('click')
    expect(t.voice.toggle).toHaveBeenCalled()
    await button(w, 'Volume').trigger('click')
    // Only those who can be heard.
    expect(w.findAll('input[type=range]')).toHaveLength(1)
    await w.find('input[type=range]').setValue('0.5')
    expect(t.voice.volume).toHaveBeenCalledWith('m', 0.5)
    await button(w, 'Leave voice').trigger('click')
    expect(t.voice.leave).toHaveBeenCalled()
  })
  it('gives the DM their rooms, and players none of it', async () => {
    const w = bar(true),
      p = bar()
    await inVoice()
    expect(button(w, 'Talk here')).toBeUndefined()
    t.view.value = 'crypt'
    await nextTick()
    await button(w, 'Talk here').trigger('click')
    expect(t.voice.stand).toHaveBeenCalledWith('crypt')
    expect(w.text()).toContain('Your voice: The table')
    await button(w, 'Speak to all').trigger('click')
    expect(t.voice.shout).toHaveBeenCalledWith(true)
    expect([button(p, 'Talk here'), button(p, 'Speak to all')]).toEqual([undefined, undefined])
  })
  it('says when the DM speaks from another room', async () => {
    const w = bar()
    await inVoice()
    expect(w.text()).not.toContain('every room')
    t.voice.callers.value = [{ id: 'y', member: 'd', dm: true, muted: false, send: false, hear: true }]
    await nextTick()
    expect(w.text()).toContain('Dee can speak to every room')
  })
})
describe('the dock', () => {
  it('says what voice has to say, until it is read', async () => {
    const w = mount(TalkDock, { props: { talk: t, isDm: false, onTab: false, members, me: 'p' } })
    t.voice.note.value = 'Your microphone stopped.'
    await nextTick()
    expect(w.find('[role=status]').text()).toContain('stopped')
    await button(w, 'OK').trigger('click')
    expect(w.find('[role=status]').exists()).toBe(false)
  })
  it('can mute while connecting again, if there is a microphone', async () => {
    const w = mount(TalkDock, { props: { talk: t, isDm: false, onTab: false, members, me: 'p' } })
    t.voice.status.value = 'joining'
    await nextTick()
    expect(button(w, 'Unmute').attributes('disabled')).toBeUndefined()
    t.voice.mic.value = false
    await nextTick()
    expect(button(w, 'Unmute').attributes('disabled')).toBeDefined()
  })
  it('keeps mute and leave at hand', async () => {
    const w = mount(TalkDock, { props: { talk: t, isDm: false, onTab: false, members, me: 'p' } })
    expect(button(w, 'Leave')).toBeUndefined()
    await inVoice()
    await button(w, 'Unmute').trigger('click')
    expect(t.voice.toggle).toHaveBeenCalled()
    await button(w, 'Leave').trigger('click')
    expect(t.voice.leave).toHaveBeenCalled()
  })
})
