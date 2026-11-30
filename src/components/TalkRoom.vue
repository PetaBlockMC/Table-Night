<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { MAX_TALK } from '../../shared/talk'
import type { Talk } from '../lib/talk'
const props = defineProps<{ talk: Talk; isDm: boolean }>()
const t = props.talk
const scroller = ref<HTMLElement>(),
  input = ref<HTMLTextAreaElement>(),
  /** Reading back through the log: don't drag the reader down. */
  back = ref(false)
const messages = computed(() => t.logs[t.view.value] ?? [])
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
async function bottom() {
  await nextTick()
  scroller.value?.scrollTo({ top: scroller.value.scrollHeight })
}
function scrolled() {
  const e = scroller.value!
  back.value = e.scrollHeight - e.scrollTop - e.clientHeight > 60
}
watch(
  () => messages.value.at(-1)?.id,
  () => {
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
function say(everywhere = false) {
  t.say(everywhere)
  input.value?.focus()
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
  <div class="talk-room">
    <div
      :key="t.view.value"
      ref="scroller"
      class="talk-log"
      role="log"
      aria-live="polite"
      tabindex="0"
      :aria-label="t.room.value?.name"
      @scroll.passive="scrolled"
    >
      <p v-if="!messages.length" class="talk-quiet">Nothing said here yet.</p>
      <div
        v-for="(m, i) in messages"
        :key="m.id"
        class="talk-said"
        :class="{ mine: m.key, dm: m.dm, all: m.all, on: follows(i) }"
      >
        <p v-if="!follows(i)" class="talk-who">
          <b>{{ m.name }}{{ m.dm ? ' (DM)' : '' }}</b>
          <span v-if="m.all"> to every room</span> <time>{{ clock(m.at) }}</time>
        </p>
        <p class="break-words whitespace-pre-wrap">{{ m.text }}</p>
      </div>
    </div>
    <p v-if="t.moved.value" role="status" class="talk-note">The DM moved you to {{ t.room.value?.name }}.</p>
    <p v-if="t.error.value" role="alert" class="talk-note font-bold text-error">{{ t.error.value }}</p>
    <p v-else-if="!t.online.value" role="status" class="talk-note">Reconnecting…</p>
    <form class="talk-say" @submit.prevent="say()">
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
      /><button class="btn btn-primary" :disabled="!t.online.value || !!t.pending.value || !t.draft.value.trim()">
        Send</button
      ><button
        v-if="isDm && t.state.value.rooms.length > 1"
        type="button"
        class="btn"
        :disabled="!t.online.value || !!t.pending.value || !t.draft.value.trim()"
        @click="say(true)"
      >
        To all rooms
      </button>
    </form>
  </div>
</template>
