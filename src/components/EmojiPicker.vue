<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { findEmojis } from '../lib/emoji'
const emit = defineEmits<{ pick: [char: string]; close: [] }>()
const q = ref(''),
  field = ref<HTMLInputElement>()
const found = computed(() => findEmojis(q.value))
onMounted(() => field.value?.focus())
function first() {
  const e = found.value[0]?.list[0]
  if (e && q.value.trim()) emit('pick', e.char)
}
</script>
<template>
  <div class="emojis" role="dialog" aria-label="Emojis" @keydown.esc.stop.prevent="emit('close')">
    <div class="flex gap-2">
      <input
        ref="field"
        v-model="q"
        class="input input-sm min-w-0 flex-1"
        placeholder="Find an emoji"
        aria-label="Find an emoji"
        autocomplete="off"
        @keydown.enter.prevent="first"
      /><button type="button" class="btn btn-sm btn-ghost" @click="emit('close')">Close</button>
    </div>
    <div class="emoji-list">
      <p v-if="!found.length">None found.</p>
      <section v-for="g in found" :key="g.name" :aria-label="g.name">
        <h4>{{ g.name }}</h4>
        <div>
          <button
            v-for="e in g.list"
            :key="e.char"
            type="button"
            :aria-label="e.words"
            :title="e.words"
            @click="emit('pick', e.char)"
          >
            {{ e.char }}
          </button>
        </div>
      </section>
    </div>
  </div>
</template>
