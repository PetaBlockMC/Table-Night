<script setup lang="ts">
import { nextTick, ref } from 'vue'
import TurnstileBox from './TurnstileBox.vue'
import { art } from '../lib/theme'
import { api, message } from '../lib/api'
import { recent, type Said } from '../lib/chat'
import { blocked } from '../lib/proposal'
import { MAX_MESSAGE, type ChatReply, type Proposal } from '../../shared/assistant'
const props = defineProps<{
  token: string
  isDm: boolean
  today: string
  beforeSend: () => Promise<void>
  subscribers: number
  apply: (p: Proposal, notify: boolean) => Promise<string>
}>()
interface Entry extends Said {
  proposal?: Proposal
  notify?: boolean
  notice?: string
}
// Kept only in this page's memory: closing the tab forgets it.
const log = ref<Entry[]>([]),
  open = ref(false),
  draft = ref(''),
  busy = ref(false),
  applying = ref(false),
  error = ref('')
// Each message spends one single-use Turnstile token.
const check = ref(''),
  widget = ref<InstanceType<typeof TurnstileBox>>()
const scroller = ref<HTMLElement>(),
  input = ref<HTMLTextAreaElement>(),
  tab = ref<HTMLButtonElement>()
const IDEAS = props.isDm
  ? [
      'Play every other Saturday, starting around mid January',
      'Write some game info for a haunted lighthouse campaign',
      "I'm free the first and third Friday of each month",
    ]
  : ["I'm free every Friday except in July", 'Last Saturday of each month is a maybe', 'When can everyone play next?']
async function bottom() {
  await nextTick()
  scroller.value?.scrollTo({ top: scroller.value.scrollHeight })
}
async function toggle(to: boolean) {
  open.value = to
  if (!to) check.value = ''
  await nextTick()
  if (to) {
    input.value?.focus()
    void bottom()
  } else tab.value?.focus()
}
async function send(text = draft.value) {
  const t = text.trim()
  if (!t || !check.value || busy.value || applying.value) return
  // An unanswered proposal is replaced by the new request.
  for (const e of log.value) if (e.proposal && !e.outcome) e.outcome = 'dismissed'
  const turnstile = check.value
  log.value.push({ role: 'user', text: t })
  draft.value = ''
  error.value = ''
  busy.value = true
  void bottom()
  try {
    await props.beforeSend()
    const r = await api<ChatReply>('POST', '/chat', props.token, {
      messages: recent(log.value),
      today: props.today,
      turnstile,
    })
    log.value.push({ role: 'assistant', text: r.reply, ...(r.proposal && { proposal: r.proposal, calls: r.calls }) })
  } catch (e) {
    error.value = message(e)
    log.value.pop()
    draft.value = t
  } finally {
    busy.value = false
    widget.value?.reset()
    await bottom()
    input.value?.focus()
  }
}
async function accept(e: Entry) {
  applying.value = true
  error.value = ''
  try {
    e.notice = await props.apply(e.proposal!, !!e.notify)
    e.outcome = 'applied'
  } catch (x) {
    error.value = message(x)
  } finally {
    applying.value = false
    void bottom()
  }
}
</script>
<template>
  <div
    class="fixed inset-x-0 z-40 flex justify-end sm:right-6 sm:left-auto"
    :class="open ? 'bottom-0' : 'bottom-(--dock,0px)'"
    @keydown.esc="open && toggle(false)"
  >
    <button
      v-if="!open"
      ref="tab"
      type="button"
      class="sage-tab btn btn-primary mr-4 mb-4 h-auto rounded-full py-1.5 pl-3 pr-5 text-lg shadow-xl sm:mr-0"
      aria-expanded="false"
      @click="toggle(true)"
    >
      <img :src="art('sage')" alt="" class="-ml-2 h-10 w-10 rounded-full" />
      <span><span class="word">Ask the </span>Sage</span>
    </button>
    <section
      v-else
      role="dialog"
      aria-label="Chat with the Sage"
      class="room flex h-[min(34rem,85dvh)] w-full flex-col border-b-0 sm:w-[25rem]"
    >
      <header class="flex items-center justify-between bg-primary px-4 py-2 text-primary-content">
        <div class="flex items-center gap-3">
          <img :src="art('sage')" alt="" class="h-14 w-14 rounded-full border-2 border-current" />
          <h2 class="text-3xl">The Sage</h2>
        </div>
        <button
          type="button"
          class="btn btn-sm border-current bg-transparent text-primary-content"
          @click="toggle(false)"
        >
          Close
        </button>
      </header>
      <div ref="scroller" class="flex-1 space-y-3 overflow-y-auto overscroll-contain p-4" role="log" aria-live="polite">
        <div v-if="!log.length" class="space-y-3">
          <p>
            Tell me when you're free{{ isDm ? ', or how the campaign should run' : '' }}. You'll see every change before
            it's saved.
          </p>
          <button
            v-for="i in IDEAS"
            :key="i"
            type="button"
            :disabled="!check"
            class="block w-full cursor-pointer border border-base-300 p-2 text-left hover:border-primary"
            @click="send(i)"
          >
            {{ i }}
          </button>
        </div>
        <div v-for="(e, n) in log" :key="n" :class="e.role === 'user' ? 'ml-8 bg-base-200 p-2' : 'mr-4'">
          <p class="break-words whitespace-pre-wrap">
            <span class="sr-only">{{ e.role === 'user' ? 'You: ' : 'Sage: ' }}</span>{{ e.text }}
          </p>
          <div v-if="e.proposal" class="mt-2 border-2 border-primary p-3">
            <ul class="list-disc space-y-1 pl-4">
              <li v-for="(l, i) in e.proposal.lines" :key="i" class="break-words">
                {{ l.text }}<b v-if="l.done && !e.outcome">, saved</b>
              </li>
            </ul>
            <template v-if="!e.outcome">
              <div v-if="e.proposal.post" class="mt-3 space-y-2">
                <label class="block"
                  ><span class="font-bold">Update title</span
                  ><input v-model="e.proposal.post.title" maxlength="100" class="input mt-1 w-full" /></label
                ><label class="block"
                  ><span class="font-bold">Update</span
                  ><textarea v-model="e.proposal.post.body" maxlength="5000" rows="6" class="textarea mt-1 w-full" />
                </label>
              </div>
              <div v-if="e.proposal.page" class="mt-3 space-y-2">
                <label class="block"
                  ><span class="font-bold">Wiki page title</span
                  ><input v-model="e.proposal.page.title" maxlength="80" class="input mt-1 w-full" /></label
                ><label class="block"
                  ><span class="font-bold">Section</span
                  ><input v-model="e.proposal.page.section" maxlength="40" class="input mt-1 w-full" /></label
                ><label class="block"
                  ><span class="font-bold">Wiki page</span
                  ><textarea v-model="e.proposal.page.text" maxlength="5000" rows="8" class="textarea mt-1 w-full" />
                </label>
              </div>
              <label v-if="e.proposal.info" class="mt-3 block"
                ><span class="font-bold">Game info will read</span
                ><textarea v-model="e.proposal.info.text" maxlength="5000" rows="8" class="textarea mt-1 w-full" />
              </label>
              <label
                v-if="subscribers && (e.proposal.post || e.proposal.games.length)"
                class="mt-3 flex items-center gap-2"
                ><input v-model="e.notify" type="checkbox" class="checkbox" /> Email {{ subscribers }} subscriber{{
                  subscribers === 1 ? '' : 's'
                }}</label
              >
            </template>
            <p v-if="e.outcome" class="mt-2 font-bold">
              {{ e.outcome === 'applied' ? 'Applied' : 'Not applied' }}{{ e.notice ? `. ${e.notice}` : '' }}
            </p>
            <p v-if="!e.outcome && blocked(e.proposal)" class="mt-2 font-bold text-error">{{ blocked(e.proposal) }}</p>
            <div v-if="!e.outcome" class="mt-3 flex gap-2">
              <button
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="applying || !!blocked(e.proposal)"
                @click="accept(e)"
              >
                Apply</button
              ><button type="button" class="btn btn-sm" :disabled="applying" @click="e.outcome = 'dismissed'">
                No thanks
              </button>
            </div>
          </div>
        </div>
        <p v-if="busy">The Sage is thinking…</p>
        <p v-if="error" role="alert" class="font-bold text-error">{{ error }}</p>
      </div>
      <form class="border-t border-base-300 p-3" @submit.prevent="send()">
        <div class="join w-full">
          <textarea
            ref="input"
            v-model="draft"
            rows="2"
            :maxlength="MAX_MESSAGE"
            aria-label="Message the Sage"
            class="textarea join-item min-h-0 min-w-0 flex-1 resize-none"
            @keydown.enter.exact="
              (e) => {
                if (!e.isComposing) {
                  e.preventDefault()
                  send()
                }
              }
            "
          /><button class="btn btn-primary join-item h-auto" :disabled="!check || busy || applying || !draft.trim()">
            Send
          </button>
        </div>
        <TurnstileBox ref="widget" v-model="check" action="chat" quiet class="mt-1" />
        <p class="mt-1 text-sm">
          <span v-if="!check && !busy" role="status">Checking you're not a mimic… </span>Answered by AI on Cloudflare,
          using your message and this game's names, answers, news and wiki titles.
        </p>
      </form>
    </section>
  </div>
</template>
