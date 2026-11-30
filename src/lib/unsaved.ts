import { onUnmounted } from 'vue'

const writers = new Set<() => boolean>()
/** Call in setup. While `dirty` says so, leaving asks first. */
export function trackUnsaved(dirty: () => boolean) {
  writers.add(dirty)
  onUnmounted(() => writers.delete(dirty))
}
export const unsaved = () => [...writers].some((dirty) => dirty())
export const mayLeave = () =>
  !unsaved() ||
  confirm('Leave without saving? Your writing stays on this device for 7 days, so you can come back to it.')
