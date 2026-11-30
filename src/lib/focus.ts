import { nextTick } from 'vue'

/** After a move, the focus goes back to the button used, or to its pair when that one has reached the end. */
export async function refocusMove(id: string, dir: 'up' | 'down') {
  await nextTick()
  for (const d of [dir, dir === 'up' ? 'down' : 'up']) {
    const b = document.querySelector<HTMLButtonElement>(`[data-move="${id}:${d}"]`)
    if (b && !b.disabled) return b.focus()
  }
}
