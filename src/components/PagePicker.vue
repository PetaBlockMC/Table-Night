<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { api, message } from '../lib/api'
import type { WikiEntry, WikiSection } from '../../shared/types'
const props = defineProps<{ token: string }>()
const emit = defineEmits<{ pick: [page: WikiEntry]; close: [] }>()
const pages = ref<WikiEntry[] | null>(null),
  error = ref(''),
  filter = ref(''),
  field = ref<HTMLInputElement>()
async function load() {
  error.value = ''
  try {
    const { sections } = await api<{ sections: WikiSection[] }>('GET', '/wiki', props.token)
    pages.value = sections.flatMap((s) => s.pages)
  } catch (e) {
    error.value = message(e)
  }
}
onMounted(() => {
  field.value?.focus()
  void load()
})
const matches = computed(() => {
  const q = filter.value.trim().toLowerCase()
  return (pages.value ?? []).filter((p) => p.title.toLowerCase().includes(q))
})
function pickFirst() {
  if (matches.value[0]) emit('pick', matches.value[0])
}
</script>
<template>
  <div class="page-picker border-b border-base-300 p-2" @keydown.esc="emit('close')">
    <div class="flex gap-2">
      <input
        ref="field"
        v-model="filter"
        class="input min-w-0 flex-1"
        maxlength="80"
        placeholder="Find a page"
        aria-label="Find a page to link"
        @keydown.enter.prevent="pickFirst"
      /><button type="button" class="btn btn-ghost" @click="emit('close')">Cancel</button>
    </div>
    <p v-if="error" role="alert" class="mt-2 font-bold text-error">{{ error }}</p>
    <p v-else-if="!pages" class="mt-2">Finding pages…</p>
    <p v-else-if="!matches.length" role="status" class="mt-2">
      {{ pages.length ? 'No pages match.' : 'The wiki has no pages yet.' }}
    </p>
    <ul v-else class="mt-2 max-h-60 overflow-y-auto">
      <li v-for="p in matches" :key="p.id">
        <button type="button" class="wiki-entry" @click="emit('pick', p)">
          {{ p.title }} <span v-if="p.hidden" class="hidden-label">Hidden</span>
        </button>
      </li>
    </ul>
  </div>
</template>
