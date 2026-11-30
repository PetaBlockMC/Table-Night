<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import TurnstileBox from '../components/TurnstileBox.vue'
import { setTheme, startTheme } from '../lib/theme'
import type { Theme } from '../../shared/themes'
import { api, message } from '../lib/api'
const props = defineProps<{ token: string }>()
const info = ref<{ name: string; year: number; open: boolean; theme: Theme }>()
const name = ref(''),
  error = ref(''),
  busy = ref(false)
const check = ref(''),
  widget = ref<InstanceType<typeof TurnstileBox>>()
let gone = false
onUnmounted(() => (gone = true))
onMounted(async () => {
  try {
    info.value = await api('GET', '/join', props.token)
    if (!gone) setTheme(info.value!.theme)
  } catch (e) {
    error.value = message(e)
    if (!gone) startTheme(false)
  }
})
async function join() {
  busy.value = true
  error.value = ''
  try {
    const { token } = await api<{ token: string }>('POST', '/join', props.token, {
      name: name.value,
      turnstile: check.value,
    })
    location.replace(`#/me/${token}`)
  } catch (e) {
    error.value = message(e)
    widget.value?.reset()
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="doors" :class="(info || error) && 'open'" aria-hidden="true"><i /><i /></div>
  <main class="mx-auto max-w-xl px-4 py-16">
    <div class="rock">
      <div class="room space-y-4 p-6">
        <template v-if="info">
          <p>You're invited to join</p>
          <h1 class="!mt-0 text-5xl break-words">{{ info.name }}</h1>
          <p>Add your name, then mark the {{ info.year }} nights you can play.</p>
          <form v-if="info.open" class="space-y-4" @submit.prevent="join">
            <label class="block"
              ><span class="font-bold">Your name</span
              ><input v-model="name" required maxlength="30" autocomplete="off" class="input mt-1 w-full"
            /></label>
            <TurnstileBox ref="widget" v-model="check" action="join" />
            <button class="btn btn-primary btn-block" :disabled="busy || !check">Join the party</button>
            <p class="text-sm">Already joined? Use the private link you saved, or ask your DM for a new one.</p>
          </form>
          <p v-else class="font-bold">This party is closed to new players. Ask your DM for a private link.</p>
        </template>
        <p v-else-if="!error">Opening the door…</p>
        <p v-if="error" role="alert" class="font-bold text-error">{{ error }}</p>
      </div>
    </div>
  </main>
</template>
