<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import UpdatesPanel from './UpdatesPanel.vue'
import RichText from './RichText.vue'
import EmailSignup from './EmailSignup.vue'
import RealmMap from './RealmMap.vue'
import RemoveGame from './RemoveGame.vue'
import { saveIcs } from '../lib/ics'
import { monthArt } from '../lib/theme'
import { useRun } from '../lib/run'
import { api } from '../lib/api'
import { MONTHS, WEEKDAYS_LONG, pretty, weekday } from '../../shared/dates'
import type { Game, State } from '../../shared/types'
const props = defineProps<{ state: State; token: string; today: string; draftDate: string }>()
const emit = defineEmits<{ refresh: []; mark: []; drafted: []; page: [id: string]; month: [m: number] }>()
const dm = computed(() => props.state.me.isDm)
const upcoming = computed(() => props.state.games.filter((g) => g.date >= props.today))
const past = computed(() => props.state.games.filter((g) => g.date < props.today).length)
const next = computed(() => upcoming.value[0])
// A seal chosen on the map takes the place of the next game beside it.
const picked = ref('')
const shown = computed(() => props.state.games.find((g) => g.date === picked.value) ?? next.value)
const others = computed(() => upcoming.value.filter((g) => g !== shown.value))
const heading = computed(() =>
  !shown.value || shown.value === next.value
    ? 'Next game'
    : shown.value.date < props.today
      ? 'Past game'
      : 'Confirmed game',
)
function pickGame(date: string) {
  picked.value = picked.value === date ? '' : date
  removing.value = ''
}
const { busy, error, notice, run } = useRun(() => emit('refresh'))
const clock = (t: string) => new Date(`2000-01-01T${t}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const long = (d: string) => `${WEEKDAYS_LONG[weekday(d)]}, ${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}`

const game = ref<(Omit<Game, 'id'> & { notify: boolean; existing: boolean }) | null>(null),
  gameForm = ref<HTMLElement>()
async function editGame(g?: Game, date = '') {
  game.value = {
    date: g?.date ?? date,
    time: g?.time ?? '',
    place: g?.place ?? '',
    note: g?.note ?? '',
    notify: !!props.state.subscribers,
    existing: !!g,
  }
  await nextTick()
  gameForm.value?.scrollIntoView({ block: 'center' })
}
watch(
  () => props.draftDate,
  (d) => {
    if (d && dm.value) {
      void editGame(
        props.state.games.find((g) => g.date === d),
        d,
      )
      emit('drafted')
    }
  },
  { immediate: true },
)
const saveGame = () =>
  run(async () => {
    const { date, time, place, note, notify } = game.value!
    const r = await api<{ sent?: number; failed?: number }>('PUT', `/dm/games/${date}`, props.token, {
      time,
      place,
      note,
      notify,
    })
    game.value = null
    return r
  })
const removing = ref('')
const removeGame = (date: string, notify: boolean) =>
  run(async () => {
    const r = await api<{ sent?: number; failed?: number }>(
      'DELETE',
      `/dm/games/${date}${notify ? '?notify=1' : ''}`,
      props.token,
    )
    removing.value = ''
    return r
  })

const unmarked = computed(() => !Object.keys(props.state.availability[props.state.me.id] ?? {}).length)
</script>
<template>
  <p v-if="error" role="alert" class="mb-4 font-bold text-error">{{ error }}</p>
  <p v-if="notice" role="status" class="mb-4 font-bold">{{ notice }}</p>
  <div v-if="unmarked" class="room mb-5 flex flex-wrap items-center justify-between gap-3 p-4">
    <p>You haven't marked any nights yet.</p>
    <button class="btn btn-primary" @click="emit('mark')">Mark my nights</button>
  </div>
  <div class="flex flex-col gap-5">
    <div class="rock">
      <div class="room atlas">
        <RealmMap
          :year="state.campaign.year"
          :today="today"
          :marks="state.availability[state.me.id] ?? {}"
          :games="state.games"
          :selected="shown?.date"
          @month="emit('month', $event)"
          @pick="pickGame"
        />
        <section class="next-game" aria-live="polite">
          <img v-if="shown" :src="monthArt(Number(shown.date.slice(5, 7)) - 1)" alt="" class="game-art" />
          <div class="p-5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-3xl">{{ heading }}</h2>
              <button v-if="dm && !game" class="btn btn-sm" @click="editGame()">Add a game</button>
            </div>
            <template v-if="shown">
              <p class="mt-2 font-display text-4xl text-balance">{{ long(shown.date) }}</p>
              <p v-if="shown.time || shown.place" class="mt-1 text-xl break-words">
                {{ shown.time ? clock(shown.time) : '' }}{{ shown.time && shown.place ? ', ' : '' }}{{ shown.place }}
              </p>
              <RichText v-if="shown.note" :text="shown.note" class="mt-2" />
              <p class="mt-3 flex flex-wrap gap-2">
                <button class="btn btn-sm" @click="saveIcs(shown, state.campaign.name)">Add to calendar</button
                ><template v-if="dm"
                  ><button class="btn btn-sm" @click="editGame(shown)">Edit</button
                  ><button class="btn btn-sm btn-ghost text-error" :disabled="busy" @click="removing = shown.date">
                    Remove
                  </button></template
                >
              </p>
              <RemoveGame
                v-if="removing === shown.date"
                :date="shown.date"
                :subscribers="state.subscribers ?? 0"
                :busy="busy"
                @remove="removeGame(shown.date, $event)"
                @keep="removing = ''"
              />
            </template>
            <p v-else class="mt-2">No game confirmed yet.{{ dm ? ' Confirm one here, or from Game nights.' : '' }}</p>
            <form
              v-if="game"
              ref="gameForm"
              class="mt-4 space-y-3 border-t border-base-content pt-4"
              @submit.prevent="saveGame"
            >
              <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
                <label class="block"
                  ><span class="font-bold">Date</span
                  ><input
                    v-model="game.date"
                    type="date"
                    required
                    :disabled="game.existing"
                    :min="`${state.campaign.year}-01-01`"
                    :max="`${state.campaign.year}-12-31`"
                    class="input mt-1 w-full"
                /></label>
                <label class="block"
                  ><span class="font-bold">Start time (optional)</span
                  ><input v-model="game.time" type="time" class="input mt-1 w-full"
                /></label>
              </div>
              <label class="block"
                ><span class="font-bold">Place (optional)</span
                ><input v-model="game.place" maxlength="120" class="input mt-1 w-full"
              /></label>
              <label class="block"
                ><span class="font-bold">Note (optional)</span
                ><textarea v-model="game.note" maxlength="500" rows="2" class="textarea mt-1 w-full" />
              </label>
              <label v-if="state.subscribers" class="flex items-center gap-2"
                ><input v-model="game.notify" type="checkbox" class="checkbox" /> Email
                {{ state.subscribers }} subscriber{{ state.subscribers === 1 ? '' : 's' }}</label
              >
              <div class="flex gap-2">
                <button class="btn btn-primary" :disabled="busy">
                  {{ game.existing ? 'Save game' : 'Confirm game' }}</button><button
                  type="button"
                  class="btn btn-ghost"
                  @click="game = null"
                >
                  Cancel
                </button>
              </div>
            </form>
            <button v-if="shown && shown !== next" class="btn btn-sm mt-3" @click="picked = ''">
              {{ next ? 'Back to next game' : 'Close' }}
            </button>
            <template v-if="others.length"
              ><h3 class="mt-5 text-2xl">Also confirmed</h3>
              <ul class="mt-1 divide-y divide-base-300">
                <li v-for="g in others" :key="g.id" class="flex flex-wrap items-center gap-2 py-2">
                  <span class="min-w-0 flex-[1_1_9rem] break-words"
                    ><b>{{ pretty(g.date) }}</b
                    >{{ g.time ? ` at ${clock(g.time)}` : '' }}{{ g.place ? `, ${g.place}` : '' }}</span
                  ><button
                    class="btn btn-xs"
                    :aria-label="`Add ${pretty(g.date)} to calendar`"
                    @click="saveIcs(g, state.campaign.name)"
                  >
                    Add to calendar</button
                  ><template v-if="dm"
                    ><button class="btn btn-xs" @click="editGame(g)">Edit</button
                    ><button class="btn btn-xs btn-ghost text-error" :disabled="busy" @click="removing = g.date">
                      Remove
                    </button></template
                  ><RemoveGame
                    v-if="removing === g.date"
                    :date="g.date"
                    :subscribers="state.subscribers ?? 0"
                    :busy="busy"
                    @remove="removeGame(g.date, $event)"
                    @keep="removing = ''"
                  />
                </li></ul
            ></template>
            <p v-if="past" class="mt-3 text-sm">{{ past }} game{{ past === 1 ? '' : 's' }} played this year.</p>
          </div>
        </section>
      </div>
    </div>
    <div class="rock">
      <UpdatesPanel :state="state" :token="token" @refresh="emit('refresh')" @page="emit('page', $event)" />
    </div>
    <EmailSignup
      class="w-full"
      :token="token"
      :subscription="state.subscription"
      :via-email="state.viaEmail"
      @refresh="emit('refresh')"
    />
  </div>
</template>
