import { computed, onMounted, onUnmounted, reactive, ref, shallowRef } from 'vue'
import {
  GONE,
  KEPT,
  MAIN,
  PICTURE_GONE,
  PROTOCOL,
  type FromClient,
  type FromServer,
  type TalkMessage,
  type TalkState,
} from '../../shared/talk'
import { message } from './api'
import { useVoice } from './voice'
import { refuse, uploadPicture, type Uploaded } from './upload'

/** A picture to go with the next message. */
export interface Attached {
  file: File
  /** For showing it here. */
  preview: string
  /** The server has it. */
  sent?: Uploaded
}
const CLOSED: TalkState = { t: 'state', open: false, locked: false, rooms: [], room: null }
const REPLY = 10_000,
  QUICK = 4000,
  BEAT = 5000,
  OFFLINE = 'Not connected. Trying again.'

/** One live connection for the whole campaign page. Comes back by itself when the network does. */
export function useTalk(token: string) {
  const state = ref<TalkState>(CLOSED),
    online = ref(false),
    /** Why there will be no more tries, if so. */
    ended = ref(false),
    logs = reactive<Record<string, TalkMessage[]>>({}),
    seen = reactive<Record<string, number>>({}),
    /** The room on screen. Players are always in it; the DM looks wherever they like. */
    view = ref(MAIN),
    watching = ref(0),
    error = ref(''),
    /** Shown when the DM has moved you. */
    moved = ref(''),
    draft = ref(''),
    /** The message waiting to be heard, kept in case it wasn't. */
    pending = ref<{ key: string; text: string; frame: FromClient; picture?: Attached }>(),
    picture = shallowRef<Attached>(),
    /** How much of it has been sent, while it is being sent. */
    share = ref<number>(),
    /** Counts changes to anyone's name or avatar. */
    party = ref(0)
  let ws: WebSocket | undefined,
    tries = 0,
    stopped = false,
    /** Connected again with something still waiting. */
    again = false,
    retry = 0,
    beat = 0,
    late = 0,
    waiting = 0,
    calling: AbortController | undefined,
    beats = 0,
    over = (_: WebSocket, _code?: number) => {}
  const voice = useVoice((m) => {
    if (ws?.readyState !== WebSocket.OPEN) return false
    ws.send(JSON.stringify(m))
    return true
  })

  const last = (room: string) => logs[room]?.at(-1)?.id ?? 0
  const read = () => {
    if (watching.value && !document.hidden) seen[view.value] = last(view.value)
  }
  const unread = (room: string) =>
    (logs[room] ?? []).filter((m) => m.id > (seen[room] ?? 0) && m.key === undefined).length
  const total = computed(() => (state.value.open ? state.value.rooms.reduce((n, r) => n + unread(r.id), 0) : 0))
  const room = computed(() => state.value.rooms.find((r) => r.id === view.value))

  function heard(key: string | undefined) {
    if (!key || key !== pending.value?.key) return
    clearTimeout(waiting)
    pending.value = undefined
  }
  /** No answer means a dead connection. It is sent again, as the same message, on the next one. */
  function expect() {
    clearTimeout(waiting)
    waiting = setTimeout(hangUp, REPLY) as unknown as number
  }
  /** Gives back what couldn't be said, ahead of anything typed since. */
  function unsaid(why: string) {
    clearTimeout(waiting)
    error.value = why
    const p = pending.value
    if (p) {
      draft.value = [p.text, draft.value.trim()].filter(Boolean).join('\n')
      picture.value ??= p.picture
      if (why === PICTURE_GONE && p.picture) picture.value = { ...p.picture, sent: undefined }
    }
    pending.value = undefined
  }
  function receive(m: FromServer) {
    if (m.t === 'state') {
      const was = state.value.open
      state.value = m
      if (!m.open) {
        for (const k of Object.keys(logs)) delete logs[k]
        for (const k of Object.keys(seen)) delete seen[k]
        view.value = MAIN
        moved.value = ''
        // Those sent and not said went with the chat.
        if (picture.value) picture.value = { ...picture.value, sent: undefined }
        if (pending.value?.picture) pending.value.picture = { ...pending.value.picture, sent: undefined }
        if (pending.value) unsaid('The chat was closed.')
        else if (was) error.value = ''
      } else if (m.room) {
        view.value = m.room
        // Nothing from a room they have left stays behind.
        for (const k of Object.keys(logs)) if (k !== m.room) delete logs[k]
      } else if (!m.rooms.some((r) => r.id === view.value)) {
        view.value = MAIN
        read()
      }
      if (again && pending.value && ws) {
        ws.send(JSON.stringify(pending.value.frame))
        expect()
      }
      const fresh = again
      again = false
      voice.state(m.open, fresh)
    } else if (m.t === 'log') {
      logs[m.room] = m.messages
      for (const x of m.messages) heard(x.key)
      // What was already there when the page opened isn't news.
      seen[m.room] ??= m.messages.at(-1)?.id ?? 0
      read()
    } else if (m.t === 'msg') {
      const list = (logs[m.message.room] ??= [])
      if (!list.some((x) => x.id === m.message.id)) list.push(m.message)
      if (list.length > KEPT) list.splice(0, list.length - KEPT)
      heard(m.message.key)
      read()
    } else if (m.t === 'moved') {
      view.value = m.room
      error.value = ''
      moved.value = m.by === 'dm' ? m.room : ''
    } else if (m.t === 'gone') {
      const list = logs[m.room]
      if (list) logs[m.room] = list.filter((x) => x.id !== m.id)
    } else if (m.t === 'party') party.value++
    else if (m.t === 'ok') heard(m.key)
    else if (m.t === 'voice' || m.t === 'unvoice' || m.t === 'sig') voice.receive(m)
    else if (m.t === 'no') {
      if (m.key && m.key === pending.value?.key) unsaid(m.error)
      else error.value = m.error
    }
  }
  function connect() {
    if (stopped || ended.value) return
    clearTimeout(retry)
    const s = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/talk`, [PROTOCOL, token])
    ws = s
    let opened = false
    s.onopen = () => {
      opened = true
      tries = 0
      online.value = true
      again = true
      // A message that couldn't be sent is back in the box, and stays explained.
      if (error.value === OFFLINE) error.value = ''
    }
    s.onmessage = (e) => {
      if (s !== ws) return
      clearTimeout(late)
      late = 0
      if (e.data !== 'pong') receive(JSON.parse(e.data as string) as FromServer)
    }
    s.onclose = (e) => over(s, e.code)
    over = (x, code) => {
      if (x !== ws) return
      ws = undefined
      online.value = false
      clearTimeout(late)
      late = 0
      clearTimeout(waiting)
      voice.lost()
      if (code === GONE) {
        if (pending.value) unsaid('Your message may not have been sent.')
        ended.value = true
        state.value = CLOSED
        voice.end('')
        return
      }
      // A refused connection looks the same as no network, so tries grow further apart.
      const wait = Math.min(60_000, 1000 * 2 ** tries++) * (0.75 + Math.random() / 2)
      if (!stopped) retry = setTimeout(connect, opened ? Math.min(wait, 3000) : wait) as unknown as number
    }
  }
  function send(m: FromClient): boolean {
    if (ws?.readyState !== WebSocket.OPEN) {
      error.value = OFFLINE
      return false
    }
    error.value = ''
    ws.send(JSON.stringify(m))
    return true
  }
  async function attach(file: File) {
    // Its picture comes back here if it can't be said.
    if (pending.value) {
      error.value = 'Your last message is still being sent.'
      return
    }
    error.value = refuse(file)
    if (error.value || share.value !== undefined) return
    const preview = await new Promise<string>((done) => {
      const r = new FileReader()
      r.onload = () => done(r.result as string)
      r.onerror = () => done('')
      r.readAsDataURL(file)
    })
    if (!preview) error.value = 'This picture could not be read.'
    else if (share.value === undefined && !pending.value) picture.value = { file, preview }
  }
  /** Sends the picture ahead of its message. False if it has to be tried again. */
  async function upload(check: string): Promise<boolean> {
    const p = picture.value!
    share.value = 0
    const mine = (calling = new AbortController())
    error.value = ''
    try {
      const sent = await uploadPicture(p.file, token, (n) => (share.value = n), {
        to: 'POST /talk/images',
        check,
        signal: mine.signal,
      })
      picture.value = { ...p, sent }
      return true
    } catch (e) {
      if (!mine.signal.aborted) error.value = message(e)
      return false
    } finally {
      share.value = undefined
    }
  }
  function detach() {
    calling?.abort()
    picture.value = undefined
  }
  /** Says the draft, and its picture. Both stay until the server has them. */
  async function say(everywhere = false, check = '') {
    if ((!draft.value.trim() && !picture.value) || pending.value || share.value !== undefined) return
    if (picture.value && !picture.value.sent) {
      const room = view.value
      if (!(await upload(check)) || stopped) return
      if (!everywhere && room !== view.value) {
        error.value = 'You are in another room now. Nothing was sent.'
        return
      }
    }
    const text = draft.value.trim(),
      pic = picture.value,
      key = crypto.randomUUID(),
      what = { text, key, ...(pic && { picture: pic.sent!.id }) }
    const frame: FromClient = everywhere ? { t: 'all', ...what } : { t: 'say', room: view.value, ...what }
    if (!send(frame)) return
    moved.value = ''
    pending.value = { key, text, frame, ...(pic && { picture: pic }) }
    draft.value = ''
    picture.value = undefined
    expect()
  }
  function look(id: string) {
    if (state.value.room === null) view.value = id
    else if (id !== state.value.room) send({ t: 'go', room: id })
    read()
  }
  /** Each place showing the chat says so, so what is on screen counts as read. */
  function watch(on: boolean) {
    watching.value += on ? 1 : -1
    read()
  }
  // A dead connection may take a minute to say it has closed.
  function hangUp() {
    const s = ws
    s?.close()
    if (s) over(s)
  }
  // A dead connection can look alive for minutes, above all after a phone wakes up.
  function check() {
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send('ping')
      late ||= setTimeout(hangUp, voice.status.value === 'on' ? QUICK : REPLY) as unknown as number
    } else if (!ws) {
      tries = 0
      connect()
    }
  }
  const wake = () => {
    if (document.hidden) return
    check()
    read()
  }
  onMounted(() => {
    connect()
    // In voice, a move that can't be heard of must be noticed soon.
    beat = setInterval(
      () => ws && (++beats % 6 === 0 || voice.status.value === 'on') && check(),
      BEAT,
    ) as unknown as number
    document.addEventListener('visibilitychange', wake)
    addEventListener('online', wake)
  })
  onUnmounted(() => {
    stopped = true
    voice.leave()
    calling?.abort()
    for (const t of [retry, late, waiting]) clearTimeout(t)
    clearInterval(beat)
    ws?.close()
    document.removeEventListener('visibilitychange', wake)
    removeEventListener('online', wake)
  })
  return {
    state,
    online,
    ended,
    logs,
    view,
    room,
    error,
    moved,
    draft,
    pending,
    picture,
    share,
    party,
    total,
    unread,
    send,
    say,
    attach,
    detach,
    look,
    watch,
    voice,
  }
}
export type Talk = ReturnType<typeof useTalk>

let kept: string | null = null
try {
  kept = localStorage.getItem('talk-pinned')
} catch {
  /* private window */
}
export const pinned = ref(kept === '1')
export function pin(on: boolean) {
  pinned.value = on
  try {
    localStorage.setItem('talk-pinned', on ? '1' : '0')
  } catch {
    /* private window */
  }
}
