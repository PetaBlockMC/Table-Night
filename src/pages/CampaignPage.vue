<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import YearMap, { type Cell } from '../components/YearMap.vue'
import PatternPanel from '../components/PatternPanel.vue'
import PartyPanel from '../components/PartyPanel.vue'
import HomePanel from '../components/HomePanel.vue'
import NightRow from '../components/NightRow.vue'
import ChatTab from '../components/ChatTab.vue'
import WikiTab from '../components/WikiTab.vue'
import CopyLink from '../components/CopyLink.vue'
import TalkTab from '../components/TalkTab.vue'
import TalkDock from '../components/TalkDock.vue'
import AvatarPanel from '../components/AvatarPanel.vue'
import GameInfo from '../components/GameInfo.vue'
import { api, linkFor, message } from '../lib/api'
import { startPass } from '../lib/pass'
import { useAvailability } from '../lib/availability'
import { setTheme, startTheme, theme } from '../lib/theme'
import { pinned, useTalk } from '../lib/talk'
import { leave, unsaved } from '../lib/unsaved'
import { saveProposal } from '../lib/proposal'
import { MONTHS, monthDates, pretty, todayLocal } from '../../shared/dates'
import { bestNights, planSchedule, rateNight } from '../../shared/planner'
import { plan } from '../../shared/patterns'
import type { Proposal } from '../../shared/assistant'
import { CADENCES, type Status } from '../../shared/types'

const props = defineProps<{ token: string }>()
const { state, error, save, saveError, undoStack, flush, apply, paint, undo, load } = useAvailability(props.token)
const talk = useTalk(props.token)
const today = ref(todayLocal())
const tab = ref<'home' | 'mine' | 'nights' | 'wiki' | 'talk' | 'party'>('home')
const brush = ref<Status | 'clear'>('yes'),
  showPattern = ref(false),
  showLink = ref(false),
  showAvatar = ref(false),
  limit = ref(12),
  picked = ref('')
const BRUSHES = [
  ['yes', '✓ Yes'],
  ['maybe', '? Maybe'],
  ['no', '✕ No'],
  ['clear', 'Erase'],
] as const

// Someone's name or avatar changed.
let partyTimer = 0
watch(talk.party, () => {
  clearTimeout(partyTimer)
  partyTimer = setTimeout(() => void refresh(), 1000) as unknown as number
})
const myself = computed(() => state.value?.members.find((m) => m.id === state.value!.me.id))
let gone = false
async function refresh() {
  const first = !state.value
  await load()
  if (gone) return
  const s = state.value
  if (!s) {
    if (!theme.value) startTheme(false)
    return
  }
  setTheme(s.campaign.theme)
  if (first && !s.viaEmail && !Object.keys(s.availability[s.me.id] ?? {}).length) showLink.value = true // first visit: save the key
  document.title = `${s.campaign.name} · Table Night`
}
const onHide = () => {
  if (document.hidden) void flush(true)
  else {
    today.value = todayLocal()
    void refresh()
  }
}
const onLeave = (e: BeforeUnloadEvent) => {
  if (unsaved()) e.preventDefault()
  if (save.value !== 'saved') {
    void flush(true)
    e.preventDefault()
  }
}
let stopPass = () => {}
onMounted(() => {
  stopPass = startPass(props.token)
  void refresh()
  document.addEventListener('visibilitychange', onHide)
  addEventListener('beforeunload', onLeave)
})
onUnmounted(() => {
  gone = true
  stopPass()
  clearTimeout(partyTimer)
  void flush(true)
  document.title = 'Table Night'
  document.removeEventListener('visibilitychange', onHide)
  removeEventListener('beforeunload', onLeave)
})

const marks = computed(() => state.value?.availability[state.value.me.id] ?? {})
const myCell = (d: string): Cell => {
  const st = marks.value[d]
  return {
    cls: st,
    glyph: st && { yes: '✓', maybe: '?', no: '✕' }[st],
    label: st ? { yes: 'Yes', maybe: 'Maybe', no: 'No' }[st] : 'No answer',
  }
}
const wanted = (): Status | null => (brush.value === 'clear' ? null : brush.value)
const pick = (d: string) => {
  if (d >= today.value) apply({ [d]: marks.value[d] === wanted() ? null : wanted() })
}
const drag = (d: string, begins: boolean) => {
  if (d >= today.value) paint(plan([d], wanted, marks.value, today.value, false), begins)
}
const fillMonth = (m: number) =>
  apply(plan(monthDates(state.value!.campaign.year, m), wanted, marks.value, today.value, false))
const monthHasMarks = (m: number) => monthDates(state.value!.campaign.year, m).some((d) => marks.value[d])

const best = computed(() => (state.value ? bestNights(state.value, today.value) : []))
const schedule = computed(() => (state.value ? planSchedule(state.value, today.value) : []))
const chosen = computed(() => new Set(schedule.value.flatMap((x) => (x.night ? [x.night.date] : []))))
const confirmed = computed(() => new Set(state.value?.games.map((g) => g.date)))
const toMonth = (m: number) =>
  go('mine', async () => {
    await nextTick()
    document.getElementById(`month-${m}`)?.scrollIntoView({ block: 'center' })
  })
/** Every change of tab comes through here, because leaving one drops what is being written in it. */
function go(t: typeof tab.value, then?: () => unknown) {
  const turn = () => {
    tab.value = t
    // On a phone the row of tabs is wider than the screen.
    void nextTick(() => document.querySelector('.leaf.on')?.scrollIntoView?.({ block: 'nearest', inline: 'center' }))
    then?.()
  }
  if (t === tab.value) turn()
  else leave(turn)
}
const show = (t: typeof tab.value) => go(t, refresh)
/** The wiki page being read, remembered while the app is open. */
const wikiPage = ref<string | null>(null)
function openWiki(id: string) {
  go('wiki', () => (wikiPage.value = id))
}
const draftDate = ref('')
function draftGame(d: string) {
  go('home', () => (draftDate.value = d))
}
const everyoneCount = computed(() => best.value.filter((n) => n.everyone).length)
const waiting = computed(
  () =>
    state.value?.members.filter((m) => !Object.keys(state.value!.availability[m.id] ?? {}).length).map((m) => m.name) ??
    [],
)
const counts = computed(() =>
  Object.fromEntries(Object.entries(state.value?.availability ?? {}).map(([k, v]) => [k, Object.keys(v).length])),
)
const rated = computed(() => {
  const out: Record<string, ReturnType<typeof rateNight>> = {}
  const s = state.value
  if (s) for (let m = 0; m < 12; m++) for (const d of monthDates(s.campaign.year, m)) out[d] = rateNight(d, s)
  return out
})
const partyCell = (d: string): Cell => {
  const n = rated.value[d]!,
    coming = n.yes.length + n.maybe.length
  return {
    cls: n.everyone ? 'full' : n.playable ? 'most' : '',
    glyph: coming ? String(coming) : '',
    chosen: chosen.value.has(d),
    label: `${coming} of ${state.value!.members.length} can play${chosen.value.has(d) ? ', suggested session' : ''}`,
  }
}
// The chat never saves anything itself; this runs only when the person presses Apply.
const applied = ref(0)
async function applyProposal(p: Proposal, notify: boolean): Promise<string> {
  const s = state.value
  if (!s) return ''
  try {
    return await saveProposal(p, {
      token: props.token,
      notify,
      prefs: s.campaign.prefs,
      request: api,
      async mark(c) {
        apply(c)
        await flush()
        if (save.value === 'failed') throw new Error(saveError.value)
      },
    })
  } finally {
    applied.value++
    void refresh()
  }
}
const rename = ref<string | null>(null),
  renaming = ref(false),
  renameError = ref('')
async function saveName() {
  renaming.value = true
  renameError.value = ''
  try {
    await api('PATCH', '/dm/campaign', props.token, { name: rename.value })
    rename.value = null
    await refresh()
  } catch (e) {
    renameError.value = message(e)
  } finally {
    renaming.value = false
  }
}
const prefsKey = computed(() => JSON.stringify([state.value?.campaign.name, state.value?.campaign.prefs]))
function deleted() {
  location.replace('#')
}
const rekey = (t: string) => {
  location.replace(`#/me/${t}`)
}
const url = computed(() => linkFor('me', props.token))
</script>
<template>
  <main v-if="error" class="mx-auto max-w-xl px-4 py-24">
    <div class="rock">
      <div class="room p-6">
        <h1 class="text-4xl">The door won't open</h1>
        <p class="my-4" role="alert">{{ error }}</p>
        <button class="btn btn-primary" @click="refresh">Try again</button>
        <a class="btn btn-ghost" href="#/recover">Recover by email</a>
      </div>
    </div>
  </main>
  <p v-else-if="!state" class="on-art p-10 font-display text-4xl">Unrolling the map…</p>
  <div v-else class="mx-auto max-w-7xl px-4 pb-[46vh] pt-6">
    <header class="on-art flex min-h-[clamp(9rem,27vh,17rem)] flex-wrap content-end items-end justify-between gap-3">
      <div class="min-w-0 max-w-full">
        <form v-if="rename !== null" class="flex flex-wrap gap-2" @submit.prevent="saveName">
          <input
            v-model="rename"
            required
            maxlength="60"
            aria-label="Game name"
            class="input input-lg w-full max-w-md font-display text-3xl sm:w-96"
            @keydown.esc="rename = null"
          /><button class="btn btn-primary btn-lg" :disabled="renaming">Save</button
          ><button type="button" class="btn btn-ghost btn-lg" @click="rename = null">Cancel</button>
        </form>
        <div v-else class="flex flex-wrap items-end gap-3">
          <h1 class="min-w-0 text-5xl break-words sm:text-7xl">{{ state.campaign.name }}</h1>
          <button v-if="state.me.isDm" class="btn btn-sm" @click="rename = state.campaign.name">Rename</button>
        </div>
        <p v-if="renameError" role="alert" class="font-bold text-error">{{ renameError }}</p>
        <p class="mt-1 text-xl font-medium">
          {{ state.campaign.year }}, as <b>{{ state.me.name }}</b>{{ state.me.isDm ? ', DM' : ''
          }}<template v-if="state.members.length > 1">
            · Party: {{ state.members.map((m) => m.name + (m.isDm ? ' (DM)' : '')).join(', ') }}</template
          >
        </p>
      </div>
      <div v-if="!state.viaEmail" class="flex flex-wrap gap-2">
        <button class="btn btn-sm" :aria-expanded="showAvatar" @click="showAvatar = !showAvatar">My avatar</button
        ><button class="btn btn-sm" :aria-expanded="showLink" @click="showLink = !showLink">
          Save my private link
        </button>
      </div>
      <GameInfo class="w-full" :state="state" :token="token" @refresh="refresh" />
    </header>
    <div v-if="showLink" class="room mt-4 p-4">
      <p class="mb-2">
        This link is your key. Bookmark it to come back, and don't share it: anyone with it can change your answers.
      </p>
      <CopyLink :url="url" label="Your private link" />
    </div>

    <AvatarPanel
      v-if="showAvatar && myself"
      :me="myself"
      :token="token"
      @refresh="refresh"
      @close="showAvatar = false"
    />

    <p v-if="state.viaEmail" class="room mt-4 p-4">
      You opened this from an email link, which stops working after 60 days. Keep using your own saved link for the long
      term{{ state.members.find((m) => m.id === state!.me.id)?.isDm ? ', and to edit the game as DM' : '' }}.
    </p>

    <nav class="leaves mt-5 mb-5" aria-label="Views">
      <button class="leaf" :class="tab === 'home' && 'on'" :aria-current="tab === 'home'" @click="show('home')">
        Home
      </button>
      <button class="leaf" :class="tab === 'mine' && 'on'" :aria-current="tab === 'mine'" @click="go('mine')">
        My nights
      </button>
      <button class="leaf" :class="tab === 'nights' && 'on'" :aria-current="tab === 'nights'" @click="show('nights')">
        Game nights
      </button>
      <button class="leaf" :class="tab === 'wiki' && 'on'" :aria-current="tab === 'wiki'" @click="go('wiki')">
        Wiki
      </button>
      <button
        v-if="state.me.isDm || talk.state.value.open || tab === 'talk'"
        class="leaf"
        :class="tab === 'talk' && 'on'"
        :aria-current="tab === 'talk'"
        @click="show('talk')"
      >
        Table talk
        <span v-if="talk.total.value && tab !== 'talk'" class="new"
          >{{ talk.total.value }}<span class="sr-only"> new</span></span
        >
      </button>
      <button
        v-if="state.me.isDm"
        class="leaf"
        :class="tab === 'party' && 'on'"
        :aria-current="tab === 'party'"
        @click="show('party')"
      >
        Party
      </button>
    </nav>

    <HomePanel
      v-if="tab === 'home'"
      :state="state"
      :token="token"
      :today="today"
      :draft-date="draftDate"
      @refresh="refresh"
      @page="openWiki"
      @mark="go('mine')"
      @drafted="draftDate = ''"
      @month="toMonth"
    />

    <template v-else-if="tab === 'mine'">
      <div class="room sticky top-2 z-20 mb-5 flex flex-wrap items-center gap-2 p-2">
        <div class="join" role="group" aria-label="Answer to paint">
          <button
            v-for="[k, l] in BRUSHES"
            :key="k"
            class="btn join-item px-3"
            :class="
              brush === k && { yes: 'btn-success', maybe: 'btn-warning', no: 'btn-error', clear: 'btn-neutral' }[k]
            "
            :aria-pressed="brush === k"
            @click="brush = k"
          >
            {{ l }}
          </button>
        </div>
        <button
          class="btn"
          :class="showPattern && 'btn-primary'"
          :aria-expanded="showPattern"
          @click="showPattern = !showPattern"
        >
          Fill by pattern
        </button>
        <button class="btn btn-ghost" :disabled="!undoStack.length" @click="undo">Undo</button>
        <span class="ml-auto px-2" role="status"
          ><template v-if="save === 'failed'"
            ><b class="text-error">Not saved. {{ saveError }}</b>
            <button class="ml-1 btn btn-sm" @click="flush()">Retry</button></template
          ><template v-else>{{ save === 'saving' ? 'Saving…' : 'Saved' }}</template></span
        >
      </div>
      <p class="room mb-5 px-4 py-2.5">
        Choose an answer, then tap nights or drag with a mouse. Blank means you haven't answered.
      </p>
      <PatternPanel
        v-if="showPattern"
        :key="state.campaign.year"
        class="mb-5"
        :year="state.campaign.year"
        :marks="marks"
        :today="today"
        @apply="apply($event)"
      />
      <YearMap paint :year="state.campaign.year" :today="today" :cell="myCell" @pick="pick" @drag="drag">
        <template #month="{ month }"
          ><button
            class="btn btn-xs btn-ghost"
            :disabled="brush === 'clear' && !monthHasMarks(month)"
            :aria-label="`${brush === 'clear' ? 'Erase' : 'Mark'} all of ${MONTHS[month]}${brush === 'clear' ? '' : ' ' + brush}`"
            @click="fillMonth(month)"
          >
            {{ brush === 'clear' ? 'Erase all' : `All ${brush}` }}
          </button></template
        >
      </YearMap>
    </template>

    <template v-else-if="tab === 'nights'">
      <p class="room mb-5 p-4 text-xl">
        {{
          everyoneCount
            ? `Everyone can play on ${everyoneCount} night${everyoneCount === 1 ? '' : 's'}.`
            : 'No night works for everyone yet.'
        }}<template v-if="waiting.length"> Waiting on {{ waiting.join(', ') }}.</template>
      </p>
      <div class="mb-6 grid gap-5 lg:grid-cols-2">
        <div class="rock">
          <section class="room flex h-full max-h-[43rem] flex-col p-5">
            <h2 class="text-3xl">Suggested sessions</h2>
            <p class="mb-3">
              {{ CADENCES[state.campaign.prefs.cadence] }}, starting around {{ pretty(state.campaign.prefs.startDate) }}
            </p>
            <ol class="min-h-0 flex-1 divide-y divide-base-300 overflow-y-auto">
              <li v-for="s in schedule" :key="s.ideal" class="py-2">
                <NightRow
                  v-if="s.night"
                  :night="s.night"
                  :size="state.members.length"
                  :confirmed="confirmed.has(s.night.date)"
                  ><button
                    v-if="state.me.isDm && !confirmed.has(s.night.date)"
                    class="btn btn-sm"
                    @click="draftGame(s.night.date)"
                  >
                    Confirm
                  </button></NightRow
                >
                <p v-else class="py-1 pl-[4.25rem]">Around {{ pretty(s.ideal) }}: no night works yet</p>
              </li>
            </ol>
            <p v-if="!schedule.length">No sessions left to plan this year.</p>
          </section>
        </div>
        <div class="rock">
          <section class="room flex h-full max-h-[43rem] flex-col p-5">
            <h2 class="text-3xl">Best nights</h2>
            <p class="mb-3">Nights with the DM and at least the players needed</p>
            <p v-if="!best.length">
              None yet.
              {{
                state.members.length < 2
                  ? 'Add players to start comparing nights.'
                  : 'Nights appear here as people answer.'
              }}
            </p>
            <ol class="min-h-0 flex-1 divide-y divide-base-300 overflow-y-auto">
              <li v-for="n in best.slice(0, limit)" :key="n.date" class="py-2">
                <NightRow :night="n" :size="state.members.length" :confirmed="confirmed.has(n.date)"
                  ><button v-if="state.me.isDm && !confirmed.has(n.date)" class="btn btn-sm" @click="draftGame(n.date)">
                    Confirm
                  </button></NightRow
                >
              </li>
            </ol>
            <button v-if="best.length > limit" class="btn btn-sm mt-3 self-start" @click="limit += 20">
              Show more
            </button>
          </section>
        </div>
      </div>
      <div class="room mb-5 flex flex-wrap items-center gap-x-5 gap-y-2 p-3">
        <span class="flex items-center gap-2"
          ><span class="cell full !w-9"
            >8<i>{{ state.members.length }}</i></span
          >Everyone</span
        ><span class="flex items-center gap-2"><span class="cell most !w-9">8</span>Enough to play</span
        ><span class="flex items-center gap-2"><span class="cell chosen !w-9">8</span>Suggested session</span
        ><span>The small number is how many can come.</span>
      </div>
      <div
        v-if="picked && rated[picked]"
        class="room sticky top-2 z-20 mb-4 flex items-center justify-between gap-3 p-3"
      >
        <NightRow :night="rated[picked]!" :size="state.members.length" :confirmed="confirmed.has(picked)"
          ><button v-if="state.me.isDm && !confirmed.has(picked)" class="btn btn-sm" @click="draftGame(picked)">
            Confirm
          </button></NightRow
        ><button class="btn btn-sm" @click="picked = ''">Close</button>
      </div>
      <YearMap :year="state.campaign.year" :today="today" :cell="partyCell" @pick="picked = $event" />
    </template>

    <WikiTab
      v-else-if="tab === 'wiki'"
      :token="token"
      :is-dm="state.me.isDm"
      :page-id="wikiPage"
      :changed="applied"
      @open="wikiPage = $event"
    />
    <TalkTab
      v-else-if="tab === 'talk'"
      :talk="talk"
      :is-dm="state.me.isDm"
      :members="state.members"
      :me="state.me.id"
      @refresh="refresh()"
    />
    <PartyPanel
      v-else-if="tab === 'party' && state.me.isDm"
      :key="prefsKey"
      :state="state"
      :token="token"
      :counts="counts"
      @refresh="refresh"
      @rekey="rekey"
      @deleted="deleted"
    />
    <TalkDock
      v-if="
        talk.state.value.open &&
        (pinned || ((talk.voice.status.value !== 'off' || talk.voice.note.value) && tab !== 'talk'))
      "
      :talk="talk"
      :is-dm="state.me.isDm"
      :on-tab="tab === 'talk'"
      :members="state.members"
      :me="state.me.id"
      @full="go('talk')"
    />
    <ChatTab
      :token="token"
      :is-dm="state.me.isDm"
      :subscribers="state.subscribers ?? 0"
      :today="today"
      :before-send="flush"
      :apply="applyProposal"
    />
  </div>
</template>
