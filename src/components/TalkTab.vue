<script setup lang="ts">
import TalkDesk from './TalkDesk.vue'
import TalkRoom from './TalkRoom.vue'
import TalkRooms from './TalkRooms.vue'
import VoiceBar from './VoiceBar.vue'
import { computed, watch } from 'vue'
import { pin, pinned, type Talk } from '../lib/talk'
import type { Member } from '../../shared/types'
const props = defineProps<{ talk: Talk; isDm: boolean; members: Member[]; me: string }>()
const t = props.talk
const emit = defineEmits<{ refresh: [] }>()
/** Someone who joined the party since this page was loaded. */
const asked = new Set<string>()
watch(
  () => [...(t.state.value.online ?? []), ...t.state.value.rooms.flatMap((r) => r.here)],
  (ids) => {
    const fresh = ids.filter((id) => !asked.has(id) && !props.members.some((m) => m.id === id))
    for (const id of fresh) asked.add(id)
    if (fresh.length) emit('refresh')
  },
  { immediate: true },
)
/** Others in the room on screen. */
const company = computed(() => {
  const ids = (t.room.value?.here ?? []).filter((id) => id !== props.me)
  return ids.flatMap((id) => props.members.find((m) => m.id === id)?.name ?? [])
})
</script>
<template>
  <div v-if="t.ended.value" class="rock">
    <section class="room p-5">
      <h2 class="text-3xl">Table talk</h2>
      <p class="mt-2" role="alert">This page is no longer connected. Reload it to come back.</p>
    </section>
  </div>
  <div v-else-if="!t.state.value.open" class="rock">
    <section class="room p-5">
      <h2 class="text-3xl">Table talk</h2>
      <template v-if="isDm">
        <p class="mt-2 max-w-prose">
          A live chat with voice for game time, with open rooms, private rooms, and you moving people between them.
          Players see it the moment you open it. Messages are deleted when you close it, or after a day without one.
        </p>
        <button class="btn btn-primary mt-4" :disabled="!t.online.value" @click="t.send({ t: 'open' })">
          {{ t.online.value ? 'Open the chat' : 'Connecting…' }}
        </button>
        <p v-if="t.error.value" role="alert" class="mt-2 font-bold text-error">{{ t.error.value }}</p>
      </template>
      <p v-else class="mt-2" role="status">
        {{ t.online.value ? "The DM hasn't opened the chat." : 'Connecting…' }}
      </p>
    </section>
  </div>
  <div v-else class="talk-tab" :class="isDm && 'desk'">
    <div class="rock">
      <section class="room flex h-[min(46rem,78dvh)] min-h-96 flex-col" aria-label="Table talk">
        <header class="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-2">
          <div class="min-w-0">
            <h2 class="text-3xl">Table talk</h2>
            <p class="text-sm">
              {{ company.length ? `Here: ${company.join(', ')}` : 'No one else is in this room.' }}
              {{ isDm ? '' : 'The DM can read every room.' }}
            </p>
          </div>
          <button class="btn btn-sm" :aria-pressed="pinned" @click="pin(!pinned)">
            {{ pinned ? 'Unpin from screen' : 'Pin to screen' }}
          </button>
        </header>
        <div class="talk-doors"><TalkRooms :talk="t" :is-dm="isDm" @choose="t.look" /></div>
        <VoiceBar :talk="t" :is-dm="isDm" :members="members" :me="me" />
        <TalkRoom :talk="t" :is-dm="isDm" :members="members" />
      </section>
    </div>
    <div v-if="isDm" class="rock self-start">
      <section class="room p-5"><TalkDesk :talk="t" :members="members" /></section>
    </div>
  </div>
</template>
