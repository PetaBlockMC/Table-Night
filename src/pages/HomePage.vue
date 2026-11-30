<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import DemoNights from '../components/DemoNights.vue'
import DemoSage from '../components/DemoSage.vue'
import DemoTalk from '../components/DemoTalk.vue'
import DemoWiki from '../components/DemoWiki.vue'
import PrefsFields from '../components/PrefsFields.vue'
import TurnstileBox from '../components/TurnstileBox.vue'
import RichDoc from '../components/RichDoc.vue'
import { api, message } from '../lib/api'
import { DEMO_UPDATE, useDemo } from '../lib/demo'
import { still } from '../lib/motion'
import { art, theme } from '../lib/theme'
import { todayLocal, addDays } from '../../shared/dates'
import { THEMES, type Theme } from '../../shared/themes'
import type { Prefs } from '../../shared/types'

const today = todayLocal(),
  thisYear = Number(today.slice(0, 4))
const year = ref(Number(today.slice(5, 7)) >= 10 ? thisYear + 1 : thisYear)
const startFor = (y: number) => {
  if (y > thisYear) return `${y}-01-08`
  const s = addDays(today, 14)
  return s.startsWith(String(y)) ? s : `${y}-12-31`
}
const demo = useDemo(today, year.value)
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
const behavior = () => (still.value ? 'auto' : 'smooth')
function down() {
  start.value?.scrollIntoView({ behavior: behavior() })
  start.value?.querySelector('input')?.focus({ preventScroll: true })
}
const CHAPTERS = [
  ['nights', 'Game nights'],
  ['talk', 'Table talk and voice'],
  ['wiki', 'Wiki'],
  ['sage', 'The Sage'],
  ['themes', 'Themes'],
] as const
function to(id: string) {
  const c = document.getElementById(id)
  c?.scrollIntoView({ behavior: behavior() })
  c?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true })
}
// Only to try on: it is neither saved nor kept on leaving.
const themes = Object.entries(THEMES) as [Theme, (typeof THEMES)[Theme]][]
onUnmounted(() => {
  theme.value = 'road'
})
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
      <h1 class="mt-6 text-6xl sm:text-8xl">The sidecar for<br />your campaign</h1>
      <p class="mt-5 max-w-lg text-xl">
        Find the nights everyone can play, talk and speak in rooms the DM controls, and keep your world in one book.
        Made for D&amp;D. No accounts.
      </p>
      <div class="mt-7 flex flex-wrap gap-3">
        <a class="btn btn-primary btn-lg" href="#start" @click.prevent="down">Start a campaign</a
        ><a class="btn btn-lg" href="#nights" @click.prevent="to('nights')">Try it first</a>
      </div>
      <a class="link mt-4 text-lg" href="#/recover">Recover my games by email</a>
      <nav class="leaves mt-auto flex-wrap max-w-full [text-shadow:none]" aria-label="What's inside">
        <a
          v-for="[id, label] in CHAPTERS"
          :key="id"
          class="leaf text-base-content"
          :href="`#${id}`"
          @click.prevent="to(id)"
          >{{ label }}</a
        >
      </nav>
    </section>
    <div class="mx-auto max-w-7xl space-y-[22vh] px-4 pt-[10vh] pb-[46vh] lg:px-10">
      <section id="nights" class="chapter">
        <header class="on-art">
          <h2 tabindex="-1">Find the game night</h2>
          <p>Everyone marks the year. The best nights rise, and each one you confirm is sealed on the map.</p>
        </header>
        <DemoNights :demo="demo" />
      </section>
      <section id="talk" class="chapter">
        <header class="on-art">
          <h2 tabindex="-1">Table talk, by text and voice</h2>
          <p>Your room in chat is your room in voice. The DM opens doors, whispers, and moves anyone between them.</p>
        </header>
        <DemoTalk :demo="demo" />
      </section>
      <section id="wiki" class="chapter">
        <header class="on-art">
          <h2 tabindex="-1">A wiki for your world</h2>
          <p>Write places, people and secrets. Pages stay hidden until the party earns them.</p>
        </header>
        <DemoWiki :demo="demo" />
      </section>
      <section id="sage" class="chapter">
        <header class="on-art">
          <h2 tabindex="-1">Ask the Sage, post the news</h2>
          <p>An AI helper that turns a sentence into changes you approve, and updates that reach the party by email.</p>
        </header>
        <div class="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-2">
          <DemoSage :demo="demo" />
          <div class="rock">
            <section class="updates room h-full p-5 sm:p-8">
              <h3 class="text-4xl">Updates</h3>
              <article class="mt-4 border-t border-base-300 pt-4">
                <h4 class="font-display text-3xl">Two lanterns, one boat</h4>
                <RichDoc :doc="DEMO_UPDATE" class="mt-2 text-xl" />
              </article>
              <p class="mt-6 border-t border-base-300 pt-4">
                Players who want news by email sign up themselves, and the DM never sees their addresses.
              </p>
            </section>
          </div>
        </div>
      </section>
      <section id="themes" class="chapter">
        <header class="on-art">
          <h2 tabindex="-1">Five themes</h2>
          <p>New paintings, map, colors and lettering for the whole party. Choose one and this page changes too.</p>
        </header>
        <div class="rock">
          <div class="room p-5">
            <ul class="theme-list">
              <li v-for="[id, x] in themes" :key="id">
                <button type="button" class="theme-card" :aria-pressed="id === theme" @click="theme = id">
                  <img :src="art('thumb', id)" alt="" width="480" height="206" loading="lazy" />
                  <span class="block p-3"
                    ><b class="block text-xl">{{ x.name }}</b
                    ><span class="block">{{ x.about }}</span></span
                  >
                </button>
              </li>
            </ul>
          </div>
        </div>
      </section>
      <div
        id="start"
        ref="start"
        class="grid scroll-mt-6 grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-[1fr_30rem]"
      >
        <section class="rock">
          <div class="room p-5 sm:p-6">
            <h2 class="text-3xl">Also in the pack</h2>
            <ul class="mt-3 list-disc space-y-2 pl-5">
              <li>Fill a year of nights by pattern, like every third Friday</li>
              <li>Suggested sessions on your rhythm, and games added to any calendar app</li>
              <li>Pictures, YouTube videos, emoji and formatting in chat</li>
              <li>Pin the chat to every page, and adjust each voice</li>
              <li>Avatars, rich pages with pictures, and a search of the whole wiki</li>
              <li>Phones, light and dark, and still scenes if you prefer</li>
            </ul>
            <h2 class="mt-6 text-3xl">Yours, and private</h2>
            <p class="mt-2">
              No accounts or advertising trackers. Your private link is your key, so save it; adding an email to your
              game lets you recover it. Voice is encrypted between you and never recorded. Chat is deleted when the DM
              closes it or after a day without a message, and a campaign a year after its year ends. Creating, joining,
              pictures in chat and the Sage use a Cloudflare bot check.
            </p>
          </div>
        </section>
        <form class="rock" @submit.prevent="create">
          <div class="room space-y-4 p-5 sm:p-6">
            <h2 class="text-3xl">Start a campaign</h2>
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
            <button class="btn btn-primary btn-block btn-lg" :disabled="busy || !check">Create campaign</button>
          </div>
        </form>
      </div>
    </div>
  </main>
</template>
