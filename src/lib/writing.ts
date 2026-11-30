import { onMounted, onUnmounted, ref, watch } from 'vue'
import { clearDraft, draftKey, readDraft, writeDraft, type Draft } from './draft'
import { ask } from './ask'
import { trackUnsaved } from './unsaved'
import type { Doc } from '../../shared/richtext'

export interface Writing {
  title: string
  doc: Doc
  /** What it is based on. 0 for something new. */
  version: number
  extra?: Record<string, string>
}
/** One open piece of writing: kept on this device until saved, offered back later, and never left by accident. */
export function useWriting(token: string) {
  const form = ref<Writing | null>(null),
    /** Earlier writing to restore or discard before going on. */
    found = ref<Draft | null>(null)
  let key = '',
    before = '',
    timer: ReturnType<typeof setTimeout> | undefined
  const now = (f: Writing) => JSON.stringify([f.title, f.doc, f.extra])
  const dirty = () => !!form.value && now(form.value) !== before
  function keep() {
    clearTimeout(timer)
    timer = undefined
    if (form.value && dirty()) writeDraft(key, { ...form.value, at: Date.now() })
  }
  watch(
    form,
    () => {
      if (form.value && dirty()) timer ??= setTimeout(keep, 500)
    },
    { deep: true },
  )
  async function start(place: string, base: Writing) {
    const k = await draftKey(token, place)
    key = k
    before = now(base)
    const d = readDraft(k)
    found.value = d && now(d) !== before ? d : null
    form.value = { ...base }
  }
  function restore() {
    const { title, doc, version, extra } = found.value!
    form.value = { title, doc, version, ...(extra && { extra }) }
    found.value = null
  }
  function discard() {
    clearDraft(key)
    found.value = null
  }
  /** Saved. */
  function done() {
    clearTimeout(timer)
    timer = undefined
    clearDraft(key)
    form.value = null
    found.value = null
  }
  async function cancel() {
    if (found.value) {
      form.value = found.value = null // the earlier writing stays for next time
      return
    }
    if (!dirty() || (await ask('Discard what you wrote?', 'Discard'))) done()
  }
  trackUnsaved(dirty)
  onMounted(() => {
    addEventListener('pagehide', keep)
    document.addEventListener('visibilitychange', keep)
  })
  onUnmounted(() => {
    keep()
    removeEventListener('pagehide', keep)
    document.removeEventListener('visibilitychange', keep)
  })
  return { form, found, start, restore, discard, done, cancel }
}
