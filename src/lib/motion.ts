import { ref, watchEffect } from 'vue'
const wants = matchMedia('(prefers-reduced-motion: reduce)')
let saved: string | null = null
try {
  saved = localStorage.getItem('still')
} catch {
  /* private window */
}
/** True when the paintings should hold still. A saved choice wins over the system setting. */
export const still = ref(saved ? saved === '1' : wants.matches)
wants.addEventListener('change', () => {
  if (!saved) still.value = wants.matches
})
watchEffect(() => document.documentElement.classList.toggle('still', still.value))
export function toggleStill() {
  still.value = !still.value
  saved = still.value ? '1' : '0'
  try {
    localStorage.setItem('still', saved)
  } catch {
    /* private window */
  }
}
