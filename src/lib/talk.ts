import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import {
  GONE,
  KEPT,
  MAIN,
  PROTOCOL,
  type FromClient,
  type FromServer,
  type TalkMessage,
  type TalkState,
} from '../../shared/talk'

const CLOSED: TalkState = { t: 'state', open: false, locked: false, rooms: [], room: null }
const REPLY = 10_000,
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
    pending = ref<{ key: string; text: string; frame: FromClient }>()
  let ws: WebSocket | undefined,
    tries = 0,
    stopped = false,
    /** Connected again with something still waiting. */
    again = false,
    retry = 0,
    beat = 0,
    late = 0,
    waiting = 0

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
    if (pending.value) draft.value = [pending.value.text, draft.value.trim()].filter(Boolean).join('\n')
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
      again = false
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
    } else if (m.t === 'ok') heard(m.key)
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
      if (e.data !== 'pong') receive(JSON.parse(e.data as string) as FromServer)
    }
    s.onclose = (e) => {
      if (s !== ws) return
      ws = undefined
      online.value = false
      clearTimeout(late)
      clearTimeout(waiting)
      if (e.code === GONE) {
        if (pending.value) unsaid('Your message may not have been sent.')
        ended.value = true
        state.value = CLOSED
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
  /** Says the draft. It stays until the server has it. */
  function say(everywhere = false) {
    const text = draft.value.trim()
    if (!text || pending.value) return
    const key = crypto.randomUUID()
    const frame: FromClient = everywhere ? { t: 'all', text, key } : { t: 'say', room: view.value, text, key }
    if (!send(frame)) return
    moved.value = ''
    pending.value = { key, text, frame }
    draft.value = ''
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
  const hangUp = () => ws?.close()
  // A dead connection can look alive for minutes, above all after a phone wakes up.
  function check() {
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send('ping')
      clearTimeout(late)
      late = setTimeout(hangUp, REPLY) as unknown as number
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
    beat = setInterval(() => ws && check(), 30_000) as unknown as number
    document.addEventListener('visibilitychange', wake)
    addEventListener('online', wake)
  })
  onUnmounted(() => {
    stopped = true
    for (const t of [retry, late, waiting]) clearTimeout(t)
    clearInterval(beat)
    ws?.close()
    document.removeEventListener('visibilitychange', wake)
    removeEventListener('online', wake)
  })
  return { state, online, ended, logs, view, room, error, moved, draft, pending, total, unread, send, say, look, watch }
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
