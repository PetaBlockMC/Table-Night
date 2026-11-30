<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import RichText from './RichText.vue'
import EmailSignup from './EmailSignup.vue'
import RemoveGame from './RemoveGame.vue'
import { saveIcs } from '../lib/ics'
import { monthArt } from '../lib/realm'
import { api, message } from '../lib/api'
import { MONTHS, WEEKDAYS_LONG, pretty, weekday } from '../../shared/dates'
import type { Game, Post, State } from '../../shared/types'
const props = defineProps<{ state: State; token: string; today: string; draftDate: string }>()
const emit = defineEmits<{ refresh: []; mark: []; drafted: [] }>()
const dm = computed(() => props.state.me.isDm)
const upcoming = computed(() => props.state.games.filter((g) => g.date >= props.today))
const past = computed(() => props.state.games.filter((g) => g.date < props.today).length)
const next = computed(() => upcoming.value[0])
const busy = ref(false),
  error = ref(''),
  notice = ref('')
async function run(fn: () => Promise<{ sent?: number; failed?: number; note?: string } | void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    const r = await fn()
    if (r?.note) notice.value = r.note
    else if (r?.sent !== undefined)
      notice.value = `Emailed ${r.sent}${r.failed ? `; ${r.failed} could not be sent` : ''}.`
    emit('refresh')
  } catch (e) {
    error.value = message(e)
  } finally {
    busy.value = false
  }
}
const clock = (t: string) => new Date(`2000-01-01T${t}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const long = (d: string) => `${WEEKDAYS_LONG[weekday(d)]}, ${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}`

const infoDraft = ref<string | null>(null)
const saveInfo = () =>
  run(async () => {
    await api('PATCH', '/dm/campaign', props.token, { info: infoDraft.value })
    infoDraft.value = null
  })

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

const post = ref<{ id?: string; title: string; body: string; notify: boolean } | null>(null)
const editPost = (p?: Post) => {
  post.value = { id: p?.id, title: p?.title ?? '', body: p?.body ?? '', notify: !p && !!props.state.subscribers }
}
const savePost = () =>
  run(async () => {
    const { id, ...b } = post.value!
    const r = await api<{ sent?: number; failed?: number }>(
      id ? 'PUT' : 'POST',
      id ? `/dm/posts/${id}` : '/dm/posts',
      props.token,
      b,
    )
    post.value = null
    return r
  })
const removePost = (p: Post) => {
  if (confirm(`Delete "${p.title}"?`)) return run(() => api('DELETE', `/dm/posts/${p.id}`, props.token))
}
const when = (s: string) =>
  new Date(s.replace(' ', 'T') + 'Z').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
const unmarked = computed(() => !Object.keys(props.state.availability[props.state.me.id] ?? {}).length)
</script>
<template>
  <p v-if="error" role="alert" class="mb-4 font-bold text-error">{{ error }}</p>
  <p v-if="notice" role="status" class="mb-4 font-bold">{{ notice }}</p>
  <div v-if="unmarked" class="room mb-5 flex flex-wrap items-center justify-between gap-3 p-4">
    <p>You haven't marked any nights yet.</p>
    <button class="btn btn-primary" @click="emit('mark')">Mark my nights</button>
  </div>
  <div class="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start">
    <div class="contents lg:flex lg:flex-col lg:gap-5">
      <slot />
      <div class="rock order-3 lg:order-none">
        <section class="room p-5 sm:p-7">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-3xl">Updates</h2>
            <button v-if="dm && !post" class="btn btn-sm" @click="editPost()">Write an update</button>
          </div>
          <form v-if="post" class="mt-3 space-y-3 border-2 border-primary p-4" @submit.prevent="savePost">
            <label class="block"
              ><span class="font-bold">Title</span
              ><input v-model="post.title" required maxlength="100" class="input mt-1 w-full"
            /></label>
            <label class="block"
              ><span class="font-bold">Update</span
              ><textarea v-model="post.body" required maxlength="5000" rows="6" class="textarea mt-1 w-full" />
            </label>
            <label v-if="!post.id && state.subscribers" class="flex items-center gap-2"
              ><input v-model="post.notify" type="checkbox" class="checkbox" /> Email
              {{ state.subscribers }} subscriber{{ state.subscribers === 1 ? '' : 's' }}</label
            >
            <div class="flex gap-2">
              <button class="btn btn-primary" :disabled="busy">{{ post.id ? 'Save' : 'Post update' }}</button><button
                type="button"
                class="btn btn-ghost"
                @click="post = null"
              >
                Cancel
              </button>
            </div>
          </form>
          <p v-if="!state.posts.length" class="mt-2">No updates yet.</p>
          <article
            v-for="p in state.posts"
            :key="p.id"
            class="mt-4 border-t border-base-300 pt-4 first-of-type:border-0"
          >
            <h3 class="text-2xl break-words">{{ p.title }}</h3>
            <p class="text-sm">{{ when(p.createdAt) }}</p>
            <RichText :text="p.body" class="mt-2 max-w-prose" />
            <p v-if="dm" class="mt-2 flex gap-2">
              <button class="btn btn-xs" @click="editPost(p)">Edit</button
              ><button class="btn btn-xs btn-ghost text-error" :disabled="busy" @click="removePost(p)">Delete</button>
            </p>
          </article>
        </section>
      </div>
    </div>

    <div class="contents lg:flex lg:flex-col lg:gap-5">
      <div class="rock order-1 lg:order-none">
        <section class="room">
          <img v-if="next" :src="monthArt(Number(next.date.slice(5, 7)) - 1)" alt="" class="game-art" />
          <div class="p-5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-3xl">Next game</h2>
              <button v-if="dm && !game" class="btn btn-sm" @click="editGame()">Add a game</button>
            </div>
            <template v-if="next">
              <p class="mt-2 font-display text-4xl text-balance">{{ long(next.date) }}</p>
              <p v-if="next.time || next.place" class="mt-1 text-xl break-words">
                {{ next.time ? clock(next.time) : '' }}{{ next.time && next.place ? ', ' : '' }}{{ next.place }}
              </p>
              <RichText v-if="next.note" :text="next.note" class="mt-2" />
              <p class="mt-3 flex flex-wrap gap-2">
                <button class="btn btn-sm" @click="saveIcs(next, state.campaign.name)">Add to calendar</button
                ><template v-if="dm"
                  ><button class="btn btn-sm" @click="editGame(next)">Edit</button
                  ><button class="btn btn-sm btn-ghost text-error" :disabled="busy" @click="removing = next.date">
                    Remove
                  </button></template
                >
              </p>
              <RemoveGame
                v-if="removing === next.date"
                :date="next.date"
                :subscribers="state.subscribers ?? 0"
                :busy="busy"
                @remove="removeGame(next.date, $event)"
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
            <template v-if="upcoming.length > 1"
              ><h3 class="mt-5 text-2xl">Also confirmed</h3>
              <ul class="mt-1 divide-y divide-base-300">
                <li v-for="g in upcoming.slice(1)" :key="g.id" class="flex flex-wrap items-center gap-2 py-2">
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
      <div class="rock order-4 lg:order-none">
        <section class="room p-5">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-3xl">Game info</h2>
            <button v-if="dm && infoDraft === null" class="btn btn-sm" @click="infoDraft = state.campaign.info">
              Edit
            </button>
          </div>
          <form v-if="infoDraft !== null" class="mt-3 space-y-3" @submit.prevent="saveInfo">
            <textarea
              v-model="infoDraft"
              maxlength="5000"
              rows="10"
              class="textarea w-full"
              aria-label="Game info"
              placeholder="Setting, house rules, what to bring, links"
            />
            <div class="flex gap-2">
              <button class="btn btn-primary" :disabled="busy">Save info</button
              ><button type="button" class="btn btn-ghost" @click="infoDraft = null">Cancel</button>
            </div>
          </form>
          <RichText
            v-else-if="state.campaign.info"
            :text="state.campaign.info"
            class="mt-2 max-h-96 overflow-y-auto pr-2"
            tabindex="0"
            role="region"
            aria-label="Game info"
          />
          <p v-else class="mt-2">
            {{ dm ? 'Add the setting, house rules and what to bring.' : 'The DM has not added any info yet.' }}
          </p>
          <p class="mt-3 border-t border-base-300 pt-3">
            <b>Party:</b> {{ state.members.map((m) => m.name + (m.isDm ? ' (DM)' : '')).join(', ') }}
          </p>
        </section>
      </div>
      <EmailSignup
        class="order-5 lg:order-none"
        :token="token"
        :subscription="state.subscription"
        @refresh="emit('refresh')"
      />
    </div>
  </div>
</template>
