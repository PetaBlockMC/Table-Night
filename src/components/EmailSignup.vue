<script setup lang="ts">
import { ref } from 'vue'
import TurnstileBox from './TurnstileBox.vue'
import { api, message } from '../lib/api'
import { ask } from '../lib/ask'
import type { State } from '../../shared/types'
const props = defineProps<{ token: string; subscription: State['subscription']; viaEmail?: boolean }>()
const emit = defineEmits<{ refresh: [] }>()
const email = ref(''),
  check = ref(''),
  error = ref(''),
  busy = ref(false),
  editing = ref(false),
  news = ref(true)
const widget = ref<InstanceType<typeof TurnstileBox>>()
async function run(fn: () => Promise<unknown>) {
  busy.value = true
  error.value = ''
  try {
    await fn()
    editing.value = false
    email.value = ''
    emit('refresh')
  } catch (e) {
    error.value = message(e)
  } finally {
    busy.value = false
    widget.value?.reset()
  }
}
const join = () =>
  run(() => api('POST', '/subscribe', props.token, { email: email.value, news: news.value, turnstile: check.value }))
/** The tick follows the server, not the click. */
function setNews(e: Event) {
  const box = e.target as HTMLInputElement,
    on = box.checked
  box.checked = !on
  void run(() => api('PATCH', '/subscribe', props.token, { news: on }))
}
function edit() {
  news.value = props.subscription?.news ?? true
  editing.value = true
}
/** Only an address that is in use is worth asking about. */
async function leave() {
  const s = props.subscription
  if (s?.active && !(await ask('Remove your email address? It could no longer recover this game.', 'Remove'))) return
  return run(() => api('DELETE', '/subscribe', props.token))
}
const callOff = () => run(() => api('DELETE', '/subscribe?pending=1', props.token))
</script>
<template>
  <div>
    <section class="room space-y-3 p-5">
      <h2 class="text-3xl">Your email</h2>
      <p v-if="viaEmail">
        Open this game with your own private link to change your email address. The link in your email can't.
      </p>
      <template v-else-if="subscription && !editing">
        <p v-if="subscription.recovers">
          <b>{{ subscription.email }}</b> can recover this game if you lose your link.
        </p>
        <p v-else-if="subscription.active">
          <b>{{ subscription.email }}</b> is for game news only. Set up recovery, so it can also get you back in if you
          lose your link.
        </p>
        <p v-if="subscription.pending || !subscription.active">
          Check <b>{{ subscription.pending ?? subscription.email }}</b> for a confirmation link. It works for 2 days.
        </p>
        <label v-if="subscription.active" class="flex items-center gap-3"
          ><input type="checkbox" class="toggle" :checked="subscription.news" :disabled="busy" @change="setNews" />
          Email me game news</label
        >
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-sm" :disabled="busy" @click="edit">
            {{
              !subscription.active ? 'Try again' : subscription.recovers ? 'Change address' : 'Set up recovery'
            }}</button><button
            v-if="subscription.pending"
            class="btn btn-sm btn-ghost"
            :disabled="busy"
            @click="callOff"
          >
            Cancel change</button
          ><button class="btn btn-sm btn-ghost" :disabled="busy" @click="leave">
            {{ subscription.active ? 'Remove my address' : 'Cancel' }}
          </button>
        </div>
      </template>
      <form v-else class="space-y-3" @submit.prevent="join">
        <p v-if="subscription?.active">Your current address stays until you confirm the new one.</p>
        <label class="block"
          ><span class="font-bold">Email</span
          ><input v-model="email" type="email" required maxlength="254" autocomplete="email" class="input mt-1 w-full"
        /></label>
        <label class="flex items-center gap-3"
          ><input v-model="news" type="checkbox" class="checkbox" /> Email me game news</label
        >
        <TurnstileBox ref="widget" v-model="check" action="subscribe" quiet />
        <div class="flex gap-2">
          <button class="btn btn-primary" :disabled="busy || !check">Save my email</button
          ><button v-if="editing" type="button" class="btn btn-ghost" @click="editing = false">Cancel</button>
        </div>
        <p class="text-sm">
          Lets you recover this game if you lose your link. Nobody else, including the DM, sees your address.
        </p>
      </form>
      <p v-if="error" role="alert" class="font-bold text-error">{{ error }}</p>
    </section>
  </div>
</template>
