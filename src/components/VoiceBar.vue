<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import PartyFace from './PartyFace.vue'
import { keyOf } from '../lib/voice'
import type { Talk } from '../lib/talk'
import type { Member } from '../../shared/types'
/** Voice for the room: who is in it, and your own controls. */
const props = withDefaults(defineProps<{ talk: Talk; isDm: boolean; members?: Member[]; me?: string }>(), {
  members: () => [],
  me: '',
})
const t = props.talk,
  v = t.voice
const on = computed(() => v.status.value !== 'off'),
  tuning = ref(false),
  bar = ref<HTMLElement>()
// The button just pressed is gone: its opposite takes its place.
watch(on, async () => {
  const held = bar.value?.contains(document.activeElement)
  await nextTick()
  if (held) bar.value?.querySelector<HTMLElement>('[data-door]')?.focus()
})
const nameOf = (id: string) => props.members.find((m) => m.id === id)?.name ?? 'Someone'
/** The room your voice is in, or the one on screen if it is in none. */
const room = computed(() => t.state.value.rooms.find((r) => r.id === (on.value && v.room.value)) ?? t.room.value)
const people = computed(() =>
  (room.value?.voice ?? []).map((p) => {
    const mine = p.id === props.me && p.dm === props.isDm,
      caller = v.callers.value.find((c) => c.member === p.id && c.dm === p.dm)
    return {
      ...p,
      mine,
      key: keyOf({ member: p.id, dm: p.dm }),
      name: nameOf(p.id),
      avatar: props.members.find((m) => m.id === p.id)?.avatar,
      speaking: on.value && v.speaking.has(keyOf({ member: p.id, dm: p.dm })),
      muted: mine && on.value ? v.muted.value : p.muted,
      waiting: v.status.value === 'on' && !mine && !!caller && !v.reached.has(caller.id),
    }
  }),
)
const others = computed(() => v.callers.value.filter((c) => c.hear))
/** The DM, speaking to every room from another. */
const above = computed(() =>
  others.value.find((c) => c.dm && !room.value?.voice?.some((p) => p.dm && p.id === c.member)),
)
const about = (p: { name: string; speaking: boolean; muted: boolean; waiting: boolean }) =>
  p.name + (p.waiting ? ', connecting' : p.muted ? ', muted' : p.speaking ? ', speaking' : '')
</script>
<template>
  <div v-if="t.state.value.calls || on" ref="bar" class="voice" role="group" aria-label="Voice">
    <ul v-if="people.length" class="voice-faces" aria-label="In voice">
      <li
        v-for="p in people"
        :key="p.key"
        :class="{ speaking: p.speaking, waiting: p.waiting, muted: p.muted }"
        :title="about(p)"
      >
        <PartyFace :id="p.id" :name="p.name" :avatar="p.avatar" /><span class="sr-only">{{ about(p) }}</span>
      </li>
    </ul>
    <span v-if="v.status.value === 'joining'" class="text-sm" role="status">Connecting…</span>
    <span v-else-if="above" class="text-sm" role="status">{{ nameOf(above.member) }} can speak to every room</span>
    <span v-else-if="isDm && on" class="min-w-0 truncate text-sm">Your voice: {{ room?.name }}</span>
    <span class="flex-1" />
    <button
      v-if="!on"
      type="button"
      class="btn btn-sm"
      :disabled="!t.online.value"
      data-door
      @click="v.join(isDm ? t.view.value : undefined, keyOf({ member: me, dm: isDm }))"
    >
      Join voice
    </button>
    <template v-else>
      <button v-if="v.silent.value" type="button" class="btn btn-sm btn-primary" @click="v.unsilence()">
        Turn on sound
      </button>
      <button
        type="button"
        class="btn btn-sm"
        :class="!v.muted.value && 'btn-primary'"
        :disabled="v.status.value !== 'on' && !v.mic.value"
        @click="v.toggle()"
      >
        {{ v.muted.value ? 'Unmute' : 'Mute' }}
      </button>
      <template v-if="isDm && v.status.value === 'on'">
        <button
          v-if="t.view.value !== v.room.value"
          type="button"
          class="btn btn-sm"
          :aria-label="`Talk in ${t.room.value?.name}`"
          @click="v.stand(t.view.value)"
        >
          Talk here
        </button>
        <button
          v-if="t.state.value.rooms.length > 1 || v.aloud.value"
          type="button"
          class="btn btn-sm"
          :class="v.aloud.value && 'btn-secondary'"
          :aria-pressed="v.aloud.value"
          @click="v.shout(!v.aloud.value)"
        >
          Speak to all
        </button>
      </template>
      <button
        v-if="others.length && v.tunable"
        type="button"
        class="btn btn-sm btn-ghost"
        :aria-expanded="tuning"
        @click="tuning = !tuning"
      >
        Volume
      </button>
      <button type="button" class="btn btn-sm btn-ghost text-error" data-door @click="v.leave()">Leave voice</button>
    </template>
    <div v-if="on && tuning && others.length" class="voice-tune">
      <label v-for="c in others" :key="c.id"
        ><span class="truncate">{{ nameOf(c.member) }}</span
        ><input
          type="range"
          class="range range-sm"
          min="0"
          max="1"
          step="0.05"
          :aria-label="`Volume for ${nameOf(c.member)}`"
          :value="v.volumes[keyOf(c)] ?? 1"
          @input="v.volume(keyOf(c), Number(($event.target as HTMLInputElement).value))"
      /></label>
    </div>
    <p v-if="v.note.value" role="status" class="flex w-full items-center gap-2 text-sm font-bold">
      <span class="flex-1">{{ v.note.value }}</span><button type="button" class="btn btn-sm" @click="v.note.value = ''">
        OK
      </button>
    </p>
  </div>
</template>
