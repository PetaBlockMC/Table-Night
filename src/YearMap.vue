<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { monthArt } from './lib/realm'
import { MONTHS, WEEKDAYS, monthDates, pretty, weekday } from '../shared/dates'
export interface Cell { cls?: string; glyph?: string; label: string; chosen?: boolean }
const props = defineProps<{ year: number; today: string; cell: (d: string) => Cell; paint?: boolean }>()
const emit = defineEmits<{ pick: [date: string]; drag: [date: string] }>()
const months = computed(() => MONTHS.map((name, m) => ({ name, m, dates: monthDates(props.year, m) }))
  .filter((x) => x.dates.at(-1)! >= props.today || props.year < Number(props.today.slice(0, 4))))
let origin = '', dragged = false, down = false
const stop = () => { down = false }
onMounted(() => addEventListener('pointerup', stop)); onUnmounted(() => removeEventListener('pointerup', stop))
function start(e: PointerEvent, d: string) {
  dragged = false; down = !!props.paint && e.pointerType === 'mouse' && e.button === 0; origin = d
}
function enter(d: string) {
  if (!down || d < props.today) return
  if (!dragged) emit('drag', origin)
  dragged = true; emit('drag', d)
}
function click(d: string) { if (!dragged) emit('pick', d); dragged = false }
</script>
<template>
  <div class="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
    <section v-for="x in months" :id="`month-${x.m}`" :key="x.m" class="rock month" :aria-label="`${x.name} ${year}`"><div class="room h-full">
      <header class="month-art"><img :src="monthArt(x.m)" alt="" width="840" height="360" loading="lazy" draggable="false"><h3 class="text-4xl">{{ x.name }}</h3><slot name="month" :month="x.m" /></header>
      <div class="p-3">
      <div class="grid grid-cols-7 text-center text-sm" aria-hidden="true"><span v-for="w in WEEKDAYS" :key="w">{{ w.slice(0, 2) }}</span></div>
      <div class="grid grid-cols-7">
        <span v-for="n in weekday(x.dates[0]!)" :key="'b' + n" />
        <button v-for="d in x.dates" :key="d" type="button" class="cell" :data-date="d" draggable="false"
          :class="[cell(d).cls, { past: d < today, today: d === today, chosen: cell(d).chosen }]" :disabled="d < today"
          :aria-label="`${pretty(d)}: ${cell(d).label}`" :title="cell(d).label" @pointerdown="start($event, d)" @pointerenter="enter(d)" @click="click(d)">
          {{ Number(d.slice(8)) }}<i v-if="cell(d).glyph" aria-hidden="true">{{ cell(d).glyph }}</i></button>
      </div></div>
    </div></section>
  </div>
</template>
