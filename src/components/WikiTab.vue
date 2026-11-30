<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import WikiEditor from './WikiEditor.vue'
import WikiPage from './WikiPage.vue'
import WikiSections from './WikiSections.vue'
import { art } from '../lib/theme'
import { api, message } from '../lib/api'
import { refocusMove } from '../lib/focus'
import { useRun } from '../lib/run'
import { leave } from '../lib/unsaved'
import type { WikiEntry, WikiSection } from '../../shared/types'
const props = defineProps<{
  token: string
  isDm: boolean
  pageId: string | null
  /** Counts changes made from the chat. */ changed?: number
}>()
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
watch(() => props.changed, load)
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
  if (mode.value === 'edit' ? id === current.value : !mode.value && id === props.pageId) return
  leave(() => {
    mode.value = null
    chosen.value = true
    emit('open', id)
  })
}
const back = () =>
  leave(async () => {
    mode.value = null
    const from = current.value
    emit('open', null)
    await nextTick()
    document.querySelector<HTMLElement>(`[data-page="${from}"]`)?.focus()
  })
const place = computed(() => {
  const pages = sections.value?.find((s) => s.pages.some((p) => p.id === current.value))?.pages ?? [],
    i = pages.findIndex((p) => p.id === current.value)
  return { previous: i > 0 ? pages[i - 1] : undefined, next: i >= 0 ? pages[i + 1] : undefined }
})

// The DM writes here too.
const mode = ref<'edit' | 'add' | null>(null),
  arranging = ref(false),
  asking = ref(false),
  view = ref<InstanceType<typeof WikiPage>>()
watch(current, () => {
  asking.value = false
  error.value = runError.value = ''
  if (mode.value === 'edit') mode.value = null
})
watch(
  () => props.pageId,
  () => {
    if (mode.value === 'add') mode.value = null
  },
)
const { error: runError, run } = useRun(() => {})
/** The first page is only shown until another takes its place, so acting on it opens it. */
function pin() {
  if (props.pageId === null && current.value) emit('open', current.value)
}
function add() {
  leave(() => (mode.value = 'add'))
}
function edit() {
  pin()
  asking.value = false
  mode.value = 'edit'
}
async function close() {
  if (!mode.value) return
  mode.value = null
  await nextTick()
  document.querySelector<HTMLElement>('[data-edit]')?.focus()
}
async function saved(id: string) {
  const old = mode.value === 'edit'
  mode.value = null
  if (old) {
    await view.value?.reload()
    document.querySelector<HTMLElement>('[data-edit]')?.focus()
  } else {
    chosen.value = true
    emit('open', id)
  }
  await load()
}
const openIn = computed(() => sections.value?.find((s) => s.pages.some((p) => p.id === current.value))?.id)
const act = (method: string, path: string, ...rest: object[]) =>
  api(method, `/dm/wiki/pages/${current.value}${path}`, props.token, ...rest)
const show = (hidden: boolean) =>
  run(async () => {
    pin()
    await act('PATCH', '', { hidden })
    if (view.value?.page) view.value.page.hidden = hidden
    await load()
  })
async function move(dir: 'up' | 'down') {
  pin()
  await run(async () => {
    await act('POST', '/move', { dir })
    await load()
  })
  await refocusMove(current.value!, dir)
}
async function moveTo(e: Event) {
  const select = e.target as HTMLSelectElement,
    section = select.value
  pin()
  await run(async () => {
    await act('POST', '/move', { section })
    if (view.value?.page) view.value.page.section = section
    await load()
  })
  if (runError.value) select.value = view.value?.page?.section ?? ''
}
async function askDelete() {
  asking.value = true
  await nextTick()
  document.querySelector<HTMLElement>('[data-keep]')?.focus()
}
async function keepPage() {
  asking.value = false
  await nextTick()
  document.querySelector<HTMLElement>('[data-delete]')?.focus()
}
const remove = () =>
  run(async () => {
    await act('DELETE', '')
    asking.value = false
    await load()
    emit('open', null)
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
  <div v-else-if="!sections.length && current === null && mode !== 'add'" class="rock mx-auto max-w-2xl">
    <section class="room flex flex-col items-center gap-4 p-8 text-center">
      <img :src="art('compass')" alt="" width="180" height="180" />
      <h2 class="text-4xl">The wiki</h2>
      <template v-if="isDm">
        <p class="max-w-prose text-lg">
          Build your world here: places, people, house guides and pictures. Pages start hidden, and you choose when
          players see them.
        </p>
        <button class="btn btn-primary" @click="add">Add a page</button>
      </template>
      <p v-else class="text-lg">The DM hasn't shared any pages yet.</p>
    </section>
  </div>
  <div v-else class="grid gap-5 lg:grid-cols-[18rem_minmax(0,1fr)] lg:items-start">
    <div v-if="wide || (current === null && mode !== 'add')" class="rock lg:sticky lg:top-4">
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
        <div v-if="isDm" class="mt-3 flex flex-wrap gap-2">
          <button class="btn btn-sm btn-primary" @click="add">Add a page</button
          ><button class="btn btn-sm" :aria-expanded="arranging" @click="arranging = !arranging">Sections</button>
        </div>
        <WikiSections v-if="isDm && arranging" :token="token" :sections="sections" :load="load" />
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
                :aria-current="p.id === current && mode !== 'add' ? 'page' : undefined"
                @click="choose(p.id)"
              >
                {{ p.title }} <span v-if="p.hidden" class="hidden-label">Hidden</span>
              </button>
            </li>
          </ul>
          <p v-if="s.name && !s.pages.length" class="text-sm italic">No pages yet</p>
        </div>
      </nav>
    </div>
    <div v-if="mode === 'add'" class="rock min-w-0">
      <section class="room p-5 sm:p-8">
        <h2 class="mb-4 text-4xl">New page</h2>
        <WikiEditor :token="token" :sections="sections" :section="openIn" @saved="saved" @close="close" />
      </section>
    </div>
    <div v-else-if="current" class="min-w-0">
      <button v-if="!wide" class="btn mb-3" @click="back">Back to the list</button>
      <div class="rock">
        <section class="room p-5 sm:p-8">
          <WikiPage
            :id="current"
            ref="view"
            :editing="mode === 'edit'"
            :token="token"
            :previous="place.previous"
            :next="place.next"
            :focus="chosen"
            @open="choose"
            @missing="load"
          >
            <template v-if="isDm" #tools="{ page }">
              <div class="page-tools">
                <p v-if="page.hidden" class="w-full">
                  <span class="hidden-label">Hidden</span> Only you can see this page.
                </p>
                <button v-if="mode !== 'edit'" class="btn btn-sm" data-edit @click="edit">Edit</button>
                <button class="btn btn-sm" :class="page.hidden && 'btn-primary'" @click="show(!page.hidden)">
                  {{ page.hidden ? 'Show to players' : 'Hide from players' }}
                </button>
                <button
                  class="btn btn-sm"
                  :data-move="`${page.id}:up`"
                  :aria-label="`Move ${page.title} up`"
                  :disabled="!place.previous"
                  @click="move('up')"
                >
                  ↑
                </button>
                <button
                  class="btn btn-sm"
                  :data-move="`${page.id}:down`"
                  :aria-label="`Move ${page.title} down`"
                  :disabled="!place.next"
                  @click="move('down')"
                >
                  ↓
                </button>
                <select
                  class="select select-sm w-auto max-w-48"
                  :aria-label="`Section of ${page.title}`"
                  :value="page.section"
                  @change="moveTo"
                >
                  <option v-for="s in sections" :key="s.id" :value="s.id">{{ s.name }}</option>
                </select>
                <button v-if="mode !== 'edit'" class="btn btn-sm btn-ghost text-error" data-delete @click="askDelete">
                  Delete
                </button>
                <p v-if="asking" class="flex w-full flex-wrap items-center gap-2">
                  <b>Delete this page?</b> It can't be brought back.
                  <button class="btn btn-sm btn-error" @click="remove">Delete</button
                  ><button class="btn btn-sm" data-keep @click="keepPage">Keep</button>
                </p>
                <p v-if="runError" role="alert" class="w-full font-bold text-error">{{ runError }}</p>
              </div>
            </template>
            <template #editor="{ page }">
              <WikiEditor
                :key="page.id"
                :token="token"
                :page="page"
                :sections="sections"
                @saved="saved"
                @close="close"
              />
            </template>
          </WikiPage>
        </section>
      </div>
    </div>
  </div>
</template>
