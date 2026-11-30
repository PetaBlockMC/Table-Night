<script lang="ts">
interface Api {
  render(el: HTMLElement, o: Record<string, unknown>): string
  reset(id: string): void
  remove(id: string): void
}
declare global {
  interface Window {
    turnstile?: Api
  }
}
const SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
let loading: Promise<Api> | null = null
/** Loaded only where a check is shown: create, join, and an opened chat. */
function load(): Promise<Api> {
  return (loading ??= new Promise<Api>((resolve, reject) => {
    const s = document.createElement('script')
    const fail = () => {
      loading = null
      s.remove()
      reject(new Error('blocked'))
    }
    s.src = SRC
    s.async = true
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : fail())
    s.onerror = fail
    document.head.appendChild(s)
  }))
}
</script>
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { TURNSTILE_SITEKEY } from '../lib/turnstile'
const props = defineProps<{ action: string; quiet?: boolean }>()
const token = defineModel<string>({ required: true })
const box = ref<HTMLElement>(),
  failed = ref(false)
let id: string | undefined,
  gone = false
onMounted(async () => {
  try {
    const t = await load()
    if (gone || !box.value) return
    id = t.render(box.value, {
      sitekey: TURNSTILE_SITEKEY,
      action: props.action,
      size: 'flexible',
      ...(props.quiet && { appearance: 'interaction-only' }),
      callback: (x: string) => {
        token.value = x
        failed.value = false
      },
      'expired-callback': () => {
        token.value = ''
      },
      'timeout-callback': () => {
        token.value = ''
      },
      'error-callback': () => {
        token.value = ''
        failed.value = true
      },
    })
  } catch {
    failed.value = true
  }
})
onBeforeUnmount(() => {
  gone = true
  if (id) window.turnstile?.remove(id)
})
/** Tokens work once, so every failed submit needs a fresh one. */
defineExpose({
  reset() {
    token.value = ''
    if (id) window.turnstile?.reset(id)
  },
})
</script>
<template>
  <div>
    <div ref="box" :class="!quiet && 'min-h-[65px]'" />
    <p v-if="failed" role="alert" class="text-sm">
      The bot check couldn't load. Allow challenges.cloudflare.com in any content blocker, then reload.
    </p>
  </div>
</template>
