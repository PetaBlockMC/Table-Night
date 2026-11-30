<script setup lang="ts">
import { EditorContent, useEditor } from '@tiptap/vue-3'
import { computed, nextTick, ref, watch } from 'vue'
import { extensions } from '../lib/editor'
import { checkDoc, goodLink, isEmpty, MAX_TEXT, toText, type Doc } from '../../shared/richtext'
const props = defineProps<{ modelValue: Doc; token: string; label: string; maxBytes: number }>()
const emit = defineEmits<{ 'update:modelValue': [doc: Doc] }>()
const editor = useEditor({
  extensions: extensions(),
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
]
const actions: Tool[] = [
  { label: 'Divider', text: 'Divider', run: () => act().setHorizontalRule().run() },
  { label: 'Undo', text: 'Undo', off: () => !editor.value?.can().undo(), run: () => act().undo().run() },
  { label: 'Redo', text: 'Redo', off: () => !editor.value?.can().redo(), run: () => act().redo().run() },
]
const tools = [...toggles, ...actions]

const address = ref<string | null>(null),
  addressError = ref(''),
  addressField = ref<HTMLInputElement>()
async function openLink() {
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
const length = computed(() => toText(props.modelValue).length)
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
        :class="t.on?.() && 'btn-primary'"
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
    <form v-if="address !== null" class="editor-row" @submit.prevent.stop="saveLink" @keydown.esc="closeLink">
      <input
        ref="addressField"
        v-model="address"
        class="input min-w-0 flex-1"
        type="text"
        inputmode="url"
        aria-label="Link address"
        placeholder="https://"
      /><button class="btn btn-primary">{{ address ? 'Set link' : 'Remove link' }}</button
      ><button type="button" class="btn btn-ghost" @click="closeLink">Cancel</button>
      <p v-if="addressError" role="alert" class="w-full font-bold text-error">{{ addressError }}</p>
    </form>
    <EditorContent :editor="editor" />
    <p v-if="problem" role="alert" class="px-3 pb-2 font-bold text-error">{{ problem }}</p>
    <p v-else-if="length >= 18000" class="px-3 pb-2 text-sm">
      {{ (MAX_TEXT - length).toLocaleString('en') }} characters left
    </p>
  </div>
</template>
