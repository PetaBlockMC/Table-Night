<script setup lang="ts">
import type { Night } from '../../shared/planner'
import { art } from '../lib/theme'
import { pretty } from '../../shared/dates'
defineProps<{ night: Night; size: number; confirmed?: boolean }>()
</script>
<template>
  <div class="flex items-center gap-3">
    <svg viewBox="0 0 48 48" class="roll h-14 w-14 shrink-0" aria-hidden="true">
      <path
        :class="night.everyone ? 'fill-success' : 'fill-base-100'"
        class="stroke-base-content"
        stroke-width="2"
        stroke-linejoin="round"
        d="M24 2 43 13v22L24 46 5 35V13z"
      />
      <path
        fill="none"
        :class="night.everyone ? 'stroke-success-content' : 'stroke-base-content'"
        stroke-width="1"
        opacity=".55"
        d="M24 9 38 33H10zM24 2v7M5 13l19-4 19 4-5 20 5 2M5 35l5-2L5 13m5 20 14 13 14-13"
      />
      <text
        x="24"
        y="29"
        text-anchor="middle"
        font-size="14"
        font-weight="700"
        :class="night.everyone ? 'fill-success-content' : 'fill-base-content'"
      >
        {{ night.yes.length + night.maybe.length }}
      </text>
    </svg>
    <div class="min-w-0">
      <p class="flex flex-wrap items-center gap-x-2 text-xl font-bold leading-tight">
        {{ pretty(night.date) }}
        <span v-if="confirmed" class="inline-flex items-center gap-1 text-base text-secondary"
          ><img :src="art('seal')" alt="" class="h-6 w-6" /> Confirmed</span
        >
      </p>
      <p class="leading-snug">
        {{ night.everyone ? 'Everyone' : `${night.yes.length + night.maybe.length} of ${size}`
        }}<template v-if="night.maybe.length">, maybe: {{ night.maybe.join(', ') }}</template
        ><template v-if="night.no.length">. Out: {{ night.no.join(', ') }}</template
        ><template v-if="night.blank.length">. No answer: {{ night.blank.join(', ') }}</template>
      </p>
    </div>
    <div class="ml-auto shrink-0"><slot /></div>
  </div>
</template>
