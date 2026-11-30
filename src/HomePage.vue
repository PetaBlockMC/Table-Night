<script setup lang="ts">
import { ref, watch } from 'vue'
import PrefsFields from './PrefsFields.vue'
import TurnstileBox from './TurnstileBox.vue'
import { api, message } from './lib/api'
import { todayLocal, addDays } from '../shared/dates'
import type { Prefs } from '../shared/types'

const today = todayLocal(), thisYear = Number(today.slice(0, 4))
const year = ref(Number(today.slice(5, 7)) >= 10 ? thisYear + 1 : thisYear)
const startFor = (y: number) => {
  if (y > thisYear) return `${y}-01-08`
  const s = addDays(today, 14)
  return s.startsWith(String(y)) ? s : `${y}-12-31`
}
const name = ref(''), dmName = ref(''), error = ref(''), busy = ref(false)
const check = ref(''), widget = ref<InstanceType<typeof TurnstileBox>>()
const prefs = ref<Prefs>({ cadence: 'biweekly', startDate: startFor(year.value), startFlex: 7, weekdays: [5, 6], minPlayers: 0 })
watch(year, (y) => { prefs.value.startDate = startFor(y) })
async function create() {
  busy.value = true; error.value = ''
  try {
    const { token } = await api<{ token: string }>('POST', '/campaigns', undefined, { name: name.value, dmName: dmName.value, year: year.value, prefs: prefs.value, turnstile: check.value })
    location.hash = `/me/${token}`
  } catch (e) { error.value = message(e); widget.value?.reset() } finally { busy.value = false }
}
</script>
<template>
  <main class="mx-auto grid max-w-6xl items-start gap-8 px-4 py-8 lg:grid-cols-[1fr_30rem] lg:py-14">
    <section>
      <h1 class="text-6xl sm:text-7xl">Get the party<br>to the table</h1>
      <p class="mt-4 max-w-md text-xl">Everyone marks their free nights for the year. Table Night finds the ones where you can actually play.</p>
      <img src="/hero.webp" alt="" width="1200" height="670" class="hero-art mt-4 w-full">
      <p class="mt-3 text-sm">No accounts or advertising trackers. Your private link is your only key, so save it. Creating or joining uses a Cloudflare bot check.</p>
    </section>
    <form class="rock" @submit.prevent="create"><div class="room space-y-4 p-5 sm:p-6">
      <h2 class="text-3xl">Start a campaign calendar</h2>
      <label class="block"><span class="font-bold">Campaign name</span><input v-model="name" required maxlength="60" autocomplete="off" class="input mt-1 w-full"></label>
      <div class="grid grid-cols-[1fr_7rem] gap-4">
        <label class="block"><span class="font-bold">Your name, as DM</span><input v-model="dmName" required maxlength="30" autocomplete="off" class="input mt-1 w-full"></label>
        <label class="block"><span class="font-bold">Year</span><select v-model.number="year" class="select mt-1 w-full"><option :value="thisYear">{{ thisYear }}</option><option :value="thisYear + 1">{{ thisYear + 1 }}</option></select></label>
      </div>
      <PrefsFields v-model="prefs" :year="year" />
      <TurnstileBox ref="widget" v-model="check" action="create" />
      <p v-if="error" role="alert" class="font-bold text-error">{{ error }}</p>
      <button class="btn btn-primary btn-block btn-lg" :disabled="busy || !check">Create calendar</button>
    </div></form>
  </main>
</template>
