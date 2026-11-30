<script setup lang="ts">
import { computed, ref } from 'vue'
import DemoRole from './DemoRole.vue'
import RichDoc from './RichDoc.vue'
import { art } from '../lib/theme'
import type { Demo } from '../lib/demo'
const props = defineProps<{ demo: Demo }>()
const d = props.demo
const page = computed(() => d.page.value)
const query = ref('')
const found = computed(() => d.find(query.value))
const sections = computed(() =>
  [...new Set(found.value.map((p) => p.section))].map((name) => ({
    name,
    pages: found.value.filter((p) => p.section === name),
  })),
)
</script>
<template>
  <div class="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[18rem_minmax(0,1fr)] lg:items-start">
    <div class="rock">
      <nav class="room p-4" aria-label="Demo wiki pages">
        <DemoRole :demo="d" />
        <input
          v-model="query"
          type="search"
          class="input mt-3 w-full"
          maxlength="80"
          placeholder="Search the wiki"
          aria-label="Search the demo wiki"
        />
        <p v-if="page && !found.length" class="mt-3" role="status">No pages match.</p>
        <div v-for="s in sections" :key="s.name" class="mt-4">
          <h3 class="text-2xl">{{ s.name }}</h3>
          <ul>
            <li v-for="p in s.pages" :key="p.id">
              <button
                type="button"
                class="wiki-entry"
                :aria-current="p.id === page?.id ? 'page' : undefined"
                @click="d.chosen.value = p.id"
              >
                {{ p.title }} <span v-if="p.hidden" class="hidden-label">Hidden</span>
              </button>
            </li>
          </ul>
        </div>
      </nav>
    </div>
    <div class="rock min-w-0">
      <section class="room p-5 sm:p-8">
        <article v-if="page" class="book illuminated" aria-live="polite">
          <figure v-if="page.cover" class="cover">
            <img :src="art(page.cover, 'road')" alt="" width="840" height="360" loading="lazy" />
          </figure>
          <div v-if="d.dm.value" class="page-tools">
            <p v-if="page.hidden" class="w-full">
              <span class="hidden-label">Hidden</span> Only the DM can see this page.
            </p>
            <button
              type="button"
              class="btn btn-sm"
              :class="page.hidden && 'btn-primary'"
              @click="d.show(page.id, page.hidden)"
            >
              {{ page.hidden ? 'Show to players' : 'Hide from players' }}
            </button>
          </div>
          <h3 class="mb-4 text-4xl break-words sm:text-5xl">{{ page.title }}</h3>
          <RichDoc :doc="page.doc" @page="d.chosen.value = $event" />
        </article>
        <p v-else>The DM hasn't shared any pages yet.</p>
      </section>
    </div>
  </div>
</template>
