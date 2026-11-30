<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import PartyFace from './PartyFace.vue'
import PassImage from './PassImage.vue'
import TalkText from './TalkText.vue'
import TurnstileBox from './TurnstileBox.vue'
import VideoCard from './VideoCard.vue'
import { ask } from '../lib/ask'
import { PICTURE_TYPES } from '../lib/upload'
import { MAX_TALK, type TalkMessage, type TalkPicture } from '../../shared/talk'
import { onlyEmojis, parseTalk, videosIn } from '../../shared/talktext'
import type { Member } from '../../shared/types'
import type { Talk } from '../lib/talk'
const props = withDefaults(defineProps<{ talk: Talk; isDm: boolean; members?: Member[] }>(), { members: () => [] })
const EmojiPicker = defineAsyncComponent(() => import('./EmojiPicker.vue'))
const t = props.talk
const scroller = ref<HTMLElement>(),
  input = ref<HTMLTextAreaElement>(),
  /** Reading back through the log: don't drag the reader down. */
  back = ref(false)
const messages = computed(() => t.logs[t.view.value] ?? [])
/** Each is read once: messages never change. */
const read = new WeakMap<TalkMessage, ReturnType<typeof readOne>>()
function readOne(m: TalkMessage) {
  const parts = parseTalk(m.text)
  return { parts, videos: videosIn(parts), big: !m.picture && onlyEmojis(m.text) }
}
const shown = computed(() =>
  messages.value.map((m) => {
    let r = read.get(m)
    if (!r) read.set(m, (r = readOne(m)))
    return { m, ...r }
  }),
)
const avatars = computed(() => new Map(props.members.map((m) => [m.id, m.avatar])))
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
async function bottom() {
  await nextTick()
  scroller.value?.scrollTo({ top: scroller.value.scrollHeight })
}
function scrolled() {
  // May come just after this has been put away.
  const e = scroller.value
  if (e) back.value = e.scrollHeight - e.scrollTop - e.clientHeight > 60
}
watch(
  () => messages.value.at(-1)?.id ?? 0,
  (now, was) => {
    // Deleting the last one must not move the reader.
    if (now < was) return
    if (!back.value || messages.value.at(-1)?.key) void bottom()
  },
)
watch(t.view, () => {
  back.value = false
  void bottom()
})
onMounted(() => {
  t.watch(true)
  void bottom()
})
onUnmounted(() => t.watch(false))
function enter(e: KeyboardEvent) {
  // 229 is a letter still being composed: Safari says so only this way.
  if (e.isComposing || e.keyCode === 229) return
  e.preventDefault()
  say()
}
const check = ref(''),
  widget = ref<InstanceType<typeof TurnstileBox>>(),
  picker = ref<HTMLInputElement>(),
  emojis = ref(false),
  dragging = ref(false)
const ready = computed(
  () =>
    t.online.value &&
    !t.pending.value &&
    t.share.value === undefined &&
    (t.picture.value ? !!(t.picture.value.sent || check.value) : !!t.draft.value.trim()),
)
async function say(everywhere = false) {
  if (!ready.value) return
  emojis.value = false
  const said = t.say(everywhere, check.value)
  input.value?.focus()
  await said
  // A check works once, even where its box has gone.
  check.value = ''
  widget.value?.reset()
}
const pictureIn = (d: DataTransfer | null) => [...(d?.files ?? [])].find((f) => f.type.startsWith('image/'))
function paste(e: ClipboardEvent) {
  // Words copied from some programs come with a picture of themselves.
  const f = e.clipboardData?.types.includes('text/plain') ? undefined : pictureIn(e.clipboardData)
  if (!f) return
  e.preventDefault()
  void t.attach(f)
}
function over(e: DragEvent) {
  if (!e.dataTransfer?.types.includes('Files')) return
  e.preventDefault()
  dragging.value = true
}
function out(e: DragEvent) {
  if (!(e.currentTarget as Node).contains(e.relatedTarget as Node | null)) dragging.value = false
}
// A check that wasn't used goes with its picture.
watch(t.picture, (p) => {
  if (!p) check.value = ''
})
function drop(e: DragEvent) {
  dragging.value = false
  if (!e.dataTransfer?.types.includes('Files')) return
  e.preventDefault()
  const f = pictureIn(e.dataTransfer) ?? e.dataTransfer.files[0]
  if (f) void t.attach(f)
}
function choose() {
  const f = picker.value!.files?.[0]
  if (f) void t.attach(f)
  picker.value!.value = ''
}
/** Puts text in at the cursor, or marks around what is chosen. */
async function put(before: string, after = '') {
  const e = input.value!,
    { selectionStart: a, selectionEnd: b, value } = e,
    next = value.slice(0, a) + before + value.slice(a, b) + after + value.slice(b)
  e.focus()
  if (next.length > MAX_TALK) return
  t.draft.value = next
  await nextTick()
  e.focus()
  e.setSelectionRange(a + before.length, b + before.length)
}
async function quote() {
  const e = input.value!,
    { selectionStart: from, selectionEnd: to, value } = e,
    a = from ? value.lastIndexOf('\n', from - 1) + 1 : 0
  e.focus()
  if (value.length + 2 > MAX_TALK) return
  t.draft.value = `${value.slice(0, a)}> ${value.slice(a)}`
  await nextTick()
  e.setSelectionRange(from + 2, to + 2)
}
const TOOLS = [
  { label: 'Bold', text: 'B', cls: 'font-bold', run: () => put('**', '**') },
  { label: 'Italic', text: 'I', cls: 'italic', run: () => put('*', '*') },
  { label: 'Strikethrough', text: 'S', cls: 'line-through', run: () => put('~~', '~~') },
  { label: 'Code', text: '</>', cls: 'font-mono', run: () => put('`', '`') },
  { label: 'Quote', text: '❝', cls: '', run: quote },
]
function keys(e: KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
  const tool = { b: TOOLS[0], i: TOOLS[1] }[e.key.toLowerCase()]
  if (!tool) return
  e.preventDefault()
  void tool.run()
}
async function pickEmoji(char: string) {
  emojis.value = false
  await put(char)
}
function closeEmojis() {
  emojis.value = false
  input.value?.focus()
}
const mayDelete = (m: TalkMessage) => props.isDm || (m.key !== undefined && !m.dm)
const about = (m: TalkMessage) =>
  m.text ? `“${m.text.length > 40 ? m.text.slice(0, 40).trim() + '…' : m.text}”` : `${m.name}'s picture`
async function remove(m: TalkMessage) {
  const what = about(m)
  if (await ask(m.all ? `Delete ${what} from every room?` : `Delete ${what}?`, 'Delete')) {
    t.send({ t: 'del', room: m.room, id: m.id })
    scroller.value?.focus()
  }
}
const large = ref<TalkPicture>(),
  frame = ref<HTMLDialogElement>(),
  gone = ref(new Set<string>())
async function enlarge(p: TalkPicture) {
  large.value = p
  await nextTick()
  frame.value?.showModal()
}
/** Several in a row by one person read as one. */
const follows = (i: number) => {
  const a = messages.value[i - 1],
    b = messages.value[i]!
  return !!a && a.from === b.from && a.dm === b.dm && a.all === b.all && b.at - a.at < 180_000
}
defineExpose({ focus: () => input.value?.focus() })
</script>
<template>
  <div class="talk-room" :class="dragging && 'dropping'" @dragover="over" @dragleave="out" @drop="drop">
    <div
      :key="t.view.value"
      ref="scroller"
      class="talk-log"
      role="log"
      aria-live="polite"
      tabindex="0"
      :aria-label="t.room.value?.name"
      @scroll.passive="scrolled"
      @load.capture="!back && bottom()"
    >
      <p v-if="!messages.length" class="talk-quiet">Nothing said here yet.</p>
      <div
        v-for="({ m, parts, videos, big }, i) in shown"
        :key="m.id"
        class="talk-said"
        :class="{ mine: m.key, dm: m.dm, all: m.all, on: follows(i) }"
      >
        <PartyFace v-if="!follows(i)" :id="m.from" :name="m.name" :avatar="avatars.get(m.from)" />
        <p v-if="!follows(i)" class="talk-who">
          <b>{{ m.name }}{{ m.dm ? ' (DM)' : '' }}</b>
          <span v-if="m.all"> to every room</span> <time>{{ clock(m.at) }}</time>
        </p>
        <TalkText v-if="m.text" :parts="parts" :class="big && 'big'" />
        <template v-if="m.picture">
          <p v-if="gone.has(m.picture.id)" class="text-sm italic">Picture removed</p>
          <button v-else type="button" class="talk-picture" title="Enlarge" @click="enlarge(m.picture)">
            <PassImage
              :id="m.picture.id"
              :alt="`Picture from ${m.name}`"
              :width="m.picture.width"
              :height="m.picture.height"
              loading="lazy"
              @gone="gone.add(m.picture!.id)"
            />
          </button>
        </template>
        <VideoCard v-for="v in videos" :key="v.id" :video="v" />
        <button
          v-if="mayDelete(m)"
          type="button"
          class="talk-delete"
          :aria-label="`Delete ${about(m)}`"
          title="Delete"
          @click="remove(m)"
        >
          ✕
        </button>
      </div>
    </div>
    <p v-if="t.moved.value" role="status" class="talk-note">The DM moved you to {{ t.room.value?.name }}.</p>
    <p v-if="t.error.value" role="alert" class="talk-note font-bold text-error">{{ t.error.value }}</p>
    <p v-else-if="!t.online.value" role="status" class="talk-note">Reconnecting…</p>
    <EmojiPicker v-if="emojis" @pick="pickEmoji" @close="closeEmojis" />
    <div v-if="t.picture.value" class="talk-attached">
      <img :src="t.picture.value.preview" alt="" />
      <p class="min-w-0 flex-1 truncate text-sm">{{ t.picture.value.file.name }}</p>
      <button type="button" class="btn btn-sm btn-ghost" aria-label="Remove picture" @click="t.detach">Remove</button>
      <progress
        v-if="t.share.value !== undefined"
        class="progress w-full"
        :value="t.share.value"
        max="1"
        aria-label="Sending the picture"
      />
      <TurnstileBox
        v-else-if="!t.picture.value.sent"
        ref="widget"
        v-model="check"
        class="w-full max-w-sm"
        action="picture"
      />
    </div>
    <form class="talk-say" @submit.prevent="say()">
      <div class="talk-tools" role="toolbar" aria-label="Formatting">
        <button
          v-for="x in TOOLS"
          :key="x.label"
          type="button"
          class="btn btn-sm btn-ghost"
          :class="x.cls"
          :aria-label="x.label"
          :title="x.label"
          @mousedown.prevent
          @click="x.run"
        >
          {{ x.text }}</button><button
          type="button"
          class="btn btn-sm btn-ghost"
          aria-label="Emoji"
          title="Emoji"
          :aria-expanded="emojis"
          @click="emojis = !emojis"
        >
          😀</button
        ><button
          type="button"
          class="btn btn-sm btn-ghost"
          :disabled="t.share.value !== undefined"
          @click="picker!.click()"
        >
          Picture
        </button>
        <input
          ref="picker"
          type="file"
          hidden
          :accept="PICTURE_TYPES.join(',')"
          aria-label="Choose a picture"
          @change="choose"
        />
      </div>
      <textarea
        ref="input"
        v-model="t.draft.value"
        rows="1"
        enterkeyhint="send"
        :maxlength="MAX_TALK"
        class="textarea min-h-11 min-w-0 flex-1 resize-none"
        :aria-label="`Message ${t.room.value?.name ?? 'the room'}`"
        :placeholder="`Message ${t.room.value?.name ?? ''}`"
        @keydown.enter.exact="enter"
        @keydown="keys"
        @paste="paste"
      /><button class="btn btn-primary" :disabled="!ready">Send</button
      ><button
        v-if="isDm && t.state.value.rooms.length > 1"
        type="button"
        class="btn"
        :disabled="!ready"
        @click="say(true)"
      >
        To all rooms
      </button>
    </form>
    <dialog
      ref="frame"
      class="talk-large"
      aria-label="Picture"
      @keydown.esc.stop
      @click="frame?.close()"
      @close="large = undefined"
    >
      <PassImage v-if="large" :id="large.id" alt="The picture, larger" :width="large.width" :height="large.height" />
      <button type="button" class="btn btn-sm">Close</button>
    </dialog>
  </div>
</template>
