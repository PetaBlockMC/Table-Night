<script setup lang="ts">
import { ref } from 'vue'
import { api } from '../lib/api'
import { refocusMove } from '../lib/focus'
import { useRun } from '../lib/run'
import type { WikiSection } from '../../shared/types'
const props = defineProps<{ token: string; sections: WikiSection[]; load: () => Promise<void> }>()
const { error, run } = useRun(() => {})
const name = ref('')
const change = (method: string, path: string, body?: object) =>
  run(async () => {
    await api(method, `/dm/wiki/sections${path}`, props.token, ...(body ? [body] : []))
    await props.load()
  })
const add = () =>
  run(async () => {
    await api('POST', '/dm/wiki/sections', props.token, { name: name.value })
    name.value = ''
    await props.load()
  })
async function move(s: WikiSection, dir: 'up' | 'down') {
  await change('POST', `/${s.id}/move`, { dir })
  await refocusMove(s.id, dir)
}
async function remove(s: WikiSection) {
  await change('DELETE', `/${s.id}`)
  if (!error.value) added.value?.focus()
}
const added = ref<HTMLInputElement>()
function rename(s: WikiSection, e: Event) {
  const v = (e.target as HTMLInputElement).value.trim()
  if (v && v !== s.name) void change('PATCH', `/${s.id}`, { name: v })
}
</script>
<template>
  <div class="mt-3 space-y-3 border-2 border-primary p-3">
    <p v-if="error" role="alert" class="font-bold text-error">{{ error }}</p>
    <ul class="space-y-3">
      <li v-for="(s, i) in sections" :key="s.id">
        <input
          :value="s.name"
          class="input w-full"
          maxlength="40"
          :aria-label="`Name of ${s.name}`"
          @change="rename(s, $event)"
        />
        <div class="mt-1 flex gap-1">
          <button
            type="button"
            class="btn btn-sm"
            :data-move="`${s.id}:up`"
            :aria-label="`Move ${s.name} up`"
            :disabled="i === 0"
            @click="move(s, 'up')"
          >
            ↑</button
          ><button
            type="button"
            class="btn btn-sm"
            :data-move="`${s.id}:down`"
            :aria-label="`Move ${s.name} down`"
            :disabled="i === sections.length - 1"
            @click="move(s, 'down')"
          >
            ↓</button
          ><button
            type="button"
            class="btn btn-sm btn-ghost ml-auto"
            :class="!s.pages.length && 'text-error'"
            :aria-label="`Delete ${s.name}`"
            :title="s.pages.length ? 'Move or delete its pages first.' : undefined"
            :disabled="!!s.pages.length"
            @click="remove(s)"
          >
            Delete
          </button>
        </div>
      </li>
    </ul>
    <form class="flex gap-2" @submit.prevent="add">
      <input
        ref="added"
        v-model="name"
        required
        class="input min-w-0 flex-1"
        maxlength="40"
        placeholder="New section"
        aria-label="New section"
      /><button class="btn">Add</button>
    </form>
    <p class="text-sm">Only empty sections can be deleted.</p>
  </div>
</template>
