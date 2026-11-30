<script setup lang="ts">
import { ref } from 'vue'
import PassImage from './PassImage.vue'
defineProps<{ id: string; alt: string; width: number; height: number; caption: string }>()
const gone = ref(false)
</script>
<template>
  <figure>
    <p v-if="gone" class="text-sm italic">Picture removed</p>
    <PassImage v-else :id="id" :alt="alt" :width="width" :height="height" loading="lazy" @gone="gone = true" />
    <figcaption v-if="caption">{{ caption }}</figcaption>
  </figure>
</template>
