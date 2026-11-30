<script setup lang="ts">
import type { Demo } from '../lib/demo'
defineProps<{ demo: Demo }>()
</script>
<template>
  <div class="join shrink-0" role="group" aria-label="See the demo as">
    <button
      v-for="as in [true, false]"
      :key="String(as)"
      type="button"
      class="btn btn-sm join-item"
      :class="demo.dm.value === as && 'btn-primary'"
      :aria-pressed="demo.dm.value === as"
      @click="demo.see(as)"
    >
      {{ as ? 'As the DM' : 'As a player' }}
    </button>
  </div>
</template>
