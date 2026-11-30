<script setup lang="ts">
import { ref, watch } from 'vue'
import { renewPass } from '../lib/pass'
defineOptions({ inheritAttrs: false })
const props = defineProps<{ id: string; /** Only decoration: one that can't be loaded just goes. */ quiet?: boolean }>()
/** It isn't there, even with a fresh pass. */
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
function giveUp() {
  if (props.quiet) emit('gone')
  else stuck.value = true
}
async function renew() {
  const id = props.id
  const ok = await renewPass()
  if (id !== props.id) return
  renewed = ok
  if (!ok) giveUp()
  else stuck.value = false
  if (ok) tries.value++
}
// An <img> can't say why it failed, so first try a fresh pass, then ask. It may be a rate limit or a lost connection.
async function failed() {
  if (!renewed) return renew()
  const id = props.id
  const status = await fetch(`/i/${id}`, { method: 'HEAD' }).then(
    (r) => r.status,
    () => 0,
  )
  if (id !== props.id) return
  if (status === 404) emit('gone')
  else giveUp()
}
</script>
<template>
  <span v-if="stuck" class="inline-flex flex-wrap items-center gap-2 text-sm italic"
    >Couldn't load this picture. <button type="button" class="btn btn-sm" @click="renew">Try again</button></span
  >
  <img v-else :key="`${id} ${tries}`" v-bind="$attrs" :src="`/i/${id}`" @error="failed" @load="renewed = false" />
</template>
