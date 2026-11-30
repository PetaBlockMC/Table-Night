<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { Video } from '../../shared/talktext'
/** Nothing comes from YouTube until someone asks for it. */
const props = defineProps<{ video: Video }>()
const on = ref(false)
const frame = ref<HTMLIFrameElement>(),
  play = ref<HTMLButtonElement>()
async function turn(to: boolean) {
  on.value = to
  await nextTick()
  ;(to ? frame : play).value?.focus()
}
const src = computed(
  () =>
    `https://www.youtube-nocookie.com/embed/${props.video.id}?autoplay=1&rel=0${props.video.start ? `&start=${props.video.start}` : ''}`,
)
</script>
<template>
  <div class="video">
    <!-- YouTube won't play without knowing the site. Only its name is sent. -->
    <iframe
      v-if="on"
      ref="frame"
      :src="src"
      title="YouTube video"
      referrerpolicy="strict-origin"
      sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation"
      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
      allowfullscreen
    />
    <button v-else type="button" ref="play" class="video-play" @click="turn(true)">
      <span aria-hidden="true">▶</span> Play video<small>from YouTube</small>
    </button>
  </div>
  <button v-if="on" type="button" class="btn btn-xs btn-ghost" @click="turn(false)">Close video</button>
</template>
