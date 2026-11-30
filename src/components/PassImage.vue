<script setup lang="ts">
import { ref, watch } from 'vue'
import { renewPass } from '../lib/pass'
defineOptions({ inheritAttrs: false })
const props = defineProps<{ id: string }>()
/** It fails even with a fresh pass. */
const emit = defineEmits<{ gone: [] }>()
const tries = ref(0),
  stuck = ref(false)
let renewed = false
watch(
  () => props.id,
  () => {
    renewed = stuck.value = false
  },
)
async function renew() {
  const id = props.id
  const ok = await renewPass()
  if (id !== props.id) return
  renewed = ok
  stuck.value = !ok
  if (ok) tries.value++
}
// An <img> can't say why it failed. A fresh pass, and whether one came, tells.
const failed = () => (renewed ? emit('gone') : void renew())
</script>
<template>
  <span v-if="stuck" class="inline-flex flex-wrap items-center gap-2 text-sm italic"
    >Couldn't load this picture. <button type="button" class="btn btn-sm" @click="renew">Try again</button></span
  >
  <img v-else :key="`${id} ${tries}`" v-bind="$attrs" :src="`/i/${id}`" @error="failed" @load="renewed = false" />
</template>
