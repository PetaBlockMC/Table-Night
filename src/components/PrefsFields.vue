<script setup lang="ts">
import { CADENCES, MAX_MIN_PLAYERS, START_FLEX, type Prefs } from '../../shared/types'
import { WEEKDAYS, WEEKDAYS_LONG } from '../../shared/dates'
const p = defineModel<Prefs>({ required: true })
defineProps<{ year: number }>()
const FLEX: Record<number, string> = {
  0: 'No days (exact date)',
  3: '3 days either way',
  7: '1 week either way',
  14: '2 weeks either way',
}
const toggle = (d: number) => {
  const w = p.value.weekdays
  p.value.weekdays = w.includes(d) ? w.filter((x) => x !== d) : [...w, d].sort()
}
</script>
<template>
  <div class="grid gap-4 sm:grid-cols-2">
    <label class="block"
      ><span class="font-bold">How often you play</span>
      <select v-model="p.cadence" class="select mt-1 w-full">
        <option v-for="(l, k) in CADENCES" :key="k" :value="k">{{ l }}</option>
      </select></label
    >
    <label class="block"
      ><span class="font-bold">Players needed, besides you</span>
      <select v-model.number="p.minPlayers" class="select mt-1 w-full">
        <option :value="0">Everyone</option>
        <option v-for="n in MAX_MIN_PLAYERS" :key="n" :value="n">At least {{ n }}</option>
      </select></label
    >
    <label class="block"
      ><span class="font-bold">First session on or around</span>
      <input
        v-model="p.startDate"
        type="date"
        required
        :min="`${year}-01-01`"
        :max="`${year}-12-31`"
        class="input mt-1 w-full"
    /></label>
    <label class="block"
      ><span class="font-bold">Start date can move by</span>
      <select v-model.number="p.startFlex" class="select mt-1 w-full">
        <option v-for="d in START_FLEX" :key="d" :value="d">{{ FLEX[d] }}</option>
      </select></label
    >
    <fieldset class="sm:col-span-2">
      <legend class="font-bold">Preferred nights <span class="font-normal">(none chosen means any night)</span></legend>
      <div class="mt-1 flex flex-wrap gap-1">
        <button
          v-for="(d, i) in WEEKDAYS"
          :key="d"
          type="button"
          class="btn btn-sm"
          :class="p.weekdays.includes(i) && 'btn-primary'"
          :aria-label="WEEKDAYS_LONG[i]"
          :aria-pressed="p.weekdays.includes(i)"
          @click="toggle(i)"
        >
          {{ d }}
        </button>
      </div>
    </fieldset>
  </div>
</template>
