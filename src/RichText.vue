<script setup lang="ts">
import { computed } from 'vue'
const props = defineProps<{ text: string }>()
/** Plain text with https links made clickable. Never HTML. */
const parts = computed(() => props.text.split(/(https:\/\/[^\s<>"]*[^\s<>".,;:!?)])/g))
</script>
<template><p class="break-words whitespace-pre-wrap"><template v-for="(p, i) in parts" :key="i"><a v-if="i % 2" :href="p" target="_blank" rel="noopener noreferrer nofollow" class="link">{{ p }}</a><template v-else>{{ p }}</template></template></p></template>
