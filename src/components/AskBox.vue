<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { asking } from '../lib/ask'
/** Where questions from lib/ask are shown. */
const box = ref<HTMLDialogElement>(),
  no = ref<HTMLButtonElement>()
watch(asking, async (q) => {
  await nextTick()
  if (q && !box.value?.open) box.value?.showModal()
  if (q) no.value?.focus()
  else box.value?.close()
})
// The browser may close it without a cancel.
const closed = () => {
  if (!box.value?.open) asking.value?.answer(false)
}
</script>
<template>
  <dialog ref="box" class="ask rock" aria-labelledby="ask-text" @cancel.prevent="asking?.answer(false)" @close="closed">
    <form v-if="asking" class="room space-y-4 p-5" @submit.prevent="asking.answer(true)">
      <p id="ask-text" class="text-lg">{{ asking.text }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button ref="no" type="button" class="btn" @click="asking.answer(false)">Cancel</button
        ><button class="btn btn-error">{{ asking.yes }}</button>
      </div>
    </form>
  </dialog>
</template>
