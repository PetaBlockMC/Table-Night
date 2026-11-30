<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import PaintedScene from './PaintedScene.vue'
import HomePage from './HomePage.vue'
import JoinPage from './JoinPage.vue'
import EmailLinkPage from './EmailLinkPage.vue'
import CampaignPage from './CampaignPage.vue'

const parse = () => location.hash.match(/^#\/(join|me|confirm|leave)\/([\w-]{32})$/)
const route = ref(parse())
const bad = ref(location.hash.length > 2 && !route.value)
const onHash = () => { route.value = parse(); bad.value = location.hash.length > 2 && !route.value }
onMounted(() => addEventListener('hashchange', onHash))
onUnmounted(() => removeEventListener('hashchange', onHash))
</script>
<template>
  <PaintedScene />
  <main v-if="bad" class="mx-auto max-w-xl px-4 py-24">
    <div class="rock"><div class="room p-6"><h1 class="text-4xl">This passage is a dead end</h1>
      <p class="my-4">The link looks incomplete. Copy the whole link and try again.</p><a class="btn btn-primary" href="/">Go to the start</a></div></div>
  </main>
  <JoinPage v-else-if="route?.[1] === 'join'" :key="route[2]" :token="route[2]!" />
  <EmailLinkPage v-else-if="route?.[1] === 'confirm' || route?.[1] === 'leave'" :key="'e' + route[2]" :kind="route[1]" :token="route[2]!" />
  <CampaignPage v-else-if="route" :key="'m' + route[2]" :token="route[2]!" />
  <HomePage v-else />
</template>
