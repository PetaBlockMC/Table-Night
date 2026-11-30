<script setup lang="ts">
import { computed } from 'vue'
import DemoRole from './DemoRole.vue'
import TalkDesk from './TalkDesk.vue'
import TalkRoom from './TalkRoom.vue'
import TalkRooms from './TalkRooms.vue'
import VoiceBar from './VoiceBar.vue'
import type { Demo } from '../lib/demo'
const props = defineProps<{ demo: Demo }>()
const d = props.demo,
  t = d.talk
const company = computed(() =>
  (t.room.value?.here ?? [])
    .filter((id) => id !== d.me.value.id)
    .flatMap((id) => d.members.find((m) => m.id === id)?.name ?? []),
)
</script>
<template>
  <div v-if="!t.state.value.open" class="rock">
    <section class="room p-5">
      <p>The chat is closed and everything said in it is gone.</p>
      <div class="mt-3 flex flex-wrap gap-2">
        <button v-if="d.dm.value" type="button" class="btn btn-primary" @click="t.send({ t: 'open' })">
          Open the chat</button
        ><DemoRole :demo="d" />
      </div>
    </section>
  </div>
  <div v-else class="talk-tab" :class="d.dm.value && 'desk'">
    <div class="rock">
      <section class="room flex h-[min(40rem,85dvh)] min-h-96 flex-col" aria-label="Table talk demo">
        <header class="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-2">
          <p class="min-w-0">
            As <b>{{ d.me.value.name }}</b>.
            {{ company.length ? `Here: ${company.join(', ')}` : 'No one else is in this room.' }}
          </p>
          <DemoRole :demo="d" />
        </header>
        <div class="talk-doors"><TalkRooms :talk="t" :is-dm="d.dm.value" @choose="t.look" /></div>
        <VoiceBar :talk="t" :is-dm="d.dm.value" :members="d.members" :me="d.me.value.id" />
        <TalkRoom :key="String(d.dm.value)" :talk="t" :is-dm="d.dm.value" :members="d.members" />
      </section>
    </div>
    <div v-if="d.dm.value" class="rock self-start">
      <section class="room p-5 lg:max-h-[min(40rem,85dvh)] lg:overflow-y-auto" aria-label="The DM's controls">
        <TalkDesk :talk="t" :members="d.members" />
      </section>
    </div>
  </div>
</template>
