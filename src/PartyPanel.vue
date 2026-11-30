<script setup lang="ts">
import { ref, watch } from 'vue'
import CopyLink from './CopyLink.vue'
import PrefsFields from './PrefsFields.vue'
import { api, linkFor, message } from './lib/api'
import type { Member, Prefs, State } from '../shared/types'
const props = defineProps<{ state: State; token: string; counts: Record<string, number> }>()
const emit = defineEmits<{ refresh: []; rekey: [token: string] }>()
const clone = () => ({ ...props.state.campaign.prefs, weekdays: [...props.state.campaign.prefs.weekdays] }) as Prefs
const prefs = ref<Prefs>(clone()), campaignName = ref(props.state.campaign.name)
watch(() => props.state.campaign.id, () => { prefs.value = clone() })
const newName = ref(''), issued = ref<{ name: string; url: string }>(), error = ref(''), saved = ref(false), busy = ref(false)
async function run(fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = true; error.value = ''
  try { await fn() } catch (e) { error.value = message(e) } finally { busy.value = false }
}
const add = () => run(async () => {
  const { token } = await api<{ token: string }>('POST', '/dm/members', props.token, { name: newName.value })
  issued.value = { name: newName.value, url: linkFor('me', token) }; newName.value = ''; emit('refresh')
})
const relink = (m: Member) => {
  if (!confirm(m.isDm ? 'Replace your own private link? The old one stops working at once.' : `Create a new private link for ${m.name}? Their old one stops working.`)) return
  return run(async () => {
    const { token } = await api<{ token: string }>('POST', `/dm/members/${m.id}/link`, props.token)
    if (m.isDm) emit('rekey', token); else issued.value = { name: m.name, url: linkFor('me', token) }
  })
}
const remove = (m: Member) => { if (confirm(`Remove ${m.name} and all their answers? This can't be undone.`)) return run(async () => { await api('DELETE', `/dm/members/${m.id}`, props.token); emit('refresh') }) }
const save = () => run(async () => {
  await api('PATCH', '/dm/campaign', props.token, { name: campaignName.value, prefs: prefs.value })
  saved.value = true; setTimeout(() => (saved.value = false), 2000); emit('refresh')
})
const setOpen = (openJoin: boolean) => run(async () => { await api('PATCH', '/dm/campaign', props.token, { openJoin }); emit('refresh') })
const rotate = () => { if (confirm('Replace the invite link? Anyone holding the old one can no longer join.')) return run(async () => { await api('POST', '/dm/join-code', props.token); emit('refresh') }) }
</script>
<template>
  <p v-if="error" role="alert" class="mb-4 font-bold text-error">{{ error }}</p>
  <div class="grid items-start gap-5 lg:grid-cols-2">
    <div class="rock"><section class="room space-y-4 p-5">
      <h2 class="text-3xl">The party</h2>
      <div v-if="issued" class="border-2 border-success p-3" role="status"><p class="mb-2"><b>Private link for {{ issued.name }}.</b> Send it to them now: it is shown only once.</p><CopyLink :url="issued.url" :label="`Private link for ${issued.name}`" /></div>
      <ul class="divide-y divide-base-300"><li v-for="m in state.members" :key="m.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
        <span class="min-w-0 flex-1"><b class="break-words">{{ m.name }}</b> <span v-if="m.isDm" class="badge badge-sm badge-neutral">DM</span><br><span class="text-sm">{{ counts[m.id] ? `${counts[m.id]} nights answered` : 'No answers yet' }}</span></span>
        <button class="btn btn-sm" :disabled="busy" @click="relink(m)">New link</button><button v-if="!m.isDm" class="btn btn-sm btn-ghost text-error" :disabled="busy" @click="remove(m)">Remove</button></li></ul>
      <form class="join w-full" @submit.prevent="add"><input v-model="newName" required maxlength="30" autocomplete="off" class="input join-item min-w-0 flex-1" placeholder="Player name" aria-label="Player name"><button class="btn btn-primary join-item" :disabled="busy">Add player</button></form>
      <div class="space-y-2 border-t border-base-300 pt-4">
        <label class="flex items-center gap-3 font-bold"><input type="checkbox" class="toggle" :checked="state.campaign.openJoin" :disabled="busy" @change="setOpen(($event.target as HTMLInputElement).checked)"> Let players add themselves</label>
        <template v-if="state.campaign.openJoin && state.campaign.joinCode"><CopyLink :url="linkFor('join', state.campaign.joinCode)" label="Invite link" /><button class="btn btn-sm btn-ghost" @click="rotate">Replace invite link</button></template>
      </div>
    </section></div>
    <form class="rock" @submit.prevent="save"><section class="room space-y-4 p-5">
      <h2 class="text-3xl">Campaign rhythm</h2>
      <label class="block"><span class="font-bold">Campaign name</span><input v-model="campaignName" required maxlength="60" class="input mt-1 w-full"></label>
      <PrefsFields v-model="prefs" :year="state.campaign.year" />
      <button class="btn btn-primary" :disabled="busy">{{ saved ? 'Saved' : 'Save preferences' }}</button>
    </section></form>
  </div>
</template>
