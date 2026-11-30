<script setup lang="ts">
import { ref } from 'vue'
import { api, message } from '../lib/api'
const props = defineProps<{ kind: 'confirm' | 'leave'; token: string }>()
const done = ref(false),
  busy = ref(false),
  error = ref('')
async function go() {
  busy.value = true
  error.value = ''
  try {
    await api('POST', props.kind === 'confirm' ? '/confirm' : '/unsubscribe', undefined, { key: props.token })
    done.value = true
  } catch (e) {
    error.value = message(e)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <main class="mx-auto max-w-xl px-4 py-16">
    <div class="rock">
      <div class="room space-y-4 p-6">
        <template v-if="done"
          ><h1 class="text-4xl">{{ kind === 'confirm' ? "You're on the list" : 'Unsubscribed' }}</h1>
          <p>
            {{ kind === 'confirm' ? 'Game updates will come to this address.' : 'Your address has been deleted.' }}
          </p></template
        >
        <template v-else
          ><h1 class="text-4xl">{{ kind === 'confirm' ? 'Confirm game emails' : 'Stop game emails' }}</h1>
          <p>
            {{
              kind === 'confirm'
                ? 'Get emails about game nights and updates from your DM.'
                : 'This removes your address from the list.'
            }}
          </p>
          <button class="btn btn-primary" :disabled="busy" @click="go">
            {{ kind === 'confirm' ? 'Confirm my email' : 'Unsubscribe' }}
          </button></template
        >
        <p v-if="error" role="alert" class="font-bold text-error">{{ error }}</p>
      </div>
    </div>
  </main>
</template>
