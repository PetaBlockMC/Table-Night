<script setup lang="ts">
import { startTheme } from './lib/theme'
import AskBox from './components/AskBox.vue'
import { asking } from './lib/ask'
import { leave } from './lib/unsaved'
import { onMounted, onUnmounted, ref } from 'vue'
import PaintedScene from './components/PaintedScene.vue'
import HomePage from './pages/HomePage.vue'
import JoinPage from './pages/JoinPage.vue'
import EmailLinkPage from './pages/EmailLinkPage.vue'
import RecoverPage from './pages/RecoverPage.vue'
import CampaignPage from './pages/CampaignPage.vue'

const parse = () =>
  location.hash.match(/^#\/(join|me|confirm|leave|recover)\/([\w-]{32})$/) ?? location.hash.match(/^#\/(recover)()$/)
const route = ref(parse())
/** Only our own #/… links can be broken; a plain #anchor is just a place on the page. */
const broken = () => /^#\/./.test(location.hash) && !route.value
const bad = ref(broken())
const inGame = () => route.value?.[1] === 'me' || route.value?.[1] === 'join'
startTheme(inGame())
let here = location.hash
const onHash = () => {
  if (location.hash === here) return
  const to = location.hash
  // Stay put until they agree to go.
  history.replaceState(null, '', here || '#')
  leave(() => arrive(to))
}
function arrive(to: string) {
  // Whatever was being asked was about the page being left.
  asking.value?.answer(false)
  history.replaceState(null, '', to || '#')
  here = location.hash
  route.value = parse()
  bad.value = broken()
  startTheme(inGame())
}
onMounted(() => addEventListener('hashchange', onHash))
onUnmounted(() => removeEventListener('hashchange', onHash))
</script>
<template>
  <PaintedScene />
  <AskBox />
  <main v-if="bad" class="mx-auto max-w-xl px-4 py-24">
    <div class="rock">
      <div class="room p-6">
        <h1 class="text-4xl">This passage is a dead end</h1>
        <p class="my-4">The link looks incomplete. Copy the whole link and try again.</p>
        <a class="btn btn-primary" href="/">Go to the start</a>
      </div>
    </div>
  </main>
  <JoinPage v-else-if="route?.[1] === 'join'" :key="route[2]" :token="route[2]!" />
  <EmailLinkPage
    v-else-if="route?.[1] === 'confirm' || route?.[1] === 'leave'"
    :key="'e' + route[2]"
    :kind="route[1]"
    :token="route[2]!"
  />
  <RecoverPage v-else-if="route?.[1] === 'recover'" :key="'r' + route[2]" :token="route[2]!" />
  <CampaignPage v-else-if="route" :key="'m' + route[2]" :token="route[2]!" />
  <HomePage v-else />
</template>
