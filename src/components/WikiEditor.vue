<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import DraftOffer from './DraftOffer.vue'
import RichEditor from './RichEditorLazy'
import { api, message } from '../lib/api'
import { useRun } from '../lib/run'
import PassImage from './PassImage.vue'
import { PICTURE_TYPES, refuse, uploadPicture } from '../lib/upload'
import { useWriting } from '../lib/writing'
import { fromText, MAX_CAPTION, PAGE_BYTES } from '../../shared/richtext'
import type { WikiPage, WikiSection } from '../../shared/types'
const props = defineProps<{
  token: string
  /** Nothing, for a new page. */
  page?: WikiPage
  sections: WikiSection[]
  /** Where a new page starts out. */
  section?: string
}>()
const emit = defineEmits<{ saved: [id: string]; close: [] }>()
// Writing goes on from the page as it was when opened.
const id = props.page?.id
const { form, found, start, restore, discard, done, cancel } = useWriting(props.token)
const root = ref<HTMLElement>()
onMounted(async () => {
  const p = props.page
  await start(id ? `wiki:${id}` : 'wiki:new', {
    title: p?.title ?? '',
    doc: p?.doc ?? fromText(''),
    version: p?.version ?? 0,
    extra: {
      cover: p?.cover?.id ?? '',
      alt: p?.cover?.alt ?? '',
      ...(!id && { section: props.section ?? props.sections[0]?.id ?? '' }),
    },
  })
  await nextTick()
  root.value?.querySelector<HTMLElement>('input[name=title], button')?.focus()
})
watch(form, (f) => {
  if (!f) emit('close')
})

const { busy, error, run } = useRun(() => {})
const save = () =>
  run(async () => {
    const { title, doc, version, extra } = form.value!,
      cover = extra!.cover ? { id: extra!.cover, alt: extra!.alt ?? '' } : null
    let saved = id
    if (id) await api('PUT', `/dm/wiki/pages/${id}`, props.token, { title, doc, cover, version })
    else {
      // A restored draft may name a section deleted since.
      const section = props.sections.find((s) => s.id === extra!.section) ?? props.sections[0]
      saved = (
        await api<{ id: string }>('POST', '/dm/wiki/pages', props.token, {
          title,
          doc,
          ...(section && { section: section.id }),
          cover,
        })
      ).id
    }
    done()
    emit('saved', saved!)
  })

const uploading = ref(false),
  share = ref<number | null>(null),
  coverError = ref(''),
  picker = ref<HTMLInputElement>()
let closed = false
onUnmounted(() => {
  closed = true
})
const pickCover = () => picker.value!.click()
async function choose() {
  const file = picker.value!.files?.[0]
  picker.value!.value = ''
  if (!file) return
  coverError.value = refuse(file)
  if (coverError.value) return
  share.value = 0
  try {
    const p = await uploadPicture(file, props.token, (n) => {
      share.value = n
    })
    if (closed || !form.value) return
    form.value.extra!.cover = p.id
    form.value.extra!.alt = ''
  } catch (e) {
    coverError.value = message(e)
  } finally {
    share.value = null
  }
}
function removeCover() {
  form.value!.extra!.cover = form.value!.extra!.alt = ''
}
</script>
<template>
  <div v-if="form" ref="root">
    <template v-if="found">
      <DraftOffer :draft="found" :version="form.version" @restore="restore" @discard="discard" />
      <button type="button" class="btn btn-ghost mt-3" @click="cancel">Cancel</button>
    </template>
    <form v-else class="space-y-4" @submit.prevent="save">
      <div class="space-y-3" :inert="busy">
        <label class="block"
          ><span class="font-bold">Title</span
          ><input v-model="form.title" name="title" required maxlength="80" class="input mt-1 w-full"
        /></label>
        <label v-if="!id && sections.length" class="block"
          ><span class="font-bold">Section</span
          ><select v-model="form.extra!.section" name="section" class="select mt-1 w-full">
            <option v-for="s in sections" :key="s.id" :value="s.id">{{ s.name }}</option>
          </select></label
        >
        <div class="cover-edit space-y-2">
          <p class="font-bold">Cover picture (optional)</p>
          <template v-if="form.extra!.cover">
            <PassImage :id="form.extra!.cover" alt="" class="max-h-48 max-w-full" />
            <label class="block"
              ><span>What it shows, for people who can't see it</span
              ><input v-model="form.extra!.alt" name="cover-alt" :maxlength="MAX_CAPTION" class="input mt-1 w-full"
            /></label>
            <p class="text-sm">
              Pictures can be seen by everyone in the campaign who has the picture's address, even on hidden pages.
            </p>
          </template>
          <progress
            v-if="share !== null"
            class="progress w-full max-w-xs"
            :value="share"
            max="1"
            aria-label="Uploading the cover"
          />
          <p v-else class="flex flex-wrap gap-2">
            <button type="button" class="btn btn-sm" @click="pickCover">
              {{ form.extra!.cover ? 'Change cover' : 'Add a cover' }}</button><button
              v-if="form.extra!.cover"
              type="button"
              class="btn btn-sm btn-ghost"
              @click="removeCover"
            >
              Remove cover
            </button>
          </p>
          <p v-if="coverError" role="alert" class="font-bold text-error">{{ coverError }}</p>
          <input
            ref="picker"
            type="file"
            hidden
            :accept="PICTURE_TYPES.join(',')"
            aria-label="Choose a cover picture"
            @change="choose"
          />
        </div>
        <RichEditor v-model="form.doc" v-model:busy="uploading" :token="token" label="Page" :max-bytes="PAGE_BYTES" />
      </div>
      <p v-if="error" role="alert" class="font-bold text-error">{{ error }}</p>
      <div class="flex gap-2">
        <button class="btn btn-primary" :disabled="busy || uploading || share !== null">
          {{ uploading || share !== null ? 'Waiting for a picture…' : id ? 'Save page' : 'Add page' }}</button><button
          type="button"
          :disabled="busy"
          class="btn btn-ghost"
          @click="cancel"
        >
          Cancel
        </button>
      </div>
      <p v-if="!id" class="text-sm">Players can't see it until you show it to them.</p>
    </form>
  </div>
</template>
