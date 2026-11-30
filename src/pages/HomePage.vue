<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import PrefsFields from '../components/PrefsFields.vue'
import TurnstileBox from '../components/TurnstileBox.vue'
import mapArt from '../art/map.webp'
import { api, message } from '../lib/api'
import { still } from '../lib/motion'
import { todayLocal, addDays } from '../../shared/dates'
import type { Prefs } from '../../shared/types'

const today = todayLocal(),
  thisYear = Number(today.slice(0, 4))
const year = ref(Number(today.slice(5, 7)) >= 10 ? thisYear + 1 : thisYear)
const startFor = (y: number) => {
  if (y > thisYear) return `${y}-01-08`
  const s = addDays(today, 14)
  return s.startsWith(String(y)) ? s : `${y}-12-31`
}
const name = ref(''),
  dmName = ref(''),
  error = ref(''),
  busy = ref(false)
const check = ref(''),
  widget = ref<InstanceType<typeof TurnstileBox>>()
const prefs = ref<Prefs>({
  cadence: 'biweekly',
  startDate: startFor(year.value),
  startFlex: 7,
  weekdays: [5, 6],
  minPlayers: 0,
})
const start = ref<HTMLElement>()
function down() {
  start.value?.scrollIntoView({ behavior: still.value ? 'auto' : 'smooth' })
  start.value?.querySelector('input')?.focus({ preventScroll: true })
}
// A link straight to #start arrives before the page is drawn.
onMounted(() => {
  if (location.hash === '#start') down()
})
watch(year, (y) => {
  prefs.value.startDate = startFor(y)
})
async function create() {
  busy.value = true
  error.value = ''
  try {
    const { token } = await api<{ token: string }>('POST', '/campaigns', undefined, {
      name: name.value,
      dmName: dmName.value,
      year: year.value,
      prefs: prefs.value,
      turnstile: check.value,
    })
    location.hash = `/me/${token}`
  } catch (e) {
    error.value = message(e)
    widget.value?.reset()
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <main>
    <section
      class="on-art mx-auto flex min-h-[100svh] max-w-7xl flex-col items-start px-5 pt-8 pb-24 sm:pt-14 lg:px-10"
    >
      <p class="text-3xl font-display">Table Night</p>
      <h1 class="mt-6 text-6xl sm:text-8xl">Get the party<br />to the table</h1>
      <p class="mt-5 max-w-md text-xl">
        Everyone marks their free nights for the year. Table Night finds the ones where you can actually play.
      </p>
      <a class="btn btn-primary btn-lg mt-7" href="#start" @click.prevent="down">Start a campaign calendar</a>
      <a class="link mt-4 text-lg" href="#/recover">Recover my games by email</a>
    </section>
    <div
      id="start"
      ref="start"
      class="mx-auto grid max-w-7xl scroll-mt-6 items-start gap-8 px-4 pt-[18vh] pb-[46vh] lg:grid-cols-[1fr_30rem] lg:px-10"
    >
      <section class="rock">
        <div class="room">
          <img
            :src="mapArt"
            alt="A hand-drawn map of a realm with twelve regions joined by one road"
            width="1376"
            height="768"
            loading="lazy"
            class="block h-auto w-full"
          />
          <div class="p-5 sm:p-6">
            <h2 class="text-3xl">One realm, twelve months</h2>
            <p class="mt-2">
              Each month is a stretch of the road. Mark your nights and the mist lifts; confirmed games are sealed on
              the map.
            </p>
            <p class="mt-3 text-sm">
              No accounts or advertising trackers. Your private link is your key, so save it; adding an email to your
              game lets you recover it. A calendar is deleted a year after its year ends. Creating or joining uses a
              Cloudflare bot check.
            </p>
          </div>
        </div>
      </section>
      <form class="rock" @submit.prevent="create">
        <div class="room space-y-4 p-5 sm:p-6">
          <h2 class="text-3xl">Start a campaign calendar</h2>
          <label class="block"
            ><span class="font-bold">Campaign name</span
            ><input v-model="name" required maxlength="60" autocomplete="off" class="input mt-1 w-full"
          /></label>
          <div class="grid grid-cols-[1fr_7rem] gap-4">
            <label class="block"
              ><span class="font-bold">Your name, as DM</span
              ><input v-model="dmName" required maxlength="30" autocomplete="off" class="input mt-1 w-full"
            /></label>
            <label class="block"
              ><span class="font-bold">Year</span
              ><select v-model.number="year" class="select mt-1 w-full">
                <option :value="thisYear">{{ thisYear }}</option>
                <option :value="thisYear + 1">{{ thisYear + 1 }}</option>
              </select></label
            >
          </div>
          <PrefsFields v-model="prefs" :year="year" />
          <TurnstileBox ref="widget" v-model="check" action="create" />
          <p v-if="error" role="alert" class="font-bold text-error">{{ error }}</p>
          <button class="btn btn-primary btn-block btn-lg" :disabled="busy || !check">Create calendar</button>
        </div>
      </form>
    </div>
  </main>
</template>
