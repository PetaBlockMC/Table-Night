<script setup lang="ts">
import { computed, ref } from 'vue'
import DemoRole from './DemoRole.vue'
import NightRow from './NightRow.vue'
import RealmMap from './RealmMap.vue'
import YearMap, { type Cell } from './YearMap.vue'
import { MONTHS, pretty } from '../../shared/dates'
import type { Demo } from '../lib/demo'
const props = defineProps<{ demo: Demo }>()
const d = props.demo
const BRUSHES = [
  ['yes', '✓ Yes', 'btn-success'],
  ['maybe', '? Maybe', 'btn-warning'],
  ['no', '✕ No', 'btn-error'],
  ['clear', 'Erase', 'btn-neutral'],
] as const
const cell = (date: string): Cell => {
  const s = d.marks.value[date]
  return {
    cls: s,
    glyph: s && { yes: '✓', maybe: '?', no: '✕' }[s],
    label: s ? { yes: 'Yes', maybe: 'Maybe', no: 'No' }[s] : 'No answer',
  }
}
const picked = ref('')
const game = computed(() => d.state.value.games.find((g) => g.date === picked.value))
const month = ref<HTMLElement>()
function toMonth(m: number) {
  d.month.value = m
  month.value?.scrollIntoView({ block: 'nearest' })
}
</script>
<template>
  <div class="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
    <div ref="month" class="scroll-mt-4">
      <YearMap
        paint
        :year="d.year"
        :today="d.today"
        :only="d.month.value"
        :cell="cell"
        @pick="d.pick"
        @drag="(date) => d.drag(date)"
      />
    </div>
    <div class="rock">
      <section class="room flex h-full flex-col p-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p>
            Mark nights as <b>{{ d.me.value.name }}</b>
          </p>
          <DemoRole :demo="d" />
        </div>
        <div class="join mt-3 flex-wrap" role="group" aria-label="Answer to paint">
          <button
            v-for="[k, l, cls] in BRUSHES"
            :key="k"
            type="button"
            class="btn join-item px-3"
            :class="d.brush.value === k && cls"
            :aria-pressed="d.brush.value === k"
            @click="d.brush.value = k"
          >
            {{ l }}
          </button>
        </div>
        <h3 class="mt-5 text-3xl">Best nights in {{ MONTHS[d.month.value] }}</h3>
        <ol class="mt-1 divide-y divide-base-300" aria-live="polite">
          <li v-for="n in d.nights.value.slice(0, 4)" :key="n.date" class="py-2">
            <NightRow
              :night="n"
              :size="d.members.length"
              :confirmed="d.state.value.games.some((g) => g.date === n.date)"
              ><button
                v-if="d.dm.value && !d.state.value.games.some((g) => g.date === n.date)"
                type="button"
                class="btn btn-sm"
                :aria-label="`Confirm ${pretty(n.date)}`"
                @click="d.confirm(n.date)"
              >
                Confirm
              </button></NightRow
            >
          </li>
        </ol>
        <p v-if="!d.nights.value.length" class="mt-2">
          None yet. A night needs the DM and two players: try Mira's Fridays.
        </p>
      </section>
    </div>
    <div class="rock lg:col-span-2">
      <div class="room">
        <RealmMap
          :year="d.year"
          :today="d.today"
          :marks="d.marks.value"
          :games="d.state.value.games"
          :selected="picked"
          @month="toMonth"
          @pick="picked = picked === $event ? '' : $event"
        />
        <p v-if="game" class="border-t border-base-content/30 px-4 py-2.5 font-bold" role="status">
          {{ pretty(game.date) }}, {{ game.place }}
        </p>
      </div>
    </div>
  </div>
</template>
