import { ref, watchEffect } from 'vue'
import { isTheme, type Theme } from '../../shared/themes'

const KEY = 'realm'
let last: string | null = null
try {
  last = localStorage.getItem(KEY)
} catch {
  /* private window */
}
/** The look of the page. Null until it is known, so the wrong paintings aren't downloaded. */
export const theme = ref<Theme | null>(null)
watchEffect(() => {
  if (theme.value) document.documentElement.dataset.realm = theme.value
  else delete document.documentElement.dataset.realm
})
/** A game's own look, remembered on this device so the next visit starts with it. */
export function setTheme(t: Theme) {
  theme.value = t
  try {
    localStorage.setItem(KEY, t)
  } catch {
    /* private window */
  }
}
/** For pages that belong to no game, and for a game whose look isn't known yet. */
export function startTheme(inGame: boolean) {
  theme.value = !inGame ? 'road' : (theme.value ?? (isTheme(last) ? last : null))
}

const files = import.meta.glob<string>('../art/**/*.webp', { eager: true, query: '?url', import: 'default' })
/** A painting in this look, or in the default where a look has none of its own. */
export function art(name: string, t: Theme | null = theme.value): string {
  return files[`../art/${t}/${name}.webp`] ?? files[`../art/${name}.webp`]!
}
/** The painting for a month, 0 to 11. */
export const monthArt = (m: number) => art(`m${m + 1}`)
