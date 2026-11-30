<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { monthArt } from '../lib/theme'
import { MONTHS, WEEKDAYS, monthDates, pretty, weekday } from '../../shared/dates'
export interface Cell {
  cls?: string
  glyph?: string
  label: string
  chosen?: boolean
}
const props = defineProps<{
  year: number
  today: string
  cell: (d: string) => Cell
  paint?: boolean
  /** Only this month. */ only?: number
}>()
const emit = defineEmits<{ pick: [date: string]; drag: [date: string, begins: boolean] }>()
const months = computed(() =>
  MONTHS.map((name, m) => ({ name, m, dates: monthDates(props.year, m) }))
    .filter((x) => props.only === undefined || x.m === props.only)
    .filter((x) => x.dates.at(-1)! >= props.today || props.year < Number(props.today.slice(0, 4)))
    .map((x) => ({ ...x, cells: x.dates.map((d) => ({ d, ...props.cell(d) })) })),
)
let origin = '',
  dragged = false,
  down = false
const stop = () => {
  down = false
}
onMounted(() => addEventListener('pointerup', stop))
onUnmounted(() => removeEventListener('pointerup', stop))
function start(e: PointerEvent, d: string) {
  dragged = false
  down = !!props.paint && e.pointerType === 'mouse' && e.button === 0
  origin = d
}
function enter(d: string) {
  if (!down || d < props.today) return
  if (!dragged) emit('drag', origin, true)
  dragged = true
  emit('drag', d, false)
}
function click(d: string) {
  if (!dragged) emit('pick', d)
  dragged = false
}
</script>
<template>
  <div class="grid gap-5" :class="only === undefined && 'sm:grid-cols-2 xl:grid-cols-3'">
    <section v-for="x in months" :id="`month-${x.m}`" :key="x.m" class="rock month" :aria-label="`${x.name} ${year}`">
      <div class="room h-full">
        <header class="month-art">
          <img :src="monthArt(x.m)" alt="" width="840" height="360" loading="lazy" draggable="false" />
          <h3 class="text-4xl">{{ x.name }}</h3>
          <slot name="month" :month="x.m" />
        </header>
        <div class="p-3">
          <div class="grid grid-cols-7 text-center text-sm" aria-hidden="true">
            <span v-for="w in WEEKDAYS" :key="w">{{ w.slice(0, 2) }}</span>
          </div>
          <div class="grid grid-cols-7">
            <span v-for="n in weekday(x.dates[0]!)" :key="'b' + n" />
            <button
              v-for="c in x.cells"
              :key="c.d"
              type="button"
              class="cell"
              :data-date="c.d"
              draggable="false"
              :class="[c.cls, { past: c.d < today, today: c.d === today, chosen: c.chosen }]"
              :disabled="c.d < today"
              :aria-label="`${pretty(c.d)}: ${c.label}`"
              :title="c.label"
              @pointerdown="start($event, c.d)"
              @pointerenter="enter(c.d)"
              @click="click(c.d)"
            >
              {{ Number(c.d.slice(8)) }}<i v-if="c.glyph" aria-hidden="true">{{ c.glyph }}</i>
            </button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
