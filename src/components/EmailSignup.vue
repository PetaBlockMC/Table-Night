<script setup lang="ts">
import { ref } from 'vue'
import TurnstileBox from './TurnstileBox.vue'
import { api, message } from '../lib/api'
import type { State } from '../../shared/types'
const props = defineProps<{ token: string; subscription: State['subscription'] }>()
const emit = defineEmits<{ refresh: [] }>()
const email = ref(''),
  check = ref(''),
  error = ref(''),
  busy = ref(false),
  editing = ref(false)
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
const join = () => run(() => api('POST', '/subscribe', props.token, { email: email.value, turnstile: check.value }))
const leave = () => run(() => api('DELETE', '/subscribe', props.token))
</script>
<template>
  <div class="rock">
    <section class="room space-y-3 p-5">
      <h2 class="text-3xl">Email updates</h2>
      <template v-if="subscription && !editing">
        <p v-if="subscription.active">
          Updates go to <b>{{ subscription.email }}</b>.
        </p>
        <p v-else>
          Check <b>{{ subscription.email }}</b> for a confirmation link. It works for 2 days.
        </p>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-sm" :disabled="busy" @click="editing = true">
            {{ subscription.active ? 'Change address' : 'Try again' }}</button><button
            class="btn btn-sm btn-ghost"
            :disabled="busy"
            @click="leave"
          >
            {{ subscription.active ? 'Unsubscribe' : 'Cancel' }}
          </button>
        </div>
      </template>
      <form v-else class="space-y-3" @submit.prevent="join">
        <p v-if="subscription?.active">Emails pause until you confirm the new address.</p>
        <label class="block"
          ><span class="font-bold">Email</span
          ><input v-model="email" type="email" required maxlength="254" autocomplete="email" class="input mt-1 w-full"
        /></label>
        <TurnstileBox ref="widget" v-model="check" action="subscribe" quiet />
        <div class="flex gap-2">
          <button class="btn btn-primary" :disabled="busy || !check">Get updates</button
          ><button v-if="editing" type="button" class="btn btn-ghost" @click="editing = false">Cancel</button>
        </div>
        <p class="text-sm">Only for game news. Nobody else, including the DM, sees your address.</p>
      </form>
      <p v-if="error" role="alert" class="font-bold text-error">{{ error }}</p>
    </section>
  </div>
</template>
