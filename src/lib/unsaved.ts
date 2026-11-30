import { onUnmounted } from 'vue'
import { ask } from './ask'

const writers = new Set<() => boolean>()
/** Call in setup. While `dirty` says so, leaving asks first. */
export function trackUnsaved(dirty: () => boolean) {
  writers.add(dirty)
  onUnmounted(() => writers.delete(dirty))
}
export const unsaved = () => [...writers].some((dirty) => dirty())
/** Goes on at once when nothing is unsaved, or once they agree to leave it. */
export function leave(go: () => void) {
  if (!unsaved()) return go()
  void ask(
    'Leave without saving? Your writing stays on this device for 7 days, so you can come back to it.',
    'Leave',
  ).then((ok) => ok && go())
}
