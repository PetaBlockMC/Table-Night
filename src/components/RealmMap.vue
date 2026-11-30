<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { MAP_H, MAP_W, PLACES, onRoad, walked } from '../lib/realm'
import { MONTHS, monthDates, pretty } from '../../shared/dates'
import type { Game, Marks } from '../../shared/types'
import mist from '../art/mist.webp'
import { art } from '../lib/theme'
const props = defineProps<{ year: number; today: string; marks: Marks; games: Game[]; selected?: string }>()
const emit = defineEmits<{ month: [m: number]; pick: [date: string] }>()
const pct = (v: number, of: number) => `${((v / of) * 100).toFixed(2)}%`
const at = ([x, y]: readonly [number, number]) => ({ left: pct(x, MAP_W), top: pct(y, MAP_H) })
const here = computed(() => (props.today.startsWith(String(props.year)) ? props.today : ''))
// Mist covers each month until its remaining nights are answered.
const months = computed(() =>
  MONTHS.map((name, m) => {
    const left = monthDates(props.year, m).filter((d) => d >= props.today)
    const done = left.filter((d) => props.marks[d]).length
    return { name, m, left: left.length, done, fog: left.length ? 1 - done / left.length : 0 }
  }),
)
const clear = computed(() => months.value.every((x) => !x.fog))
const tell = (g: Game) =>
  `${pretty(g.date)}${g.time ? ` at ${new Date(`2000-01-01T${g.time}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}${g.place ? `, ${g.place}` : ''}`
const view = ref<HTMLElement>()
onMounted(() => {
  // on phones the map scrolls sideways: start at the party, or the first game
  const v = view.value,
    d = here.value || props.games[0]?.date
  if (v && d) v.scrollLeft = (onRoad(d)[0] / MAP_W) * v.scrollWidth - v.clientWidth / 2
})
</script>
<template>
  <section class="flex min-w-0 flex-col" :aria-label="`Map of ${year}`">
    <div
      ref="view"
      class="realm-view"
      tabindex="0"
      role="region"
      aria-label="The realm, scrolls sideways on small screens"
    >
      <div class="realm">
        <img
          :src="art('map')"
          alt=""
          :width="MAP_W"
          :height="MAP_H"
          loading="lazy"
          class="block h-auto w-full"
          draggable="false"
        />
        <img :src="art('compass')" alt="" class="realm-compass" />
        <svg :viewBox="`0 0 ${MAP_W} ${MAP_H}`" class="absolute inset-0 h-full w-full" aria-hidden="true">
          <polyline v-if="here" class="trail" pathLength="1" :points="walked(here)" />
        </svg>
        <div
          v-for="x in months"
          :key="'f' + x.m"
          class="fog"
          :style="{ ...at(PLACES[x.m]!), opacity: x.fog * 0.72, '--mist': `url(${mist})`, '--n': x.m }"
          aria-hidden="true"
        />
        <button
          v-for="x in months"
          :key="x.m"
          type="button"
          class="realm-name"
          :class="{ gone: !x.left }"
          :disabled="!x.left"
          :style="at(PLACES[x.m]!)"
          :aria-label="x.left ? `${x.name}: ${x.done} of ${x.left} nights answered. Mark nights` : `${x.name}, past`"
          @click="emit('month', x.m)"
        >
          {{ x.name }}
        </button>
        <div
          v-if="here"
          class="realm-party text-[var(--trail)]"
          :style="at(onRoad(here))"
          role="img"
          :aria-label="`The party is here: ${pretty(here)}`"
        >
          <svg viewBox="0 0 40 56">
            <path d="M8 54V4" stroke="#2b1c12" stroke-width="4" stroke-linecap="round" />
            <path
              class="pennant"
              d="M9 5c10-5 15 5 27 0v20c-12 5-17-5-27 0z"
              fill="currentColor"
              stroke="#2b1c12"
              stroke-width="2"
            />
          </svg>
        </div>
        <button
          v-for="g in games"
          :key="g.id"
          type="button"
          class="realm-game"
          :style="at(onRoad(g.date))"
          :class="{ on: g.date === selected }"
          :aria-pressed="g.date === selected"
          :aria-label="`Game on ${tell(g)}`"
          :title="tell(g)"
          @click="emit('pick', g.date)"
        >
          <img :src="art('seal')" alt="" />
        </button>
      </div>
    </div>
    <p class="border-t border-base-content/30 px-4 py-2.5" role="status">
      {{
        clear
          ? 'Every month is clear. You have answered the whole year.'
          : 'Mist covers the nights you have not answered. Choose a month to clear it.'
      }}{{ games.length ? ' Choose a seal to see that game.' : '' }}
    </p>
  </section>
</template>
