<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import PassImage from './PassImage.vue'
/** Someone's avatar, or the first letter of their name on a colour of their own. Their name is always beside it. */
const props = defineProps<{ id: string; name: string; avatar?: string }>()
const gone = ref(false)
watch(
  () => props.avatar,
  () => (gone.value = false),
)
const hue = computed(() => [...props.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7))
const letter = computed(() => [...props.name.trim()][0]?.toUpperCase() ?? '?')
</script>
<template>
  <span class="face" aria-hidden="true">
    <PassImage v-if="avatar && !gone" :id="avatar" alt="" quiet @gone="gone = true" />
    <span v-else class="letter" :style="{ background: `hsl(${hue} 42% 30%)` }">{{ letter }}</span>
  </span>
</template>
