<script setup lang="ts">
import { ref } from 'vue'
import { api, message } from '../lib/api'
import { art } from '../lib/theme'
import { THEMES, type Theme } from '../../shared/themes'
const props = defineProps<{ theme: Theme; token: string }>()
const emit = defineEmits<{ refresh: [] }>()
const list = Object.entries(THEMES) as [Theme, (typeof THEMES)[Theme]][]
const saving = ref<Theme>(),
  error = ref('')
async function choose(t: Theme) {
  if (saving.value || t === props.theme) return
  saving.value = t
  error.value = ''
  try {
    await api('PATCH', '/dm/campaign', props.token, { theme: t })
    emit('refresh')
  } catch (e) {
    error.value = message(e)
  } finally {
    saving.value = undefined
  }
}
</script>
<template>
  <section class="room space-y-3 p-5">
    <h2 class="text-3xl">Theme</h2>
    <p>The whole party sees the one you choose.</p>
    <p v-if="error" role="alert" class="font-bold text-error">{{ error }}</p>
    <ul class="theme-list">
      <li v-for="[id, x] in list" :key="id">
        <button
          type="button"
          class="theme-card"
          :aria-pressed="id === theme"
          :aria-disabled="!!saving"
          @click="choose(id)"
        >
          <img :src="art('thumb', id)" alt="" width="480" height="206" loading="lazy" />
          <span class="block p-3"
            ><b class="block text-xl">{{ x.name }}</b
            ><span class="block">{{ x.about }}</span
            ><span v-if="id === theme || saving === id" class="mt-1 block font-bold text-primary">{{
              saving === id ? 'Saving…' : 'In use'
            }}</span></span
          >
        </button>
      </li>
    </ul>
  </section>
</template>
