<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { pretty } from '../../shared/dates'
const props = defineProps<{ date: string; subscribers: number; busy: boolean }>()
const emit = defineEmits<{ remove: [notify: boolean]; keep: [] }>()
const notify = ref(props.subscribers > 0),
  keep = ref<HTMLButtonElement>()
onMounted(() => keep.value?.focus())
</script>
<template>
  <form
    class="mt-3 w-full space-y-3 border-2 border-error p-3"
    @submit.prevent="emit('remove', notify)"
    @keydown.esc="emit('keep')"
  >
    <p class="font-bold">Remove the game on {{ pretty(date) }}?</p>
    <label v-if="subscribers" class="flex items-center gap-2"
      ><input v-model="notify" type="checkbox" class="checkbox" /> Email {{ subscribers }} subscriber{{
        subscribers === 1 ? '' : 's'
      }}
      that it's off</label
    >
    <div class="flex gap-2">
      <button class="btn btn-sm btn-error" :disabled="busy">Remove game</button
      ><button ref="keep" type="button" class="btn btn-sm" @click="emit('keep')">Keep it</button>
    </div>
  </form>
</template>
