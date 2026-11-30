<script setup lang="ts">
import { ref } from 'vue'
const props = defineProps<{ url: string; label: string }>()
const done = ref(false),
  field = ref<HTMLInputElement>()
async function copy() {
  try {
    await navigator.clipboard.writeText(props.url)
  } catch {
    field.value?.select()
    return
  }
  done.value = true
  setTimeout(() => (done.value = false), 1800)
}
</script>
<template>
  <div class="join w-full">
    <input
      ref="field"
      :value="url"
      readonly
      :aria-label="label"
      class="input join-item min-w-0 flex-1"
      @focus="field?.select()"
    />
    <button type="button" class="btn btn-primary join-item" @click="copy">{{ done ? 'Copied' : 'Copy link' }}</button>
  </div>
</template>
