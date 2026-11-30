<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import WikiPage from './WikiPage.vue'
import compass from '../art/compass.webp'
import { api, message } from '../lib/api'
import { mayLeave } from '../lib/unsaved'
import type { WikiEntry, WikiSection } from '../../shared/types'
const props = defineProps<{ token: string; isDm: boolean; pageId: string | null }>()
const emit = defineEmits<{ open: [id: string | null] }>()

const sections = ref<WikiSection[] | null>(null),
  error = ref('')
async function load() {
  error.value = ''
  try {
    sections.value = (await api<{ sections: WikiSection[] }>('GET', '/wiki', props.token)).sections
  } catch (e) {
    error.value = message(e)
  }
}
const all = computed(() => sections.value?.flatMap((s) => s.pages) ?? [])

// Wide screens show the list beside a page. Phones show one or the other.
const media = matchMedia('(min-width: 64rem)'),
  wide = ref(media.matches)
const onMedia = () => {
  wide.value = media.matches
}
const onShow = () => {
  if (!document.hidden) void load()
}
onMounted(() => {
  void load()
  media.addEventListener('change', onMedia)
  document.addEventListener('visibilitychange', onShow)
})
onUnmounted(() => {
  media.removeEventListener('change', onMedia)
  document.removeEventListener('visibilitychange', onShow)
})
const current = computed(() => props.pageId ?? (wide.value ? (all.value[0]?.id ?? null) : null))
const chosen = ref(false)
function choose(id: string) {
  if (id === props.pageId || !mayLeave()) return
  chosen.value = true
  emit('open', id)
}
async function back() {
  if (!mayLeave()) return
  const from = current.value
  emit('open', null)
  await nextTick()
  document.querySelector<HTMLElement>(`[data-page="${from}"]`)?.focus()
}
const place = computed(() => {
  const pages = sections.value?.find((s) => s.pages.some((p) => p.id === current.value))?.pages ?? [],
    i = pages.findIndex((p) => p.id === current.value)
  return { previous: i > 0 ? pages[i - 1] : undefined, next: i >= 0 ? pages[i + 1] : undefined }
})

const query = ref(''),
  matches = ref<string[] | null>(null),
  searchError = ref('')
let timer: ReturnType<typeof setTimeout> | undefined,
  asked = 0
watch(query, (q) => {
  clearTimeout(timer)
  const mine = ++asked
  searchError.value = ''
  if (!q.trim()) {
    matches.value = null
    return
  }
  timer = setTimeout(async () => {
    try {
      const { ids } = await api<{ ids: string[] }>('GET', `/wiki/search?q=${encodeURIComponent(q.trim())}`, props.token)
      if (mine === asked) matches.value = ids
    } catch (e) {
      if (mine === asked) searchError.value = message(e)
    }
  }, 300)
})
onUnmounted(() => clearTimeout(timer))
const results = computed(
  () => matches.value?.map((id) => all.value.find((p) => p.id === id)).filter((p): p is WikiEntry => !!p) ?? null,
)
const listed = computed<{ id: string; name: string; pages: WikiEntry[] }[]>(() =>
  results.value ? [{ id: 'found', name: '', pages: results.value }] : (sections.value ?? []),
)
</script>
<template>
  <div v-if="error && !sections" class="room p-6">
    <p role="alert" class="mb-3 text-xl">{{ error }}</p>
    <button class="btn btn-primary" @click="load">Try again</button>
  </div>
  <p v-else-if="!sections" class="on-art font-display text-3xl">Opening the book…</p>
  <div v-else-if="!sections.length && current === null" class="rock mx-auto max-w-2xl">
    <section class="room flex flex-col items-center gap-4 p-8 text-center">
      <img :src="compass" alt="" width="180" height="180" />
      <h2 class="text-4xl">The wiki</h2>
      <template v-if="isDm">
        <p class="max-w-prose text-lg">
          Build your world here: places, people, house guides and pictures. Pages start hidden, and you choose when
          players see them.
        </p>
        <button class="btn btn-primary">Add a page</button>
      </template>
      <p v-else class="text-lg">The DM hasn't shared any pages yet.</p>
    </section>
  </div>
  <div v-else class="grid gap-5 lg:grid-cols-[18rem_minmax(0,1fr)] lg:items-start">
    <div v-if="wide || current === null" class="rock lg:sticky lg:top-4">
      <nav class="room p-4 lg:max-h-[calc(100vh-4rem)] lg:overflow-y-auto" aria-label="Wiki pages">
        <input
          v-model="query"
          type="search"
          class="input w-full"
          maxlength="80"
          placeholder="Search the wiki"
          aria-label="Search the wiki"
          @keydown.esc="query = ''"
        />
        <p v-if="searchError" role="alert" class="mt-2 text-error">{{ searchError }}</p>
        <p v-if="results" role="status" class="mt-3" :class="results.length ? 'sr-only' : ''">
          {{ results.length ? `${results.length} found` : 'No pages match.' }}
        </p>
        <div v-for="s in listed" :key="s.id" class="mt-4">
          <h3 v-if="s.name" class="text-2xl break-words">{{ s.name }}</h3>
          <ul>
            <li v-for="p in s.pages" :key="p.id">
              <button
                class="wiki-entry"
                :data-page="p.id"
                :aria-current="p.id === current ? 'page' : undefined"
                @click="choose(p.id)"
              >
                {{ p.title }}
              </button>
            </li>
          </ul>
          <p v-if="s.name && !s.pages.length" class="text-sm italic">No pages yet</p>
        </div>
      </nav>
    </div>
    <div v-if="current" class="min-w-0">
      <button v-if="!wide" class="btn mb-3" @click="back">Back to the list</button>
      <div class="rock">
        <section class="room p-5 sm:p-8">
          <WikiPage
            :id="current"
            :token="token"
            :previous="place.previous"
            :next="place.next"
            :focus="chosen"
            @open="choose"
            @missing="load"
          />
        </section>
      </div>
    </div>
  </div>
</template>
