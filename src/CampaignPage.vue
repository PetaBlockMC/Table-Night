<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import YearMap, { type Cell } from './YearMap.vue'
import PatternPanel from './PatternPanel.vue'
import PartyPanel from './PartyPanel.vue'
import HomePanel from './HomePanel.vue'
import NightRow from './NightRow.vue'
import ChatTab from './ChatTab.vue'
import CopyLink from './CopyLink.vue'
import RealmMap from './RealmMap.vue'
import { ApiError, api, linkFor, message } from './lib/api'
import { MONTHS, monthDates, pretty, todayLocal } from '../shared/dates'
import { bestNights, planSchedule, rateNight } from '../shared/planner'
import { plan, type Change } from '../shared/patterns'
import type { Proposal } from '../shared/assistant'
import { CADENCES, type State, type Status } from '../shared/types'

const props = defineProps<{ token: string }>()
const state = ref<State>(), error = ref(''), today = ref(todayLocal())
const tab = ref<'home' | 'mine' | 'nights' | 'party'>('home')
const brush = ref<Status | 'clear'>('yes'), showPattern = ref(false), showLink = ref(false), limit = ref(12), picked = ref('')
const BRUSHES = [['yes', '✓ Yes'], ['maybe', '? Maybe'], ['no', '✕ No'], ['clear', 'Erase']] as const

// Saving: edits show at once, collect here, and are sent in order.
let pending: Change = {}, timer = 0, edits = 0
const save = ref<'saved' | 'saving' | 'failed'>('saved'), saveError = ref('')
const undoStack = ref<Change[]>([])
let flushing: Promise<void> | null = null
async function flush(keepalive = false) {
  clearTimeout(timer)
  if (flushing) { await flushing; if (save.value === 'failed') return }
  if (!Object.keys(pending).length) return
  const sending = pending
  pending = {}; save.value = 'saving'
  flushing = api<void>('PUT', '/availability', props.token, { changes: sending }, keepalive)
    .then(() => { save.value = Object.keys(pending).length ? 'saving' : 'saved' })
    .catch((e) => { pending = { ...sending, ...pending }; save.value = 'failed'; saveError.value = message(e) })
    .finally(() => { flushing = null })
  await flushing
}
function apply(c: Change, undoable = true) {
  const s = state.value
  if (!s || !Object.keys(c).length) return
  const marks = s.availability[s.me.id] ??= {}, inverse: Change = {}
  for (const [d, st] of Object.entries(c)) {
    inverse[d] = marks[d] ?? null
    if (st) marks[d] = st; else delete marks[d]
  }
  if (undoable) undoStack.value = [...undoStack.value.slice(-49), inverse]
  Object.assign(pending, c); edits++
  save.value = 'saving'
  clearTimeout(timer); timer = window.setTimeout(() => void flush(), 600)
}
function undo() { const u = undoStack.value.pop(); if (u) apply(u, false) }

async function load() {
  await flush()
  const before = edits
  try {
    const s = await api<State>('GET', '/state', props.token)
    // Never let a refresh hide answers that are still unsaved.
    const mine = s.availability[s.me.id] ??= {}
    for (const [d, st] of Object.entries(pending)) { if (st) mine[d] = st; else delete mine[d] }
    if (edits !== before && state.value) s.availability[s.me.id] = state.value.availability[s.me.id] ?? {}
    if (!state.value && !s.viaEmail && !Object.keys(mine).length) showLink.value = true // first visit: save the key
    state.value = s; error.value = ''; document.title = `${s.campaign.name} · Table Night`
  } catch (e) { if (!state.value || (e instanceof ApiError && e.status === 401)) error.value = message(e) }
}
const onHide = () => { if (document.hidden) void flush(true); else { today.value = todayLocal(); void load() } }
const onLeave = (e: BeforeUnloadEvent) => { if (save.value !== 'saved') { void flush(true); e.preventDefault() } }
onMounted(() => { void load(); document.addEventListener('visibilitychange', onHide); addEventListener('beforeunload', onLeave) })
onUnmounted(() => { void flush(true); document.removeEventListener('visibilitychange', onHide); removeEventListener('beforeunload', onLeave) })

const marks = computed(() => state.value?.availability[state.value.me.id] ?? {})
const myCell = (d: string): Cell => {
  const st = marks.value[d]
  return { cls: st, glyph: st && { yes: '✓', maybe: '?', no: '✕' }[st], label: st ? { yes: 'Yes', maybe: 'Maybe', no: 'No' }[st] : 'No answer' }
}
const wanted = (): Status | null => brush.value === 'clear' ? null : brush.value
const pick = (d: string) => { if (d >= today.value) apply({ [d]: marks.value[d] === wanted() ? null : wanted() }) }
const drag = (d: string) => { if (d >= today.value) apply(plan([d], wanted, marks.value, today.value, false)) }
const fillMonth = (m: number) => apply(plan(monthDates(state.value!.campaign.year, m), wanted, marks.value, today.value, false))
const monthHasMarks = (m: number) => monthDates(state.value!.campaign.year, m).some((d) => marks.value[d])

const best = computed(() => state.value ? bestNights(state.value, today.value) : [])
const schedule = computed(() => state.value ? planSchedule(state.value, today.value) : [])
const chosen = computed(() => new Set(schedule.value.flatMap((x) => x.night ? [x.night.date] : [])))
const confirmed = computed(() => new Set(state.value?.games.map((g) => g.date)))
async function toMonth(m: number) {
  tab.value = 'mine'; await nextTick()
  document.getElementById(`month-${m}`)?.scrollIntoView({ block: 'center' })
}
const draftDate = ref('')
function draftGame(d: string) { draftDate.value = d; tab.value = 'home' }
const everyoneCount = computed(() => best.value.filter((n) => n.everyone).length)
const waiting = computed(() => state.value?.members.filter((m) => !Object.keys(state.value!.availability[m.id] ?? {}).length).map((m) => m.name) ?? [])
const counts = computed(() => Object.fromEntries(Object.entries(state.value?.availability ?? {}).map(([k, v]) => [k, Object.keys(v).length])))
const rated = computed(() => {
  const out: Record<string, ReturnType<typeof rateNight>> = {}
  const s = state.value
  if (s) for (let m = 0; m < 12; m++) for (const d of monthDates(s.campaign.year, m)) out[d] = rateNight(d, s)
  return out
})
const partyCell = (d: string): Cell => {
  const n = rated.value[d]!, coming = n.yes.length + n.maybe.length
  return { cls: n.everyone ? 'full' : n.playable ? 'most' : '', glyph: coming ? String(coming) : '', chosen: chosen.value.has(d),
    label: `${coming} of ${state.value!.members.length} can play${chosen.value.has(d) ? ', suggested session' : ''}` }
}
// The chat never saves anything itself; this runs only when the person presses Apply.
// Finished parts are cleared as they go, so retrying after a failure can't repeat a post or an email.
async function applyProposal(p: Proposal, notify: boolean): Promise<string> {
  const s = state.value
  if (!s) return ''
  let sent = 0, failed = 0, note = ''
  const count = (r: { sent?: number; failed?: number; note?: string }) => { sent += r.sent ?? 0; failed += r.failed ?? 0; note ||= r.note ?? '' }
  const { prefs, ...rest } = p.settings
  try {
    if (Object.keys(p.settings).length || p.info) {
      await api('PATCH', '/dm/campaign', props.token, { ...rest, ...(prefs && { prefs: { ...s.campaign.prefs, ...prefs } }), ...(p.info && { info: p.info.text, infoBase: p.info.base }) })
      p.settings = {}; p.info = null
    }
    while (p.games[0]) {
      const { date, remove, ...g } = p.games[0]
      count(remove ? await api('DELETE', `/dm/games/${date}${notify ? '?notify=1' : ''}`, props.token) : await api('PUT', `/dm/games/${date}`, props.token, { ...g, notify }))
      p.games.shift()
    }
    if (p.post) { count(await api('POST', '/dm/posts', props.token, { ...p.post, notify })); p.post = null }
    if (Object.keys(p.changes).length) {
      apply(p.changes)
      await flush()
      if (save.value === 'failed') throw new Error(saveError.value)
    }
  } finally { void load() }
  return note || (sent || failed ? `Emailed ${sent}${failed ? `; ${failed} could not be sent` : ''}.` : '')
}
const rename = ref<string | null>(null), renaming = ref(false), renameError = ref('')
async function saveName() {
  renaming.value = true; renameError.value = ''
  try { await api('PATCH', '/dm/campaign', props.token, { name: rename.value }); rename.value = null; await load() } catch (e) { renameError.value = message(e) } finally { renaming.value = false }
}
const prefsKey = computed(() => JSON.stringify([state.value?.campaign.name, state.value?.campaign.prefs]))
const rekey = (t: string) => { location.replace(`#/me/${t}`) }
const url = computed(() => linkFor('me', props.token))
</script>
<template>
  <main v-if="error" class="mx-auto max-w-xl px-4 py-24"><div class="rock"><div class="room p-6"><h1 class="text-4xl">The door won't open</h1><p class="my-4" role="alert">{{ error }}</p><button class="btn btn-primary" @click="load">Try again</button></div></div></main>
  <p v-else-if="!state" class="on-art p-10 font-display text-4xl">Unrolling the map…</p>
  <div v-else class="mx-auto max-w-7xl px-4 pb-[46vh] pt-6">
    <header class="on-art flex min-h-[clamp(9rem,27vh,17rem)] flex-wrap content-end items-end justify-between gap-3">
      <div class="min-w-0">
        <form v-if="rename !== null" class="flex flex-wrap gap-2" @submit.prevent="saveName"><input v-model="rename" required maxlength="60" aria-label="Game name" class="input input-lg w-full max-w-md font-display text-3xl sm:w-96" @keydown.esc="rename = null"><button class="btn btn-primary btn-lg" :disabled="renaming">Save</button><button type="button" class="btn btn-ghost btn-lg" @click="rename = null">Cancel</button></form>
        <div v-else class="flex flex-wrap items-end gap-3"><h1 class="min-w-0 text-5xl break-words sm:text-7xl">{{ state.campaign.name }}</h1><button v-if="state.me.isDm" class="btn btn-sm" @click="rename = state.campaign.name">Rename</button></div>
        <p v-if="renameError" role="alert" class="font-bold text-error">{{ renameError }}</p><p class="mt-1 text-xl font-medium">{{ state.campaign.year }}, as <b>{{ state.me.name }}</b>{{ state.me.isDm ? ', DM' : '' }}</p></div>
      <button v-if="!state.viaEmail" class="btn btn-sm" :aria-expanded="showLink" @click="showLink = !showLink">Save my private link</button>
    </header>
    <div v-if="showLink" class="room mt-4 max-w-2xl p-4"><p class="mb-2">This link is your key. Bookmark it to come back, and don't share it: anyone with it can change your answers.</p><CopyLink :url="url" label="Your private link" /></div>

    <p v-if="state.viaEmail" class="room mt-4 p-4">You opened this from an email link, which stops working after 60 days. Keep using your own saved link for the long term{{ state.members.find((m) => m.id === state!.me.id)?.isDm ? ', and to edit the game as DM' : '' }}.</p>

    <nav class="leaves mt-5 mb-5" aria-label="Views">
      <button class="leaf" :class="tab === 'home' && 'on'" :aria-current="tab === 'home'" @click="tab = 'home'; load()">Home</button>
      <button class="leaf" :class="tab === 'mine' && 'on'" :aria-current="tab === 'mine'" @click="tab = 'mine'">My nights</button>
      <button class="leaf" :class="tab === 'nights' && 'on'" :aria-current="tab === 'nights'" @click="tab = 'nights'; load()">Game nights</button>
      <button v-if="state.me.isDm" class="leaf" :class="tab === 'party' && 'on'" :aria-current="tab === 'party'" @click="tab = 'party'; load()">Party</button>
    </nav>

    <HomePanel v-if="tab === 'home'" :state="state" :token="token" :today="today" :draft-date="draftDate" @refresh="load" @mark="tab = 'mine'" @drafted="draftDate = ''"><RealmMap class="order-2 lg:order-none" :year="state.campaign.year" :today="today" :marks="marks" :games="state.games" @month="toMonth" /></HomePanel>

    <template v-else-if="tab === 'mine'">
      <div class="room sticky top-2 z-20 mb-5 flex flex-wrap items-center gap-2 p-2">
        <div class="join" role="group" aria-label="Answer to paint">
          <button v-for="[k, l] in BRUSHES" :key="k" class="btn join-item px-3" :class="brush === k && { yes: 'btn-success', maybe: 'btn-warning', no: 'btn-error', clear: 'btn-neutral' }[k]" :aria-pressed="brush === k" @click="brush = k">{{ l }}</button></div>
        <button class="btn" :class="showPattern && 'btn-primary'" :aria-expanded="showPattern" @click="showPattern = !showPattern">Fill by pattern</button>
        <button class="btn btn-ghost" :disabled="!undoStack.length" @click="undo">Undo</button>
        <span class="ml-auto px-2" role="status"><template v-if="save === 'failed'"><b class="text-error">Not saved. {{ saveError }}</b> <button class="btn btn-sm" @click="flush()">Retry</button></template><template v-else>{{ save === 'saving' ? 'Saving…' : 'Saved' }}</template></span>
      </div>
      <p class="room mb-5 px-4 py-2.5">Choose an answer, then tap nights or drag with a mouse. Blank means you haven't answered.</p>
      <PatternPanel v-if="showPattern" class="mb-5" :year="state.campaign.year" :marks="marks" :today="today" @apply="apply($event)" />
      <YearMap paint :year="state.campaign.year" :today="today" :cell="myCell" @pick="pick" @drag="drag">
        <template #month="{ month }"><button class="btn btn-xs btn-ghost" :disabled="brush === 'clear' && !monthHasMarks(month)" :aria-label="`${brush === 'clear' ? 'Erase' : 'Mark'} all of ${MONTHS[month]}${brush === 'clear' ? '' : ' ' + brush}`" @click="fillMonth(month)">{{ brush === 'clear' ? 'Erase all' : `All ${brush}` }}</button></template>
      </YearMap>
    </template>

    <template v-else-if="tab === 'nights'">
      <p class="room mb-5 p-4 text-xl">{{ everyoneCount ? `Everyone can play on ${everyoneCount} night${everyoneCount === 1 ? '' : 's'}.` : 'No night works for everyone yet.' }}<template v-if="waiting.length"> Waiting on {{ waiting.join(', ') }}.</template></p>
      <div class="mb-6 grid gap-5 lg:grid-cols-2">
        <div class="rock"><section class="room flex h-full max-h-[43rem] flex-col p-5"><h2 class="text-3xl">Suggested sessions</h2>
          <p class="mb-3">{{ CADENCES[state.campaign.prefs.cadence] }}, starting around {{ pretty(state.campaign.prefs.startDate) }}</p>
          <ol class="min-h-0 flex-1 divide-y divide-base-300 overflow-y-auto"><li v-for="s in schedule" :key="s.ideal" class="py-2"><NightRow v-if="s.night" :night="s.night" :size="state.members.length" :confirmed="confirmed.has(s.night.date)"><button v-if="state.me.isDm && !confirmed.has(s.night.date)" class="btn btn-sm" @click="draftGame(s.night.date)">Confirm</button></NightRow><p v-else class="py-1 pl-[4.25rem]">Around {{ pretty(s.ideal) }}: no night works yet</p></li></ol>
          <p v-if="!schedule.length">No sessions left to plan this year.</p></section></div>
        <div class="rock"><section class="room flex h-full max-h-[43rem] flex-col p-5"><h2 class="text-3xl">Best nights</h2><p class="mb-3">Nights with the DM and at least the players needed</p>
          <p v-if="!best.length">None yet. {{ state.members.length < 2 ? 'Add players to start comparing nights.' : 'Nights appear here as people answer.' }}</p>
          <ol class="min-h-0 flex-1 divide-y divide-base-300 overflow-y-auto"><li v-for="n in best.slice(0, limit)" :key="n.date" class="py-2"><NightRow :night="n" :size="state.members.length" :confirmed="confirmed.has(n.date)"><button v-if="state.me.isDm && !confirmed.has(n.date)" class="btn btn-sm" @click="draftGame(n.date)">Confirm</button></NightRow></li></ol>
          <button v-if="best.length > limit" class="btn btn-sm mt-3 self-start" @click="limit += 20">Show more</button></section></div>
      </div>
      <div class="room mb-5 flex flex-wrap items-center gap-x-5 gap-y-2 p-3"><span class="flex items-center gap-2"><span class="cell full !w-9">8<i>{{ state.members.length }}</i></span>Everyone</span><span class="flex items-center gap-2"><span class="cell most !w-9">8</span>Enough to play</span><span class="flex items-center gap-2"><span class="cell chosen !w-9">8</span>Suggested session</span><span>The small number is how many can come.</span></div>
      <div v-if="picked && rated[picked]" class="room sticky top-2 z-20 mb-4 flex items-center justify-between gap-3 p-3"><NightRow :night="rated[picked]!" :size="state.members.length" :confirmed="confirmed.has(picked)"><button v-if="state.me.isDm && !confirmed.has(picked)" class="btn btn-sm" @click="draftGame(picked)">Confirm</button></NightRow><button class="btn btn-sm" @click="picked = ''">Close</button></div>
      <YearMap :year="state.campaign.year" :today="today" :cell="partyCell" @pick="picked = $event" />
    </template>

    <PartyPanel v-else :key="prefsKey" :state="state" :token="token" :counts="counts" @refresh="load" @rekey="rekey" />
    <ChatTab :token="token" :is-dm="state.me.isDm" :subscribers="state.subscribers ?? 0" :today="today" :before-send="flush" :apply="applyProposal" />
  </div>
</template>
