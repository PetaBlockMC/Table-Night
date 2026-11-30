<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import TalkRoom from './TalkRoom.vue'
import TalkRooms from './TalkRooms.vue'
import { pin, type Talk } from '../lib/talk'
import type { Member } from '../../shared/types'
/** The chat along the bottom of every screen. Its tabs are the rooms. */
const props = defineProps<{ talk: Talk; isDm: boolean; onTab: boolean; members?: Member[] }>()
const emit = defineEmits<{ full: [] }>()
const t = props.talk
const up = ref(false),
  all = ref<HTMLElement>(),
  bar = ref<HTMLElement>(),
  body = ref<InstanceType<typeof TalkRoom>>()
async function choose(id: string) {
  t.look(id)
  if (props.onTab || (up.value && id === t.view.value)) return
  up.value = true
  await nextTick()
  body.value?.focus()
}
function fold() {
  up.value = !up.value
  if (!up.value) bar.value?.querySelector<HTMLElement>('.talk-fold')?.focus()
}
watch(
  () => props.onTab,
  (on) => on && (up.value = false),
)
// The buttons that float above the page stand on the bar.
let size: ResizeObserver
onMounted(() => {
  size = new ResizeObserver(() =>
    document.documentElement.style.setProperty('--dock', `${all.value?.offsetHeight ?? 0}px`),
  )
  size.observe(all.value!)
})
onUnmounted(() => {
  size.disconnect()
  document.documentElement.style.removeProperty('--dock')
})
</script>
<template>
  <section ref="all" class="talk-dock" aria-label="Table talk" @keydown.esc="up && fold()">
    <div v-if="up && !onTab" class="talk-sheet">
      <div class="talk-head">
        <b class="min-w-0 flex-1 truncate">{{ t.room.value?.name }}</b>
        <button type="button" class="btn btn-sm btn-ghost" @click="emit('full')">Full view</button
        ><button type="button" class="btn btn-sm btn-ghost" @click="pin(false)">Unpin</button>
      </div>
      <TalkRoom ref="body" :talk="t" :is-dm="isDm" :members="members" />
    </div>
    <div ref="bar" class="talk-bar">
      <div class="talk-doors"><TalkRooms :talk="t" :is-dm="isDm" :here="up || onTab" @choose="choose" /></div>
      <button v-if="!onTab" type="button" class="btn btn-sm talk-fold" :aria-expanded="up" @click="fold">
        {{ up ? 'Hide' : 'Show' }}
      </button>
    </div>
  </section>
</template>
