<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import DraftOffer from './DraftOffer.vue'
import RichDoc from './RichDoc.vue'
import RichEditor from './RichEditorLazy'
import RichText from './RichText.vue'
import { api, message } from '../lib/api'
import { when } from '../lib/when'
import { useRun } from '../lib/run'
import { ask } from '../lib/ask'
import { useWriting } from '../lib/writing'
import { fromText, isEmpty, UPDATE_BYTES } from '../../shared/richtext'
import type { Post, State } from '../../shared/types'
const props = defineProps<{ state: State; token: string }>()
const emit = defineEmits<{ refresh: []; page: [id: string] }>()
const dm = computed(() => props.state.me.isDm)
const { busy, error, notice, run } = useRun(() => {
  emit('refresh')
  void reload()
})

// Older updates, after the latest ones in the state.
const older = ref<Post[]>([]),
  moreOlder = ref(false),
  loading = ref(false),
  olderError = ref('')
const posts = computed(() => [...props.state.posts, ...older.value])
const more = computed(() => (older.value.length ? moreOlder.value : props.state.morePosts))
let asked = 0
async function load(upTo: number, start: Post[]) {
  const mine = ++asked
  loading.value = true
  olderError.value = ''
  try {
    const got = [...start]
    let next = true
    do {
      const last = got.at(-1) ?? props.state.posts.at(-1)
      if (!last) break
      const r = await api<{ posts: Post[]; more: boolean }>('GET', `/posts?before=${last.id}`, props.token)
      got.push(...r.posts)
      next = r.more
    } while (next && got.length < upTo)
    if (mine !== asked) return
    older.value = got
    moreOlder.value = next
  } catch (e) {
    if (mine === asked) olderError.value = message(e)
  } finally {
    if (mine === asked) loading.value = false
  }
}
const loadMore = () => load(older.value.length + 1, older.value)
/** The same number of older updates again, after something moved. */
async function reload() {
  const n = older.value.length
  if (n) await load(n, [])
  if (olderError.value) older.value = []
  olderError.value = ''
}
watch(() => props.state.posts.at(-1)?.id, reload)

const { form, found, start, restore, discard, done, cancel } = useWriting(props.token)
const editing = ref<Post | null>(null),
  notify = ref(false),
  uploading = ref(false)
async function editPost(p?: Post) {
  error.value = ''
  editing.value = p ?? null
  notify.value = !p && !!props.state.subscribers
  await start(p ? `post:${p.id}` : 'post:new', {
    title: p?.title ?? '',
    doc: p?.doc ?? fromText(p?.body ?? ''),
    version: p?.version ?? 0,
  })
}
const savePost = () =>
  run(async () => {
    const { title, doc, version } = form.value!,
      id = editing.value?.id
    if (isEmpty(doc)) throw new Error('Write the update first.')
    const r = await api<{ sent?: number; failed?: number }>(
      id ? 'PUT' : 'POST',
      id ? `/dm/posts/${id}` : '/dm/posts',
      props.token,
      id ? { title, doc, version } : { title, doc, notify: notify.value },
    )
    done()
    return r
  })
const removePost = async (p: Post) => {
  if (await ask(`Delete "${p.title}"?`, 'Delete')) return run(() => api('DELETE', `/dm/posts/${p.id}`, props.token))
}
</script>
<template>
  <section class="updates room p-5 sm:p-8 lg:p-10">
    <div class="flex items-center justify-between gap-2">
      <h2 class="text-4xl sm:text-5xl">Updates</h2>
      <button v-if="dm && !form" class="btn btn-sm" @click="editPost()">Write an update</button>
    </div>
    <p v-if="notice" role="status" class="mt-2 font-bold">{{ notice }}</p>
    <div v-if="form" class="mt-3 space-y-3 border-2 border-primary p-3 sm:p-4">
      <template v-if="found">
        <DraftOffer :draft="found" :version="form.version" @restore="restore" @discard="discard" />
        <button type="button" class="btn btn-ghost" @click="cancel">Cancel</button>
      </template>
      <form v-else class="space-y-3" @submit.prevent="savePost">
        <div class="space-y-3" :inert="busy">
          <label class="block"
            ><span class="font-bold">Title</span
            ><input v-model="form.title" required maxlength="100" class="input mt-1 w-full"
          /></label>
          <RichEditor
            v-model="form.doc"
            :token="token"
            v-model:busy="uploading"
            label="Update"
            :max-bytes="UPDATE_BYTES"
          />
          <label v-if="!editing && state.subscribers" class="flex items-center gap-2"
            ><input v-model="notify" type="checkbox" class="checkbox" /> Email {{ state.subscribers }} subscriber{{
              state.subscribers === 1 ? '' : 's'
            }}</label
          >
        </div>
        <p v-if="error" role="alert" class="font-bold text-error">{{ error }}</p>
        <div class="flex gap-2">
          <button class="btn btn-primary" :disabled="busy || uploading">
            {{ uploading ? 'Waiting for a picture…' : editing ? 'Save' : 'Post update' }}</button><button
            type="button"
            :disabled="busy"
            class="btn btn-ghost"
            @click="cancel"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
    <p v-else-if="error" role="alert" class="mt-2 font-bold text-error">{{ error }}</p>
    <p v-if="!posts.length" class="mt-2">No updates yet.</p>
    <article v-for="p in posts" :key="p.id" class="mt-6 border-t border-base-300 pt-6">
      <h3 class="text-3xl break-words">{{ p.title }}</h3>
      <p class="update-date">{{ when(p.createdAt) }}</p>
      <RichDoc v-if="p.doc" :doc="p.doc" class="mt-2 text-xl" @page="emit('page', $event)" />
      <RichText v-else :text="p.body" class="mt-2 text-xl" />
      <p v-if="dm" class="mt-2 flex gap-2">
        <button v-if="!form" class="btn btn-xs" @click="editPost(p)">Edit</button
        ><button class="btn btn-xs btn-ghost text-error" :disabled="busy" @click="removePost(p)">Delete</button>
      </p>
    </article>
    <p v-if="olderError" role="alert" class="mt-4 font-bold text-error">{{ olderError }}</p>
    <button v-if="more" class="btn btn-sm mt-5" :disabled="loading" @click="loadMore">
      {{ loading ? 'Loading…' : 'Show older updates' }}
    </button>
  </section>
</template>
