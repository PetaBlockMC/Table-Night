import { ref } from 'vue'
import type { Change } from '../../shared/patterns'
import type { State } from '../../shared/types'
import { ApiError, api, message } from './api'

/**
 * The calendar as one person sees it. Edits show at once, collect here, and are saved in order.
 * `request` is passed in so tests can stand in for the server.
 */
export function useAvailability(token: string, request: typeof api = api) {
  const state = ref<State>(),
    error = ref('')
  const save = ref<'saved' | 'saving' | 'failed'>('saved'),
    saveError = ref('')
  const undoStack = ref<Change[]>([])
  let pending: Change = {},
    timer: ReturnType<typeof setTimeout> | undefined
  let flushing: Promise<void> | null = null
  let edits = 0,
    asked = 0,
    shown = 0,
    inStroke = false

  async function flush(keepalive = false) {
    clearTimeout(timer)
    if (flushing) {
      await flushing
      if (save.value === 'failed') return
    }
    if (!Object.keys(pending).length) return
    const sending = pending
    pending = {}
    save.value = 'saving'
    flushing = request<void>('PUT', '/availability', token, { changes: sending }, keepalive)
      .then(() => {
        save.value = Object.keys(pending).length ? 'saving' : 'saved'
      })
      .catch((e) => {
        pending = { ...sending, ...pending }
        save.value = 'failed'
        saveError.value = message(e)
      })
      .finally(() => {
        flushing = null
      })
    await flushing
  }

  function write(c: Change, history: 'new' | 'join' | 'none') {
    const s = state.value
    if (!s || !Object.keys(c).length) return false
    const marks = (s.availability[s.me.id] ??= {}),
      inverse: Change = {}
    for (const [d, st] of Object.entries(c)) {
      inverse[d] = marks[d] ?? null
      if (st) marks[d] = st
      else delete marks[d]
    }
    const top = undoStack.value.at(-1)
    // Within a stroke, what a night held before the stroke is what undo should bring back.
    if (history === 'join' && top) undoStack.value = [...undoStack.value.slice(0, -1), { ...inverse, ...top }]
    else if (history !== 'none') undoStack.value = [...undoStack.value.slice(-49), inverse]
    Object.assign(pending, c)
    edits++
    save.value = 'saving'
    clearTimeout(timer)
    timer = setTimeout(() => void flush(), 600)
    return true
  }
  function apply(c: Change) {
    inStroke = false
    write(c, 'new')
  }
  /** One drag across many nights is one step to undo. `begins` marks the first night of a drag. */
  function paint(c: Change, begins: boolean) {
    if (begins) inStroke = false
    if (write(c, inStroke ? 'join' : 'new')) inStroke = true
  }
  function undo() {
    inStroke = false
    const u = undoStack.value.pop()
    if (u) write(u, 'none')
  }

  async function load() {
    const mine = ++asked
    await flush()
    const before = edits
    try {
      const s = await request<State>('GET', '/state', token)
      // A slow reply must not replace a newer one that already arrived.
      if (mine < shown) return
      shown = mine
      if (state.value && state.value.campaign.year !== s.campaign.year) forgetOtherYears(s.campaign.year)
      // Never let a refresh hide answers that are still unsaved.
      const marks = (s.availability[s.me.id] ??= {})
      for (const [d, st] of Object.entries(pending)) {
        if (st) marks[d] = st
        else delete marks[d]
      }
      if (edits !== before && state.value?.campaign.year === s.campaign.year)
        s.availability[s.me.id] = state.value.availability[s.me.id] ?? {}
      state.value = s
      error.value = ''
    } catch (e) {
      if (!state.value || (e instanceof ApiError && e.status === 401)) error.value = message(e)
    }
  }
  /** The DM moved the calendar: unsaved answers for the old year can no longer be saved or undone. */
  function forgetOtherYears(year: number) {
    pending = Object.fromEntries(Object.entries(pending).filter(([d]) => d.startsWith(`${year}-`)))
    undoStack.value = []
    if (!Object.keys(pending).length && !flushing) save.value = 'saved'
  }
  return { state, error, save, saveError, undoStack, flush, apply, paint, undo, load }
}
