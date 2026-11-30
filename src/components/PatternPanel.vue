<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Marks, Status } from '../../shared/types'
import { copyWeek, matchPattern, plan, type Change } from '../../shared/patterns'
import { MONTHS, WEEKDAYS, WEEKDAYS_LONG, addDays, pretty, weekday } from '../../shared/dates'
const props = defineProps<{ year: number; marks: Marks; today: string }>()
const emit = defineEmits<{ apply: [c: Change] }>()
const mode = ref<'weekday' | 'week' | 'copy'>('weekday')
const ordinals = ref<number[]>([]),
  days = ref<number[]>([5]),
  months = ref<number[]>([])
const status = ref<Status | 'clear'>('yes'),
  onlyBlank = ref(true),
  every = ref(1)
const source = ref(props.today.startsWith(String(props.year)) ? props.today : `${props.year}-01-01`)
const ORD = [
  [1, 'First'],
  [2, '2nd'],
  [3, '3rd'],
  [4, '4th'],
  [5, '5th'],
  [-1, 'Last'],
] as const
const MODES = [
  ['weekday', 'Day of the week'],
  ['week', 'Week of the month'],
  ['copy', 'Copy a week'],
] as const
const flip = (list: number[], v: number) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
const keepMarked = computed(() => onlyBlank.value && (mode.value === 'copy' || status.value !== 'clear'))
const week = computed(() => {
  if (!source.value) return ''
  const s = addDays(source.value, -weekday(source.value))
  return `${pretty(s)} to ${pretty(addDays(s, 6))}`
})
const changes = computed<Change>(() => {
  if (mode.value === 'copy')
    return source.value
      ? copyWeek(props.year, source.value, every.value, props.marks, props.today, keepMarked.value)
      : {}
  const st = status.value
  return plan(
    matchPattern(props.year, {
      mode: mode.value,
      ordinals: ordinals.value,
      weekdays: days.value,
      months: months.value,
    }),
    () => (st === 'clear' ? null : st),
    props.marks,
    props.today,
    keepMarked.value,
  )
})
const count = computed(() => Object.keys(changes.value).length)
const summary = computed(() => {
  const o =
    ORD.filter(([v]) => ordinals.value.includes(v))
      .map(([, l]) => l.toLowerCase())
      .join(', ') || 'every'
  const d =
    [...days.value]
      .sort()
      .map((x) => WEEKDAYS_LONG[x])
      .join(', ') || 'no days chosen'
  const m =
    [...months.value]
      .sort((a, b) => a - b)
      .map((x) => MONTHS[x]!.slice(0, 3))
      .join(', ') || 'every month'
  return mode.value === 'weekday' ? `${o} ${d} of ${m}` : `${d} in ${o} week of ${m}`
})
</script>
<template>
  <div class="rock">
    <section class="room p-4 sm:p-5" aria-label="Fill by pattern">
      <h2 class="text-3xl">Fill by pattern</h2>
      <div class="mt-2 flex flex-wrap gap-1">
        <button
          v-for="[k, l] in MODES"
          :key="k"
          type="button"
          class="btn btn-sm"
          :class="mode === k && 'btn-neutral'"
          :aria-pressed="mode === k"
          @click="mode = k"
        >
          {{ l }}
        </button>
      </div>
      <div v-if="mode !== 'copy'" class="mt-4 grid gap-4 md:grid-cols-3">
        <fieldset>
          <legend class="font-bold">{{ mode === 'weekday' ? 'Which ones' : 'Which weeks' }}</legend>
          <div class="mt-1 flex flex-wrap gap-1">
            <button
              type="button"
              class="btn btn-sm"
              :class="!ordinals.length && 'btn-primary'"
              :aria-pressed="!ordinals.length"
              @click="ordinals = []"
            >
              Every
            </button>
            <template v-for="[v, l] in ORD" :key="v"
              ><button
                type="button"
                class="btn btn-sm"
                :class="ordinals.includes(v) && 'btn-primary'"
                :aria-pressed="ordinals.includes(v)"
                @click="ordinals = flip(ordinals, v)"
              >
                {{ l }}
              </button></template
            >
          </div>
        </fieldset>
        <fieldset>
          <legend class="font-bold">Days</legend>
          <div class="mt-1 flex flex-wrap gap-1">
            <button
              v-for="(d, i) in WEEKDAYS"
              :key="d"
              type="button"
              class="btn btn-sm"
              :aria-label="WEEKDAYS_LONG[i]"
              :class="days.includes(i) && 'btn-primary'"
              :aria-pressed="days.includes(i)"
              @click="days = flip(days, i)"
            >
              {{ d }}
            </button>
          </div>
        </fieldset>
        <fieldset>
          <legend class="font-bold">Months</legend>
          <div class="mt-1 flex flex-wrap gap-1">
            <button
              type="button"
              class="btn btn-sm"
              :class="!months.length && 'btn-primary'"
              :aria-pressed="!months.length"
              @click="months = []"
            >
              All
            </button>
            <button
              v-for="(m, i) in MONTHS"
              :key="m"
              type="button"
              class="btn btn-sm px-2"
              :aria-label="m"
              :class="months.includes(i) && 'btn-primary'"
              :aria-pressed="months.includes(i)"
              @click="months = flip(months, i)"
            >
              {{ m.slice(0, 3) }}
            </button>
          </div>
        </fieldset>
      </div>
      <div v-else class="mt-4 grid gap-4 sm:grid-cols-2">
        <label class="block"
          ><span class="font-bold">Any day in the week to copy</span
          ><input
            v-model="source"
            type="date"
            :min="`${year}-01-01`"
            :max="`${year}-12-31`"
            class="input mt-1 w-full"
          /><span class="text-sm">{{ week }}</span></label
        >
        <label class="block"
          ><span class="font-bold">Repeat it through the year</span
          ><select v-model.number="every" class="select mt-1 w-full">
            <option :value="1">Every week</option>
            <option v-for="n in [2, 3, 4]" :key="n" :value="n">Every {{ n }} weeks</option>
          </select></label
        >
      </div>
      <div class="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-base-300 pt-4">
        <label v-if="mode !== 'copy'" class="flex items-center gap-2"
          ><span class="font-bold">Mark as</span>
          <select v-model="status" class="select w-28">
            <option value="yes">Yes</option>
            <option value="maybe">Maybe</option>
            <option value="no">No</option>
            <option value="clear">Blank</option>
          </select></label
        >
        <label v-if="mode === 'copy' || status !== 'clear'" class="flex items-center gap-2"
          ><input v-model="onlyBlank" type="checkbox" class="checkbox" /> Keep nights I've already marked</label
        >
        <div class="flex flex-wrap items-center gap-3 md:ml-auto">
          <span v-if="mode !== 'copy'" class="text-sm">{{ summary }}</span>
          <button type="button" class="btn btn-primary" :disabled="!count" @click="emit('apply', changes)">
            {{ count ? `Mark ${count} night${count === 1 ? '' : 's'}` : 'Nothing to change' }}
          </button>
        </div>
      </div>
    </section>
  </div>
</template>
