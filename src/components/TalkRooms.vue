<script setup lang="ts">
import type { Talk } from '../lib/talk'
/** The rooms as a row of tabs. */
const props = defineProps<{ talk: Talk; isDm: boolean; here?: boolean }>()
const emit = defineEmits<{ choose: [id: string] }>()
const t = props.talk
const shut = (id: string) => !props.isDm && t.state.value.locked && id !== t.state.value.room
const count = (n: number) => (n > 99 ? '99+' : n)
</script>
<template>
  <button
    v-for="r in t.state.value.rooms"
    :key="r.id"
    type="button"
    class="talk-door"
    :class="{ on: here !== false && r.id === t.view.value }"
    :aria-current="here !== false && r.id === t.view.value"
    :disabled="shut(r.id)"
    @click="emit('choose', r.id)"
  >
    <svg v-if="!r.open" viewBox="0 0 12 14" class="lock" aria-hidden="true">
      <path d="M3 6V4a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.6" />
      <path d="M1.5 6h9v7h-9z" fill="currentColor" /></svg
    ><span v-if="!r.open" class="sr-only">Private: </span><span class="name">{{ r.name }}</span>
    <span v-if="r.here.length" class="here">{{ r.here.length }}<span class="sr-only"> here</span></span
    ><span v-if="t.unread(r.id)" class="new">{{ count(t.unread(r.id)) }}<span class="sr-only"> new</span></span>
  </button>
</template>
