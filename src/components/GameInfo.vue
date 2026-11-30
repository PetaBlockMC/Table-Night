<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import RichText from './RichText.vue'
import { api, message } from '../lib/api'
import type { State } from '../../shared/types'
const props = defineProps<{ state: State; token: string }>()
const emit = defineEmits<{ refresh: [] }>()
const draft = ref<string | null>(null),
  busy = ref(false),
  error = ref('')
async function save() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await api('PATCH', '/dm/campaign', props.token, { info: draft.value })
    draft.value = null
    emit('refresh')
  } catch (e) {
    error.value = message(e)
  } finally {
    busy.value = false
  }
}
// Long info is cut to a few lines of introduction until opened.
const open = ref(false),
  long = ref(false),
  intro = ref<HTMLElement>()
const measure = () => {
  if (intro.value) long.value = intro.value.scrollHeight > intro.value.clientHeight + 1
}
watch([() => props.state.campaign.info, draft, open], () => nextTick(measure))
onMounted(() => {
  measure()
  void document.fonts?.ready.then(measure)
  addEventListener('resize', measure)
})
onUnmounted(() => removeEventListener('resize', measure))
</script>
<template>
  <section v-if="state.campaign.info || state.me.isDm" aria-label="Game info">
    <form v-if="draft !== null" class="room sheet space-y-3 p-4" @submit.prevent="save">
      <textarea
        v-model="draft"
        maxlength="5000"
        rows="8"
        class="textarea w-full"
        aria-label="Game info"
        placeholder="Setting, house rules, what to bring, links"
      />
      <p v-if="error" role="alert" class="font-bold text-error">{{ error }}</p>
      <div class="flex gap-2">
        <button class="btn btn-primary" :disabled="busy">Save info</button
        ><button type="button" class="btn btn-ghost" @click="draft = null">Cancel</button>
      </div>
    </form>
    <div v-else class="room sheet flex flex-wrap items-end justify-between gap-3 p-4">
      <div
        v-if="state.campaign.info"
        id="game-info"
        ref="intro"
        class="min-w-0 flex-[1_1_24rem]"
        :class="{ 'line-clamp-3': !open }"
      >
        <RichText :text="state.campaign.info" />
      </div>
      <p v-else class="min-w-0 flex-[1_1_24rem]">Add the setting, house rules and what to bring.</p>
      <p v-if="state.me.isDm || long || open" class="flex flex-wrap gap-2">
        <button
          v-if="long || open"
          class="btn btn-sm"
          :aria-expanded="open"
          aria-controls="game-info"
          @click="open = !open"
        >
          {{ open ? 'Show less' : 'Read more' }}</button><button
          v-if="state.me.isDm"
          class="btn btn-sm"
          @click="draft = state.campaign.info"
        >
          {{ state.campaign.info ? 'Edit info' : 'Add info' }}
        </button>
      </p>
    </div>
  </section>
</template>
