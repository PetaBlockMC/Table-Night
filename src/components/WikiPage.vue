<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import PassImage from './PassImage.vue'
import RichDoc from './RichDoc.vue'
import { api, ApiError, message } from '../lib/api'
import { when } from '../lib/when'
import type { WikiEntry, WikiPage } from '../../shared/types'
const props = defineProps<{
  token: string
  id: string
  previous?: WikiEntry
  next?: WikiEntry
  /** Opened by the reader, so the title takes the focus. */
  focus: boolean
  /** The editor slot takes the page's place. */
  editing?: boolean
}>()
const emit = defineEmits<{ open: [id: string]; missing: [] }>()
const page = ref<WikiPage | null>(null),
  error = ref(''),
  coverGone = ref(false),
  title = ref<HTMLElement>()
let asked = 0
async function load(focus: boolean) {
  const mine = ++asked
  error.value = ''
  try {
    const p = await api<WikiPage>('GET', `/wiki/pages/${props.id}`, props.token)
    if (mine !== asked) return
    page.value = p
    coverGone.value = !p.cover?.width
    await nextTick()
    if (focus) title.value?.focus()
  } catch (e) {
    if (mine !== asked) return
    page.value = null
    error.value = message(e)
    if (e instanceof ApiError && e.status === 404) emit('missing')
  }
}
watch(
  () => props.id,
  () => load(props.focus),
  { immediate: true },
)
/** Only a paragraph that begins with a letter gets a drop capital. */
const illuminated = computed(() => {
  const first = page.value?.doc.content[0]
  const inline = first?.type === 'paragraph' ? first.content?.[0] : undefined
  return !!inline && 'text' in inline && /^\p{L}/u.test(inline.text ?? '')
})
defineExpose({ page, reload: () => load(false) })
</script>
<template>
  <p v-if="error" role="alert" class="p-6 text-xl">{{ error }}</p>
  <p v-else-if="!page" class="p-6 font-display text-2xl">Turning the page…</p>
  <article v-else class="book" :class="!editing && illuminated && 'illuminated'">
    <figure v-if="!editing && page.cover && !coverGone" class="cover">
      <PassImage
        :id="page.cover.id"
        :alt="page.cover.alt"
        :width="page.cover.width"
        :height="page.cover.height"
        @gone="coverGone = true"
      />
    </figure>
    <p v-else-if="!editing && page.cover" class="mb-4 text-sm italic">Cover picture removed</p>
    <slot name="tools" :page="page" />
    <slot v-if="editing" name="editor" :page="page" />
    <template v-else>
      <h2 ref="title" tabindex="-1" class="text-4xl break-words sm:text-5xl">{{ page.title }}</h2>
      <p class="mb-5 font-map italic">Updated {{ when(page.updatedAt) }}</p>
      <RichDoc :doc="page.doc" @page="emit('open', $event)" />
      <nav
        v-if="previous || next"
        aria-label="Pages in this section"
        class="mt-8 flex flex-wrap justify-between gap-2 border-t border-base-300 pt-4"
      >
        <button v-if="previous" class="btn long" @click="emit('open', previous.id)">
          Previous: {{ previous.title }}</button
        ><button v-if="next" class="btn long ml-auto" @click="emit('open', next.id)">Next: {{ next.title }}</button>
      </nav>
    </template>
  </article>
</template>
