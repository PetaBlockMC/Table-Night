<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import CopyLink from '../components/CopyLink.vue'
import TurnstileBox from '../components/TurnstileBox.vue'
import { api, linkFor, message } from '../lib/api'
import { ask } from '../lib/ask'

/** Without a key: ask for the email. With the emailed key: the games it opens. */
const props = defineProps<{ token: string }>()
interface Game {
  member: string
  campaign: string
  year: number
  name: string
  isDm: boolean
}
const email = ref(''),
  check = ref(''),
  sent = ref(false),
  busy = ref(false),
  error = ref(''),
  widget = ref<InstanceType<typeof TurnstileBox>>()
const page = ref<{ key: string; games: Game[] }>(),
  /** New links, by player. Only ever kept here. */
  links = ref<Record<string, string>>({})
// Closing or reloading the page loses them.
const onLeave = (e: BeforeUnloadEvent) => {
  if (Object.keys(links.value).length) e.preventDefault()
}
onMounted(() => addEventListener('beforeunload', onLeave))
onUnmounted(() => removeEventListener('beforeunload', onLeave))
async function run(fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await fn()
  } catch (e) {
    error.value = message(e)
    widget.value?.reset()
  } finally {
    busy.value = false
  }
}
const request = () =>
  run(async () => {
    await api('POST', '/recover', undefined, { email: email.value, turnstile: check.value })
    sent.value = true
  })
const open = () =>
  run(async () => {
    page.value = await api('POST', '/recover/open', undefined, { key: props.token })
  })
async function renew(g: Game) {
  if (!(await ask(`Make a new link for ${g.name} in ${g.campaign}? The old link stops working.`, 'Make new link')))
    return
  return run(async () => {
    const { token } = await api<{ token: string }>('POST', '/recover/link', undefined, {
      key: page.value!.key,
      member: g.member,
    })
    links.value[g.member] = linkFor('me', token)
  })
}
async function forget(g: Game) {
  if (!(await ask(`Remove your email address from ${g.campaign}? It could no longer recover that game.`, 'Remove')))
    return
  return run(async () => {
    await api('POST', '/recover/forget', undefined, { key: page.value!.key, member: g.member })
    page.value!.games = page.value!.games.filter((x) => x.member !== g.member)
  })
}
/** Just the part after the origin, so it opens here. */
const path = (url: string) => url.slice(location.origin.length)
</script>
<template>
  <main class="mx-auto max-w-2xl px-4 py-16">
    <div class="rock">
      <div class="room space-y-4 p-6">
        <h1 class="text-4xl">Recover my games</h1>
        <template v-if="page">
          <p v-if="!page.games.length">No games are connected to your address any more.</p>
          <template v-else>
            <p>A new link replaces the old one. It is shown only here, so save it.</p>
            <ul class="divide-y divide-base-300">
              <li v-for="g in page.games" :key="g.member" class="space-y-2 py-3">
                <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <span class="min-w-0 flex-[1_1_12rem] break-words"
                    ><b class="text-xl">{{ g.campaign }}</b
                    ><br />{{ g.year }}, as {{ g.name }}{{ g.isDm ? ', DM' : '' }}</span
                  >
                  <template v-if="!links[g.member]"
                    ><button type="button" class="btn btn-primary" :disabled="busy" @click="renew(g)">
                      Make new link</button
                    ><button type="button" class="btn btn-sm btn-ghost" :disabled="busy" @click="forget(g)">
                      Remove my address
                    </button></template
                  ><a v-else class="btn btn-primary" :href="path(links[g.member]!)">Open the game</a>
                </div>
                <CopyLink
                  v-if="links[g.member]"
                  :url="links[g.member]!"
                  :label="`New private link for ${g.name} in ${g.campaign}`"
                />
              </li>
            </ul>
          </template>
        </template>
        <template v-else-if="token">
          <p>This link works once. Have somewhere ready to save your new links.</p>
          <button type="button" class="btn btn-primary" :disabled="busy" @click="open">Show my games</button>
        </template>
        <p v-else-if="sent" role="status">
          If that address is on any games, we've sent it a link. It works once, within 30 minutes. We send up to 5 a
          day.
        </p>
        <form v-else class="space-y-4" @submit.prevent="request">
          <p>Lost your private link? If you confirmed an email address in your game, we can send you a way back in.</p>
          <label class="block"
            ><span class="font-bold">Email</span
            ><input
              v-model="email"
              type="email"
              required
              maxlength="254"
              autocomplete="email"
              class="input mt-1 w-full"
          /></label>
          <TurnstileBox ref="widget" v-model="check" action="recover" />
          <button class="btn btn-primary" :disabled="busy || !check">Send the link</button>
          <p class="text-sm">No address in your game? Ask your DM for a new link.</p>
        </form>
        <template v-if="error">
          <p role="alert" class="font-bold text-error">{{ error }}</p>
          <p v-if="token && !page"><a class="link" href="#/recover">Ask for a new email</a></p>
        </template>
      </div>
    </div>
  </main>
</template>
