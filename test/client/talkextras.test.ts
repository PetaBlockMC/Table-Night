import { flushPromises, mount } from '@vue/test-utils'
import { computed, nextTick, reactive, ref, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const request = vi.hoisted(() => vi.fn())
const upload = vi.hoisted(() => vi.fn())
vi.mock('../../src/lib/api', async (o) => ({ ...(await o<object>()), api: request }))
vi.mock('../../src/lib/upload', async (o) => ({ ...(await o<object>()), uploadPicture: upload }))
vi.mock('../../src/components/TurnstileBox.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      props: ['modelValue', 'action'],
      emits: ['update:modelValue'],
      setup(p, { emit, expose }) {
        expose({ reset: () => emit('update:modelValue', '') })
        return () =>
          h('button', { type: 'button', class: 'check', onClick: () => emit('update:modelValue', 'human') }, p.action)
      },
    }),
  }
})
import AvatarPanel from '../../src/components/AvatarPanel.vue'
import PartyFace from '../../src/components/PartyFace.vue'
import TalkDesk from '../../src/components/TalkDesk.vue'
import TalkRoom from '../../src/components/TalkRoom.vue'
import VideoCard from '../../src/components/VideoCard.vue'
import { asking } from '../../src/lib/ask'
import { useTalk, type Talk } from '../../src/lib/talk'
import { PICTURE_GONE, type FromServer, type TalkMessage } from '../../shared/talk'

class Socket {
  static OPEN = 1
  static last: Socket
  readyState = 1
  sent: any[] = []
  onopen?: () => void
  onmessage?: (e: { data: string }) => void
  onclose?: (e: { code: number }) => void
  constructor() {
    Socket.last = this
  }
  send(s: string) {
    if (s !== 'ping') this.sent.push(JSON.parse(s))
  }
  close() {
    this.onclose?.({ code: 1000 })
  }
}
const get = async (...ms: FromServer[]) => {
  for (const m of ms) Socket.last.onmessage?.({ data: JSON.stringify(m) })
  await flushPromises()
}
const rooms = [
  { id: 'main', name: 'The table', open: true, here: [] },
  { id: 'crypt', name: 'Crypt', open: true, here: [] },
]
const members = [
  { id: 'd', name: 'Dee', isDm: true },
  { id: 'p', name: 'Pip', isDm: false, avatar: 'a'.repeat(32) },
]
const msg = (o: Partial<TalkMessage> = {}): TalkMessage => ({
  id: 1,
  room: 'main',
  from: 'p',
  name: 'Pip',
  dm: false,
  all: false,
  text: 'hello',
  at: 0,
  ...o,
})
const file = (type = 'image/png') => new File(['x'], 'map.png', { type })
let talk: Talk
async function room(isDm = false, log: TalkMessage[] = []) {
  const w = mount(
    {
      components: { TalkRoom },
      setup() {
        talk = useTalk('t'.repeat(32))
        return { talk, isDm, members }
      },
      template: '<TalkRoom :talk="talk" :is-dm="isDm" :members="members" />',
    },
    { attachTo: document.body },
  )
  Socket.last.onopen!()
  await get(
    { t: 'state', open: true, locked: false, rooms, room: isDm ? null : 'main' },
    { t: 'log', room: 'main', messages: log },
  )
  return w
}
const drops = (files: File[]) => ({ dataTransfer: { types: ['Files'], files } })
const until = (fn: () => void) => vi.waitFor(fn)
let mounted: { unmount(): void }[] = []
const keep = <T extends { unmount(): void }>(w: T) => {
  mounted.push(w)
  return w
}
beforeEach(() => {
  vi.stubGlobal('WebSocket', Socket)
  request.mockReset()
  upload.mockReset()
  upload.mockResolvedValue({ id: 'q'.repeat(32), width: 40, height: 20 })
  HTMLDialogElement.prototype.showModal ??= function () {}
  asking.value = null
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  vi.unstubAllGlobals()
})
const sendButton = (w: any) => w.findAll('button').find((b: any) => b.text() === 'Send')!

describe('messages', () => {
  it('show formatting as elements, and html as text', async () => {
    const w = keep(await room(false, [msg({ text: '**hi** <img src=x onerror=alert(1)> https://a.test' })]))
    expect(w.get('.talk-text strong').text()).toBe('hi')
    expect(w.find('.talk-text img').exists()).toBe(false)
    expect(w.get('.talk-text a').attributes()).toMatchObject({
      href: 'https://a.test',
      rel: 'noopener noreferrer nofollow',
    })
  })
  it('show faces once for several in a row, and large emojis', async () => {
    const w = keep(await room(false, [msg(), msg({ id: 2, text: '🐉' })]))
    expect(w.findAll('.talk-said .face')).toHaveLength(1)
    expect(w.get('.talk-said .face img').attributes('src')).toBe(`/i/${'a'.repeat(32)}`)
    expect(w.findAll('.talk-text.big')).toHaveLength(1)
  })
  it('offer deleting your own, or any to the DM', async () => {
    const log = [msg(), msg({ id: 2, from: 'me', key: 'k' }), msg({ id: 3, from: 'd', dm: true })]
    const w = keep(await room(false, log))
    expect(w.findAll('.talk-delete')).toHaveLength(1)
    await w.get('.talk-delete').trigger('click')
    expect(Socket.last.sent).toEqual([])
    asking.value!.answer(true)
    await flushPromises()
    expect(Socket.last.sent).toEqual([{ t: 'del', room: 'main', id: 2 }])
    await get({ t: 'gone', room: 'main', id: 2 })
    expect(w.findAll('.talk-said')).toHaveLength(2)
    expect(keep(await room(true, log)).findAll('.talk-delete')).toHaveLength(3)
  })
  it('say where a picture was removed', async () => {
    const picture = { id: 'q'.repeat(32), width: 40, height: 20 }
    const w = keep(await room(false, [msg({ text: '', picture })]))
    expect(w.get('.talk-picture img').attributes()).toMatchObject({
      width: '40',
      alt: 'Picture from Pip',
      loading: 'lazy',
    })
  })
})
describe('YouTube', () => {
  it('is left alone until someone presses play', async () => {
    const w = keep(await room(false, [msg({ text: 'https://youtu.be/dQw4w9WgXcQ?t=5' })]))
    expect(w.find('iframe').exists()).toBe(false)
    expect(w.html()).not.toMatch(/ytimg|nocookie/)
    await w.get('.video-play').trigger('click')
    expect(w.get('iframe').attributes()).toMatchObject({
      src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&start=5',
      referrerpolicy: 'strict-origin',
    })
    // Still playing when others talk.
    const frame = w.get('iframe').element
    await get({ t: 'msg', message: msg({ id: 2 }) })
    expect(w.get('iframe').element).toBe(frame)
  })
  it('can be closed again', async () => {
    const w = keep(mount(VideoCard, { props: { video: { id: 'x'.repeat(11), start: 0 } } }))
    await w.get('.video-play').trigger('click')
    await w
      .findAll('button')
      .find((b) => b.text() === 'Close video')!
      .trigger('click')
    expect(w.find('iframe').exists()).toBe(false)
  })
})
describe('sending a picture', () => {
  it.each(['paste', 'drop'])('by %s: previewed, checked, sent, then said', async (how) => {
    const w = keep(await room())
    if (how === 'drop') await w.get('.talk-room').trigger('drop', drops([file()]))
    else await w.get('textarea').trigger('paste', { clipboardData: { files: [file()], types: ['Files', 'text/html'] } })
    await until(() => expect(w.find('.talk-attached img').exists()).toBe(true))
    expect(w.get('.talk-attached img').attributes('src')).toMatch(/^data:image\/png/)
    expect(sendButton(w).attributes('disabled')).toBeDefined()
    await w.get('.check').trigger('click')
    await w.get('form.talk-say').trigger('submit')
    await flushPromises()
    expect(upload.mock.calls[0]![3]).toMatchObject({ to: 'POST /talk/images', check: 'human' })
    expect(Socket.last.sent).toMatchObject([{ t: 'say', room: 'main', text: '', picture: 'q'.repeat(32) }])
    expect(w.find('.talk-attached').exists()).toBe(false)
  })
  it.each([[[]], [[file()]]])('leaves pasted words alone, even with a picture of them', async (files) => {
    const w = keep(await room()),
      e = new Event('paste', { cancelable: true, bubbles: true })
    w.get('textarea').element.dispatchEvent(
      Object.assign(e, { clipboardData: { files, types: ['text/plain', 'Files'] } }),
    )
    expect(e.defaultPrevented).toBe(false)
  })
  it('refuses other files', async () => {
    const w = keep(await room())
    await w.get('.talk-room').trigger('drop', drops([file('application/pdf')]))
    await until(() => expect(w.text()).toContain('Use a JPEG, PNG or WebP picture.'))
  })
  it('keeps it, and asks for a new check, when sending fails', async () => {
    const w = keep(await room())
    await w.get('textarea').setValue('look')
    await w.get('.talk-room').trigger('drop', drops([file()]))
    await until(() => expect(w.find('.check').exists()).toBe(true))
    upload.mockRejectedValueOnce(new Error('That is 15 pictures today.'))
    await w.get('.check').trigger('click')
    await w.get('form.talk-say').trigger('submit')
    await flushPromises()
    expect(w.text()).toContain('That is 15')
    expect(w.get('textarea').element.value).toBe('look')
    expect(sendButton(w).attributes('disabled')).toBeDefined()
    expect(Socket.last.sent).toEqual([])
  })
  it('is not said in a room they were moved to meanwhile, and need not be sent again', async () => {
    const w = keep(await room())
    await w.get('.talk-room').trigger('drop', drops([file()]))
    await until(() => expect(w.find('.check').exists()).toBe(true))
    let done: (u: unknown) => void = () => {}
    upload.mockReturnValueOnce(new Promise((f) => (done = f)))
    await w.get('.check').trigger('click')
    await w.get('form.talk-say').trigger('submit')
    await get({ t: 'moved', room: 'crypt', by: 'dm' }, { t: 'state', open: true, locked: false, rooms, room: 'crypt' })
    done({ id: 'q'.repeat(32), width: 1, height: 1 })
    await flushPromises()
    expect(Socket.last.sent).toEqual([])
    expect(w.text()).toContain('Nothing was sent')
    await w.get('form.talk-say').trigger('submit')
    await flushPromises()
    expect([upload.mock.calls.length, Socket.last.sent]).toMatchObject([1, [{ room: 'crypt' }]])
  })
  it('comes back if the server refuses the message, to be sent again if it is gone', async () => {
    const w = keep(await room())
    await w.get('.talk-room').trigger('drop', drops([file()]))
    await until(() => expect(w.find('.check').exists()).toBe(true))
    await w.get('.check').trigger('click')
    await w.get('form.talk-say').trigger('submit')
    await flushPromises()
    await get({ t: 'no', error: 'Slow down a little.', key: Socket.last.sent[0].key })
    expect(talk.picture.value?.sent).toBeTruthy()
    await w.get('form.talk-say').trigger('submit')
    await flushPromises()
    await get({ t: 'no', error: PICTURE_GONE, key: Socket.last.sent[1].key })
    expect([!!talk.picture.value, talk.picture.value?.sent]).toEqual([true, undefined])
  })
})
describe('the review', () => {
  const attached = async (w: any) => {
    await w.get('.talk-room').trigger('drop', drops([file()]))
    await until(() => expect(w.find('.check').exists()).toBe(true))
    await w.get('.check').trigger('click')
  }
  it('a waiting message keeps its own picture', async () => {
    const w = keep(await room())
    await attached(w)
    await w.get('form.talk-say').trigger('submit')
    await flushPromises()
    const mine = talk.pending.value!.picture
    await w.get('.talk-room').trigger('drop', drops([file()]))
    await flushPromises()
    await get({ t: 'no', error: 'Slow down a little.', key: Socket.last.sent[0].key })
    expect(talk.picture.value).toBe(mine)
  })
  it('an upload can be called off', async () => {
    const w = keep(await room())
    await attached(w)
    let signal: AbortSignal
    upload.mockImplementationOnce(
      (_f, _t, _p, o) =>
        new Promise((_ok, no) => {
          signal = o.signal
          signal.addEventListener('abort', () => no(new Error('off')))
        }),
    )
    await w.get('form.talk-say').trigger('submit')
    await w.get('[aria-label="Remove picture"]').trigger('click')
    await flushPromises()
    expect([signal!.aborted, talk.picture.value, talk.share.value, talk.error.value]).toEqual([
      true,
      undefined,
      undefined,
      '',
    ])
  })
  it('a used check is not used again', async () => {
    const w = keep(await room())
    await attached(w)
    upload.mockImplementationOnce(async () => {
      Socket.last.readyState = 3
      return { id: 'q'.repeat(32), width: 1, height: 1 }
    })
    await w.get('form.talk-say').trigger('submit')
    await flushPromises()
    Socket.last.readyState = 1
    await w.get('.talk-room').trigger('drop', drops([file()]))
    await until(() => expect(w.find('.check').exists()).toBe(true))
    expect(sendButton(w).attributes('disabled')).toBeDefined()
  })
  it('deleting the last message leaves a reader where they are', async () => {
    const w = keep(await room(false, [msg({ key: 'k' }), msg({ id: 2 })])),
      log = w.get('.talk-log').element as HTMLElement,
      to = vi.fn()
    log.scrollTo = to as never
    await get({ t: 'gone', room: 'main', id: 2 })
    await nextTick()
    expect(to).not.toHaveBeenCalled()
  })
  it('escape on an enlarged picture stays there', async () => {
    const w = keep(await room(false, [msg({ picture: { id: 'q'.repeat(32), width: 4, height: 2 } })])),
      heard = vi.fn()
    document.body.addEventListener('keydown', heard)
    await w.get('.talk-picture').trigger('click')
    await w.get('.talk-large').trigger('keydown', { key: 'Escape' })
    expect(heard).not.toHaveBeenCalled()
    expect(w.get('.talk-picture img').attributes('alt')).toBe('Picture from Pip')
    document.body.removeEventListener('keydown', heard)
  })
  it('quoting keeps the cursor with its word', async () => {
    const w = keep(await room()),
      box = w.get('textarea').element
    await w.get('textarea').setValue('hello')
    box.setSelectionRange(5, 5)
    await w.get('[aria-label=Quote]').trigger('click')
    await flushPromises()
    expect([box.value, box.selectionStart]).toEqual(['> hello', 7])
  })
})
describe('writing', () => {
  it('wraps what is chosen, by button or keyboard', async () => {
    const w = keep(await room()),
      box = w.get('textarea').element
    await w.get('textarea').setValue('a bold word')
    box.setSelectionRange(2, 6)
    await w.get('[aria-label=Bold]').trigger('click')
    await nextTick()
    expect(box.value).toBe('a **bold** word')
    await w.get('textarea').trigger('keydown', { key: 'i', ctrlKey: true })
    await nextTick()
    expect(box.value).toBe('a ***bold*** word')
    await w.get('[aria-label=Quote]').trigger('click')
    await nextTick()
    expect(box.value).toBe('> a ***bold*** word')
  })
  it('puts an emoji in at the cursor', async () => {
    const w = keep(await room()),
      box = w.get('textarea').element
    await w.get('textarea').setValue('ab')
    box.setSelectionRange(1, 1)
    await w.get('[aria-label=Emoji]').trigger('click')
    await until(() => expect(w.find('.emojis').exists()).toBe(true))
    await w.get('.emojis input').setValue('dragon')
    await w.get('.emoji-list button').trigger('click')
    await flushPromises()
    expect(box.value).toBe('a🐉b')
    expect(w.find('.emojis').exists()).toBe(false)
  })
})
describe('the DM', () => {
  it('clears a room or every room, once asked', async () => {
    const sent: any[] = []
    const t = {
      state: ref({ rooms, places: {}, online: [], open: true }),
      view: ref('crypt'),
      room: computed(() => rooms[1]),
      online: ref(true),
      logs: reactive({}),
      picture: shallowRef(),
      send: (m: any) => sent.push(m),
    } as unknown as Talk
    const w = keep(mount(TalkDesk, { props: { talk: t, members } }))
    const press = async (text: string, ok: boolean) => {
      await w
        .findAll('button')
        .find((b) => (b.attributes('aria-label') ?? b.text()) === text)!
        .trigger('click')
      asking.value!.answer(ok)
      await flushPromises()
    }
    await press('Clear Crypt', false)
    expect(sent).toEqual([])
    await press('Clear Crypt', true)
    await press('Clear all messages', true)
    expect(sent).toEqual([{ t: 'clear', room: 'crypt' }, { t: 'clear' }])
  })
})
describe('avatars', () => {
  it('fall back to a letter', async () => {
    const w = keep(mount(PartyFace, { props: { id: 'x', name: ' éowyn' } }))
    expect(w.text()).toBe('É')
  })
  it('are chosen, checked and saved', async () => {
    const w = keep(mount(AvatarPanel, { props: { me: members[1]!, token: 't' } }))
    await w.get('section').trigger('drop', drops([file()]))
    await until(() => expect(w.find('form').exists()).toBe(true))
    expect(w.get('form .btn').attributes('disabled')).toBeDefined()
    await w.get('.check').trigger('click')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(upload.mock.calls[0]![3]).toEqual({ to: 'PUT /avatar', check: 'human' })
    expect(w.emitted('refresh')).toHaveLength(1)
  })
  it('can be removed', async () => {
    const w = keep(mount(AvatarPanel, { props: { me: members[1]!, token: 't' } }))
    await w
      .findAll('button')
      .find((b) => b.text() === 'Remove')!
      .trigger('click')
    await flushPromises()
    expect(request).toHaveBeenCalledWith('DELETE', '/avatar', 't')
  })
})
