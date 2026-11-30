import { ref } from 'vue'

/** The question on screen. Browsers may hide their own confirm(), and then answer it with no. */
export const asking = ref<{ text: string; yes: string; answer: (ok: boolean) => void } | null>(null)
export function ask(text: string, yes: string): Promise<boolean> {
  asking.value?.answer(false)
  return new Promise((done) => {
    asking.value = {
      text,
      yes,
      answer(ok) {
        asking.value = null
        done(ok)
      },
    }
  })
}
