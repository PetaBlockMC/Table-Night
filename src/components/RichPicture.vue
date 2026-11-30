<script setup lang="ts">
import { ref } from 'vue'
defineProps<{ id: string; alt: string; width: number; height: number; caption: string }>()
const gone = ref(false)
</script>
<template>
  <figure>
    <p v-if="gone" class="text-sm italic">Picture removed</p>
    <img v-else :src="`/i/${id}`" :alt="alt" :width="width" :height="height" loading="lazy" @error="gone = true" />
    <figcaption v-if="caption">{{ caption }}</figcaption>
  </figure>
</template>
