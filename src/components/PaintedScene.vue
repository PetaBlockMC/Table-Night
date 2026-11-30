<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { still, toggleStill } from '../lib/motion'
import { art, theme } from '../lib/theme'

// Scrolling walks down from the valley into the hoard. Only transforms change, and the
// loop stops as soon as everything has settled.
const root = ref<HTMLElement>(),
  deep = ref(false),
  awake = ref(false)
const pos = { p: 0, x: 0, y: 0 },
  goal = { p: 0, x: 0, y: 0 }
let frame = 0
const ease = (t: number) => t * t * (3 - 2 * t)
function measure() {
  const h = innerHeight,
    max = document.documentElement.scrollHeight - h
  // Short pages go only part of the way; long ones reach the hoard and stay there.
  goal.p = still.value ? 0 : Math.min(1, Math.max(0, scrollY) / (max > h * 0.6 ? Math.min(max, h * 1.5) : h * 1.5))
  if (goal.p > 0) deep.value = true // load the cavern only once someone heads down
  awake.value = goal.p >= 0.98 && max - scrollY < 90
  if (still.value) goal.x = goal.y = 0
  if (!frame) frame = requestAnimationFrame(step)
}
function step() {
  frame = 0
  let moving = false
  for (const k of ['p', 'x', 'y'] as const) {
    const d = goal[k] - pos[k]
    if (Math.abs(d) < 0.0005) pos[k] = goal[k]
    else {
      pos[k] += d * (still.value ? 1 : 0.12)
      moving = true
    }
  }
  const el = root.value
  if (!el) return
  const H = el.clientHeight,
    p = ease(pos.p)
  const put = (name: string, fall: number, near: number, from = 0) => {
    const n = el.querySelector<HTMLElement>(`[data-plane=${name}]`)
    if (n)
      n.style.transform = `translate3d(${(-pos.x * near).toFixed(1)}px,${((from - p) * H * fall - pos.y * near * 0.5).toFixed(1)}px,0)`
  }
  put('sky', 0.22, 5)
  put('high', 0.4, 9)
  put('far', 0.72, 15)
  put('low', 0.9, 24)
  put('near', 1.15, 34)
  put('cavern', 1.15, 14, 1)
  if (moving) frame = requestAnimationFrame(step)
}
function pointer(e: PointerEvent) {
  if (still.value || e.pointerType !== 'mouse') return
  goal.x = e.clientX / innerWidth - 0.5
  goal.y = e.clientY / innerHeight - 0.5
  if (!frame) frame = requestAnimationFrame(step)
}
let grow: ResizeObserver
onMounted(() => {
  measure()
  addEventListener('scroll', measure, { passive: true })
  addEventListener('resize', measure)
  addEventListener('pointermove', pointer, { passive: true })
  grow = new ResizeObserver(measure)
  grow.observe(document.body)
})
onUnmounted(() => {
  cancelAnimationFrame(frame)
  grow.disconnect()
  removeEventListener('scroll', measure)
  removeEventListener('resize', measure)
  removeEventListener('pointermove', pointer)
})
watch(still, measure)
// Fixed scatter, so the sparks look the same on every render.
const sparks = Array.from({ length: 16 }, (_, i) => ({
  '--dx': `${((i * 37) % 60) - 24}px`,
  '--t': `${4 + ((i * 13) % 5)}s`,
  '--d': `${-(i * 0.83)}s`,
  left: `${(i * 29) % 100}%`,
}))
// Snow, ash, sand or fireflies, where a theme has them.
const flakes = Array.from({ length: 26 }, (_, i) => ({
  '--t': `${9 + ((i * 17) % 11)}s`,
  '--d': `${-(i * 1.37)}s`,
  '--dx': `${((i * 53) % 24) - 12}vw`,
  '--s': `${2 + ((i * 7) % 4)}px`,
  left: `${(i * 41) % 104}%`,
  top: `${(i * 23) % 90}%`,
}))
</script>
<template>
  <div ref="root" class="scene" aria-hidden="true">
    <div class="plane sky" data-plane="sky"><div class="paint" /></div>
    <div class="plane" data-plane="high">
      <div class="drift high" />
      <div v-if="!still && theme" :key="theme" class="dragon">
        <div class="glide">
          <img :src="art('dragon-wing-far')" alt="" class="wing far-wing" /><img :src="art('dragon-body')" alt="" /><img
            :src="art('dragon-wing-near')"
            alt=""
            class="wing"
          />
        </div>
      </div>
    </div>
    <div class="plane far" data-plane="far">
      <div class="paint"><i class="hearths" /></div>
    </div>
    <div class="plane" data-plane="low">
      <div class="drift low" />
      <div class="drift low two" />
    </div>
    <div class="plane cavern" data-plane="cavern">
      <div v-if="deep" class="paint">
        <i class="crystals" /><i class="eye" :class="awake && 'open'" /><span class="motes"
          ><b v-for="(s, i) in sparks" :key="i" :style="s"
        /></span>
      </div>
    </div>
    <div class="plane near" data-plane="near">
      <div class="paint">
        <i class="fire" /><span class="sparks"><b v-for="(s, i) in sparks" :key="i" :style="s" /></span>
      </div>
      <div class="earth" />
    </div>
    <div v-if="!still" class="weather"><b v-for="(s, i) in flakes" :key="i" :style="s" /></div>
    <div class="weave" />
  </div>
  <button type="button" class="stiller" :aria-pressed="still" @click="toggleStill">
    {{ still ? 'Move the scene' : 'Still the scene' }}
  </button>
</template>
