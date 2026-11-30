<script setup lang="ts">
import { EditorContent, useEditor } from '@tiptap/vue-3'
import PagePicker from './PagePicker.vue'
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { message } from '../lib/api'
import { extensions, markUpload, placePicture, unmarkUpload } from '../lib/editor'
import { PICTURE_TYPES, refuse, uploadPicture } from '../lib/upload'
import { checkDoc, goodLink, isEmpty, MAX_PICTURES, MAX_TEXT, toText, type Doc } from '../../shared/richtext'
import type { WikiEntry } from '../../shared/types'
const props = defineProps<{ modelValue: Doc; token: string; label: string; maxBytes: number; busy?: boolean }>()
const emit = defineEmits<{
  'update:modelValue': [doc: Doc]
  /** A picture is on its way, so this isn't ready to save. */
  'update:busy': [busy: boolean]
}>()
const editor = useEditor({
  extensions: extensions((files, pos) => addFiles(files, pos)),
  content: props.modelValue,
  editorProps: {
    attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': props.label, class: 'prose-sheet' },
  },
  onUpdate: ({ editor: e }) => emit('update:modelValue', e.getJSON() as Doc),
})
// A restored draft replaces what is being shown.
watch(
  () => props.modelValue,
  (d) => {
    const e = editor.value
    if (e && JSON.stringify(e.getJSON()) !== JSON.stringify(d)) e.commands.setContent(d, { emitUpdate: false })
  },
)
interface Tool {
  label: string
  text: string
  on?: () => boolean
  off?: () => boolean
  run: () => void
}
const act = () => editor.value!.chain().focus()
const is = (name: string, attrs?: object) => () => !!editor.value?.isActive(name, attrs)
const toggles: Tool[] = [
  { label: 'Bold', text: 'B', on: is('bold'), run: () => act().toggleBold().run() },
  { label: 'Italic', text: 'I', on: is('italic'), run: () => act().toggleItalic().run() },
  {
    label: 'Heading',
    text: 'Heading',
    on: is('heading', { level: 2 }),
    run: () => act().toggleHeading({ level: 2 }).run(),
  },
  {
    label: 'Small heading',
    text: 'Small heading',
    on: is('heading', { level: 3 }),
    run: () => act().toggleHeading({ level: 3 }).run(),
  },
  { label: 'Bullet list', text: '• List', on: is('bulletList'), run: () => act().toggleBulletList().run() },
  { label: 'Numbered list', text: '1. List', on: is('orderedList'), run: () => act().toggleOrderedList().run() },
  { label: 'Quote', text: 'Quote', on: is('blockquote'), run: () => act().toggleBlockquote().run() },
  { label: 'Link', text: 'Link', on: is('link'), run: () => openLink() },
  { label: 'Page link', text: 'Page link', run: () => openPages() },
]
const actions: Tool[] = [
  { label: 'Picture', text: 'Picture', run: () => filePicker.value!.click() },
  { label: 'Divider', text: 'Divider', run: () => act().setHorizontalRule().run() },
  { label: 'Undo', text: 'Undo', off: () => !editor.value?.can().undo(), run: () => act().undo().run() },
  { label: 'Redo', text: 'Redo', off: () => !editor.value?.can().redo(), run: () => act().redo().run() },
]
const tools = [...toggles, ...actions]

const address = ref<string | null>(null),
  addressError = ref(''),
  addressField = ref<HTMLInputElement>()
async function openLink() {
  picking.value = false
  const href = String(editor.value!.getAttributes('link').href ?? '')
  address.value = href.startsWith('https:') ? href : ''
  addressError.value = ''
  await nextTick()
  addressField.value?.focus()
}
function closeLink() {
  address.value = null
  editor.value!.commands.focus()
}
function saveLink() {
  const href = address.value!.trim()
  if (href && !(href.startsWith('https://') && goodLink(href))) {
    addressError.value = 'Use an address starting with https://'
    return
  }
  const chain = act().extendMarkRange('link')
  if (!href) chain.unsetMark('link').run()
  else if (editor.value!.state.selection.empty && !editor.value!.isActive('link'))
    chain.insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run()
  else chain.setMark('link', { href }).run()
  address.value = null
}
const picking = ref(false)
function openPages() {
  address.value = null
  picking.value = true
}
function closePages() {
  picking.value = false
  editor.value!.commands.focus()
}
function linkPage(p: WikiEntry) {
  const href = `wiki:${p.id}`,
    e = editor.value!,
    chain = act().extendMarkRange('link')
  if (e.state.selection.empty && !e.isActive('link'))
    chain.insertContent({ type: 'text', text: p.title, marks: [{ type: 'link', attrs: { href } }] }).run()
  else chain.setMark('link', { href }).run()
  picking.value = false
}
// Pictures are sent one at a time, and only join the document once the server has them.
interface Upload {
  key: number
  file: File
  share: number
  error: string
}
const uploads = ref<Upload[]>([]),
  fullUp = ref(false),
  filePicker = ref<HTMLInputElement>()
let keys = 0,
  closed = false
const pending = computed(() => uploads.value.filter((u) => !u.error).length)
watch(pending, (n) => emit('update:busy', n > 0), { flush: 'sync' })
onUnmounted(() => {
  closed = true
  if (pending.value) emit('update:busy', false)
})
function choose() {
  const input = filePicker.value!
  addFiles([...(input.files ?? [])], editor.value!.state.selection.from)
  input.value = ''
}
function addFiles(files: File[], pos: number) {
  const used = props.modelValue.content.filter((b) => b.type === 'picture').length
  const idle = !pending.value
  fullUp.value = false
  for (const file of files) {
    const error = refuse(file)
    if (!error && used + pending.value >= MAX_PICTURES) {
      fullUp.value = true
      break
    }
    const key = ++keys
    uploads.value.push({ key, file, share: 0, error })
    if (!error) markUpload(editor.value!, key, pos)
  }
  if (idle) void send()
}
async function send() {
  for (;;) {
    const u = uploads.value.find((x) => !x.error)
    if (!u) return
    try {
      const p = await uploadPicture(u.file, props.token, (n) => {
        u.share = n
      })
      if (closed) return
      placePicture(editor.value!, u.key, p)
      drop(u)
    } catch (e) {
      if (closed) return
      u.error = message(e)
    }
  }
}
const drop = (u: Upload) => {
  uploads.value = uploads.value.filter((x) => x.key !== u.key)
}
function retry(u: Upload) {
  const idle = !pending.value
  u.error = refuse(u.file)
  u.share = 0
  if (idle && !u.error) void send()
}
function forget(u: Upload) {
  unmarkUpload(editor.value!, u.key)
  drop(u)
}
const length = computed(() => toText(props.modelValue).length)
const hasPictures = computed(
  () => uploads.value.length > 0 || props.modelValue.content.some((b) => b.type === 'picture'),
)
const problem = computed(() => {
  if (isEmpty(props.modelValue)) return ''
  const r = checkDoc(props.modelValue, props.maxBytes)
  return 'error' in r ? r.error : ''
})
defineExpose({ editor })
</script>
<template>
  <div class="editor">
    <div v-if="editor" class="editor-tools" role="toolbar" :aria-label="`${label} formatting`">
      <button
        v-for="t in tools"
        :key="t.label"
        type="button"
        class="btn btn-sm"
        :class="t.on?.() ? 'btn-primary' : 'btn-ghost'"
        :aria-label="t.label"
        :title="t.label"
        :aria-pressed="t.on && t.on()"
        :disabled="t.off?.()"
        @mousedown.prevent
        @click="t.run"
      >
        {{ t.text }}
      </button>
    </div>
    <div v-if="address !== null" class="editor-row" @keydown.esc="closeLink">
      <input
        ref="addressField"
        v-model="address"
        class="input min-w-0 flex-1"
        type="text"
        inputmode="url"
        aria-label="Link address"
        placeholder="https://"
        @keydown.enter.prevent="saveLink"
      /><button type="button" class="btn btn-primary" @click="saveLink">
        {{ address ? 'Set link' : 'Remove link' }}</button
      ><button type="button" class="btn btn-ghost" @click="closeLink">Cancel</button>
      <p v-if="addressError" role="alert" class="w-full font-bold text-error">{{ addressError }}</p>
    </div>
    <PagePicker v-if="picking" :token="token" @pick="linkPage" @close="closePages" />
    <input
      ref="filePicker"
      type="file"
      multiple
      hidden
      :accept="PICTURE_TYPES.join(',')"
      aria-label="Choose pictures"
      @change="choose"
    />
    <div v-for="u in uploads" :key="u.key" class="editor-row items-center">
      <span class="min-w-0 flex-1 break-words">{{ u.file.name }}</span>
      <template v-if="u.error">
        <p role="alert" class="font-bold text-error">{{ u.error }}</p>
        <button v-if="!refuse(u.file)" type="button" class="btn btn-sm" @click="retry(u)">Retry</button
        ><button type="button" class="btn btn-sm btn-ghost" @click="forget(u)">Remove</button>
      </template>
      <progress v-else class="progress w-32" :value="u.share" max="1" :aria-label="`Uploading ${u.file.name}`" />
    </div>
    <p v-if="fullUp" role="alert" class="px-3 pt-2 font-bold text-error">Use at most {{ MAX_PICTURES }} pictures.</p>
    <p v-if="hasPictures" class="px-3 pt-2 text-sm">
      Pictures can be seen by everyone in the campaign who has the picture's address, even on hidden pages.
    </p>
    <EditorContent :editor="editor" />
    <p v-if="problem" role="alert" class="px-3 pb-2 font-bold text-error">{{ problem }}</p>
    <p v-else-if="length >= 18000" class="px-3 pb-2 text-sm">
      {{ (MAX_TEXT - length).toLocaleString('en') }} characters left
    </p>
  </div>
</template>
