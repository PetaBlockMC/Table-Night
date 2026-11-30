<script setup lang="ts">
import RichNodes from './RichNodes.vue'
import type { Doc } from '../../shared/richtext'
defineProps<{ doc: Doc }>()
/** A link to a wiki page was followed. */
const emit = defineEmits<{ page: [id: string] }>()
</script>
<template>
  <div class="prose-sheet"><RichNodes :nodes="doc.content" @page="emit('page', $event)" /></div>
</template>
