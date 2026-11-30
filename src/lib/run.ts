import { ref } from 'vue'
import { message } from './api'

type Sent = { sent?: number; failed?: number; note?: string } | void
/** Runs one save at a time, and says what happened. */
export function useRun(after: () => void) {
  const busy = ref(false),
    error = ref(''),
    notice = ref('')
  async function run(fn: () => Promise<Sent>) {
    if (busy.value) return
    busy.value = true
    error.value = ''
    notice.value = ''
    try {
      const r = await fn()
      if (r?.note) notice.value = r.note
      else if (r?.sent !== undefined)
        notice.value = `Emailed ${r.sent}${r.failed ? `; ${r.failed} could not be sent` : ''}.`
      after()
    } catch (e) {
      error.value = message(e)
    } finally {
      busy.value = false
    }
  }
  return { busy, error, notice, run }
}
