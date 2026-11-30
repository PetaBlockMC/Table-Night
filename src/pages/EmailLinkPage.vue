<script setup lang="ts">
import { ref } from 'vue'
import { api, message } from '../lib/api'
const props = defineProps<{ kind: 'confirm' | 'leave'; token: string }>()
const done = ref(false),
  news = ref(false),
  recovers = ref(false),
  busy = ref(false),
  error = ref('')
async function go() {
  busy.value = true
  error.value = ''
  try {
    const r = await api<{ news?: boolean; recovers?: boolean }>(
      'POST',
      props.kind === 'confirm' ? '/confirm' : '/unsubscribe',
      undefined,
      {
        key: props.token,
      },
    )
    news.value = !!r.news
    recovers.value = !!r.recovers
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
          ><h1 class="text-4xl">{{ kind === 'confirm' ? 'Address confirmed' : 'Unsubscribed' }}</h1>
          <p>
            {{
              kind === 'confirm'
                ? `${recovers ? 'If you lose your link, this address can recover your game.' : ''}${news ? ' Game news will come here.' : ''}`
                : 'No more game news will come. To remove your address altogether, open your game and go to Your email.'
            }}
          </p></template
        >
        <template v-else
          ><h1 class="text-4xl">{{ kind === 'confirm' ? 'Confirm your email' : 'Stop game emails' }}</h1>
          <p>
            {{
              kind === 'confirm'
                ? 'This connects your address to your game, to recover it if you lose your link and for its news if you asked for that.'
                : 'No more news from this game will come to your address.'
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
