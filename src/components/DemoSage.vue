<script setup lang="ts">
import { nextTick, ref } from 'vue'
import DemoRole from './DemoRole.vue'
import { art } from '../lib/theme'
import type { Demo, DemoSaid } from '../lib/demo'
const props = defineProps<{ demo: Demo }>()
const d = props.demo
const log = ref<HTMLElement>()
async function bottom() {
  await nextTick()
  if (log.value) log.value.scrollTop = log.value.scrollHeight
}
function ask(q: string) {
  d.ask(q)
  void bottom()
}
function end(e: DemoSaid, yes: boolean) {
  if (yes) d.accept(e)
  else e.outcome = 'dismissed'
  void bottom()
}
</script>
<template>
  <div class="rock">
    <section class="room flex h-full flex-col" aria-label="The Sage demo">
      <header class="flex items-center gap-3 bg-primary px-4 py-2 text-primary-content">
        <img :src="art('sage')" alt="" loading="lazy" class="h-14 w-14 rounded-full border-2 border-current" />
        <h3 class="text-3xl">The Sage</h3>
      </header>
      <div
        ref="log"
        class="h-64 flex-1 space-y-3 overflow-y-auto p-4"
        role="log"
        aria-label="Talk with the Sage"
        tabindex="0"
      >
        <p>Tell me when you're free. You'll see every change before it's saved.</p>
        <div v-for="(e, n) in d.said.value" :key="n" :class="e.role === 'user' ? 'ml-8 bg-base-200 p-2' : 'mr-4'">
          <p>
            <span class="sr-only">{{ e.role === 'user' ? 'You: ' : 'Sage: ' }}</span>{{ e.text }}
          </p>
          <div v-if="e.lines" class="mt-2 border-2 border-primary p-3">
            <ul class="list-disc space-y-1 pl-4">
              <li v-for="l in e.lines" :key="l">{{ l }}</li>
            </ul>
            <p v-if="e.outcome" class="mt-2 font-bold">{{ e.outcome === 'applied' ? 'Applied' : 'Not applied' }}</p>
            <div v-else class="mt-3 flex gap-2">
              <button type="button" class="btn btn-primary btn-sm" @click="end(e, true)">Apply</button
              ><button type="button" class="btn btn-sm" @click="end(e, false)">No thanks</button>
            </div>
          </div>
        </div>
      </div>
      <div class="space-y-2 border-t border-base-300 p-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-sm">Try one. These answers are scripted; nothing is sent.</p>
          <DemoRole :demo="d" />
        </div>
        <button
          v-for="i in d.ideas.value"
          :key="i"
          type="button"
          class="block w-full cursor-pointer border border-base-300 p-2 text-left hover:border-primary"
          @click="ask(i)"
        >
          {{ i }}
        </button>
      </div>
    </section>
  </div>
</template>
