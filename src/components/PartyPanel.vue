<script setup lang="ts">
import { ref, watch } from 'vue'
import CopyLink from './CopyLink.vue'
import PartyFace from './PartyFace.vue'
import ThemePicker from './ThemePicker.vue'
import PrefsFields from './PrefsFields.vue'
import { ask } from '../lib/ask'
import { api, linkFor, message } from '../lib/api'
import { todayLocal } from '../../shared/dates'
import type { Member, Prefs, State } from '../../shared/types'
const props = defineProps<{ state: State; token: string; counts: Record<string, number> }>()
const emit = defineEmits<{ refresh: []; rekey: [token: string]; deleted: [] }>()
const clone = () => ({ ...props.state.campaign.prefs, weekdays: [...props.state.campaign.prefs.weekdays] }) as Prefs
const prefs = ref<Prefs>(clone()),
  campaignName = ref(props.state.campaign.name)
watch(
  () => props.state.campaign.id,
  () => {
    prefs.value = clone()
  },
)
const newName = ref(''),
  issued = ref<{ name: string; url: string }>(),
  error = ref(''),
  saved = ref(false),
  busy = ref(false)
async function run(fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await fn()
  } catch (e) {
    error.value = message(e)
  } finally {
    busy.value = false
  }
}
const add = () =>
  run(async () => {
    const { token } = await api<{ token: string }>('POST', '/dm/members', props.token, { name: newName.value })
    issued.value = { name: newName.value, url: linkFor('me', token) }
    newName.value = ''
    emit('refresh')
  })
const relink = async (m: Member) => {
  if (
    !(await ask(
      m.isDm
        ? 'Replace your own private link? The old one stops working at once, and your email address is removed.'
        : `Create a new private link for ${m.name}? Their old one stops working, and their email address is removed.`,
      'Make new link',
    ))
  )
    return
  return run(async () => {
    const { token } = await api<{ token: string }>('POST', `/dm/members/${m.id}/link`, props.token)
    if (m.isDm) emit('rekey', token)
    else issued.value = { name: m.name, url: linkFor('me', token) }
  })
}
const renaming = ref<{ id: string; name: string }>()
const saveMember = () =>
  run(async () => {
    const { id, name } = renaming.value!
    await api('PATCH', `/dm/members/${id}`, props.token, { name })
    renaming.value = undefined
    emit('refresh')
  })
const thisYear = Number(todayLocal().slice(0, 4))
const years = [...new Set([thisYear, thisYear + 1, props.state.campaign.year])].sort()
const year = ref(props.state.campaign.year)
const moveYear = () =>
  run(async () => {
    await api('POST', '/dm/year', props.token, { year: year.value })
    emit('refresh')
  })
const typed = ref(''),
  deleting = ref(false)
const keep = () => {
  deleting.value = false
  typed.value = ''
}
const destroy = () =>
  run(async () => {
    await api('DELETE', '/dm/campaign', props.token)
    emit('deleted')
  })
const remove = async (m: Member) => {
  if (await ask(`Remove ${m.name} and all their answers? This can't be undone.`, 'Remove'))
    return run(async () => {
      await api('DELETE', `/dm/members/${m.id}`, props.token)
      emit('refresh')
    })
}
const unface = async (m: Member) => {
  if (await ask(`Remove ${m.name}'s avatar?`, 'Remove'))
    return run(async () => {
      await api('DELETE', `/dm/members/${m.id}/avatar`, props.token)
      emit('refresh')
    })
}
const save = () =>
  run(async () => {
    await api('PATCH', '/dm/campaign', props.token, { name: campaignName.value, prefs: prefs.value })
    saved.value = true
    setTimeout(() => (saved.value = false), 2000)
    emit('refresh')
  })
const setOpen = (openJoin: boolean) =>
  run(async () => {
    await api('PATCH', '/dm/campaign', props.token, { openJoin })
    emit('refresh')
  })
const rotate = async () => {
  if (await ask('Replace the invite link? Anyone holding the old one can no longer join.', 'Replace link'))
    return run(async () => {
      await api('POST', '/dm/join-code', props.token)
      emit('refresh')
    })
}
</script>
<template>
  <p v-if="error" role="alert" class="mb-4 font-bold text-error">{{ error }}</p>
  <div class="grid gap-5 lg:grid-cols-2">
    <div class="rock lg:col-span-2">
      <section class="room space-y-4 p-5">
        <h2 class="text-3xl">The party</h2>
        <div v-if="issued" class="border-2 border-success p-3" role="status">
          <p class="mb-2">
            <b>Private link for {{ issued.name }}.</b> Send it to them now: it is shown only once.
          </p>
          <CopyLink :url="issued.url" :label="`Private link for ${issued.name}`" />
        </div>
        <ul class="party-list">
          <li v-for="m in state.members" :key="m.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <form v-if="renaming?.id === m.id" class="join w-full" @submit.prevent="saveMember">
              <input
                v-model="renaming.name"
                required
                maxlength="30"
                autocomplete="off"
                class="input join-item min-w-0 flex-1"
                :aria-label="`New name for ${m.name}`"
                @keydown.esc="renaming = undefined"
              /><button class="btn btn-primary join-item" :disabled="busy">Save</button
              ><button type="button" class="btn join-item" @click="renaming = undefined">Cancel</button>
            </form>
            <template v-else
              ><PartyFace :id="m.id" :name="m.name" :avatar="m.avatar" /><span class="min-w-0 flex-[1_1_9rem]"
                ><b class="break-words">{{ m.name }}</b>
                <span v-if="m.isDm" class="ml-1 badge badge-sm badge-neutral">DM</span><br /><span class="text-sm">{{
                  counts[m.id] ? `${counts[m.id]} nights answered` : 'No answers yet'
                }}</span></span
              >
              <button v-if="m.avatar && !m.isDm" class="btn btn-sm btn-ghost" :disabled="busy" @click="unface(m)">
                Remove avatar</button
              ><button class="btn btn-sm" :disabled="busy" @click="renaming = { id: m.id, name: m.name }">Rename</button
              ><button class="btn btn-sm" :disabled="busy" @click="relink(m)">New link</button
              ><button v-if="!m.isDm" class="btn btn-sm btn-ghost text-error" :disabled="busy" @click="remove(m)">
                Remove
              </button></template
            >
          </li>
        </ul>
        <div class="grid items-start gap-x-10 gap-y-4 lg:grid-cols-2">
          <form class="join w-full" @submit.prevent="add">
            <input
              v-model="newName"
              required
              maxlength="30"
              autocomplete="off"
              class="input join-item min-w-0 flex-1"
              placeholder="Player name"
              aria-label="Player name"
            /><button class="btn btn-primary join-item" :disabled="busy">Add player</button>
          </form>
          <div class="space-y-2">
            <div class="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <label class="flex items-center gap-3 font-bold"
                ><input
                  type="checkbox"
                  class="toggle"
                  :checked="state.campaign.openJoin"
                  :disabled="busy"
                  @change="setOpen(($event.target as HTMLInputElement).checked)"
                />
                Let players add themselves</label
              >
              <button
                v-if="state.campaign.openJoin && state.campaign.joinCode"
                class="btn btn-sm btn-ghost"
                @click="rotate"
              >
                Replace invite link
              </button>
            </div>
            <CopyLink
              v-if="state.campaign.openJoin && state.campaign.joinCode"
              :url="linkFor('join', state.campaign.joinCode)"
              label="Invite link"
            />
          </div>
        </div>
      </section>
    </div>
    <div class="rock lg:col-span-2">
      <ThemePicker :theme="state.campaign.theme" :token="token" @refresh="emit('refresh')" />
    </div>
    <form class="rock flex flex-col" @submit.prevent="save">
      <section class="room flex-1 space-y-4 p-5">
        <h2 class="text-3xl">Campaign rhythm</h2>
        <label class="block"
          ><span class="font-bold">Campaign name</span
          ><input v-model="campaignName" required maxlength="60" class="input mt-1 w-full"
        /></label>
        <PrefsFields v-model="prefs" :year="state.campaign.year" />
        <button class="btn btn-primary" :disabled="busy">{{ saved ? 'Saved' : 'Save preferences' }}</button>
      </section>
    </form>
    <div class="rock flex flex-col">
      <section class="room flex flex-1 flex-col justify-between gap-5 p-5">
        <form class="space-y-2" @submit.prevent="moveYear">
          <h2 class="text-3xl">Calendar year</h2>
          <p>
            Move the whole party to another year. Everyone keeps their links and email updates, and each year's answers
            and games are kept, so you can move back.
          </p>
          <div class="join">
            <select v-model.number="year" class="select join-item" aria-label="Calendar year">
              <option v-for="y in years" :key="y" :value="y">{{ y }}</option></select
            ><button class="btn join-item" :disabled="busy || year === state.campaign.year">Move</button>
          </div>
        </form>
        <div class="space-y-2 border-t border-base-300 pt-4">
          <h2 class="text-3xl">Delete campaign</h2>
          <p>
            Removes every player, answer, game, update and email address. This can't be undone. Calendars are also
            deleted a year after their year ends.
          </p>
          <button v-if="!deleting" class="btn btn-sm btn-ghost text-error" @click="deleting = true">
            Delete this campaign
          </button>
          <form v-else class="space-y-2" @submit.prevent="destroy">
            <label class="block"
              ><span class="font-bold">Type {{ state.campaign.name }} to confirm</span
              ><input v-model="typed" autocomplete="off" class="input mt-1 w-full"
            /></label>
            <div class="flex gap-2">
              <button class="btn btn-error" :disabled="busy || typed.trim() !== state.campaign.name">
                Delete for everyone</button
              ><button type="button" class="btn btn-ghost" @click="keep">Keep it</button>
            </div>
          </form>
        </div>
      </section>
    </div>
  </div>
</template>
