<script setup lang="ts">
import type { Draft } from '../lib/draft'
defineProps<{ draft: Draft; version: number }>()
const emit = defineEmits<{ restore: []; discard: [] }>()
const when = (at: number) => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
</script>
<template>
  <div class="space-y-3 border-2 border-primary p-4">
    <p>
      You have unsaved writing from {{ when(draft.at)
      }}<template v-if="draft.title"
        >: <b class="break-words">{{ draft.title }}</b></template
      >. <template v-if="draft.version !== version">It has changed since. Restoring lets you copy your words.</template>
    </p>
    <div class="flex gap-2">
      <button type="button" class="btn btn-primary" @click="emit('restore')">Restore</button
      ><button type="button" class="btn btn-ghost" @click="emit('discard')">Discard</button>
    </div>
  </div>
</template>
