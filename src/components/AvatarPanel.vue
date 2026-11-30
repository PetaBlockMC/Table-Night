<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import PartyFace from './PartyFace.vue'
import TurnstileBox from './TurnstileBox.vue'
import { api, message } from '../lib/api'
import { PICTURE_TYPES, refuse, uploadPicture } from '../lib/upload'
import type { Member } from '../../shared/types'
/** Choosing your own avatar. */
const props = defineProps<{ me: Member; token: string }>()
const emit = defineEmits<{ refresh: []; close: [] }>()
const file = ref<File>(),
  preview = ref(''),
  check = ref(''),
  busy = ref(false),
  error = ref(''),
  picker = ref<HTMLInputElement>(),
  widget = ref<InstanceType<typeof TurnstileBox>>()
let closed = false
onUnmounted(() => (closed = true))
function take(f: File | undefined) {
  if (!f || busy.value) return
  error.value = refuse(f)
  if (error.value) return
  const r = new FileReader()
  r.onload = () => {
    file.value = f
    preview.value = r.result as string
  }
  r.readAsDataURL(f)
}
function choose() {
  take(picker.value!.files?.[0])
  picker.value!.value = ''
}
async function run(fn: () => Promise<unknown>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await fn()
    if (closed) return
    file.value = undefined
    preview.value = ''
    emit('refresh')
    emit('close')
  } catch (e) {
    error.value = message(e)
    widget.value?.reset()
  } finally {
    busy.value = false
  }
}
const save = () =>
  run(() => uploadPicture(file.value!, props.token, () => {}, { to: 'PUT /avatar', check: check.value }))
const remove = () => run(() => api('DELETE', '/avatar', props.token))
</script>
<template>
  <section
    class="room mt-4 space-y-3 p-4"
    aria-label="My avatar"
    @dragover.prevent
    @drop.prevent="take($event.dataTransfer?.files[0])"
  >
    <div class="flex flex-wrap items-center gap-3">
      <img v-if="preview" :src="preview" alt="Your new avatar" class="face large" />
      <PartyFace v-else :id="me.id" :name="me.name" :avatar="me.avatar" class="large" />
      <p class="min-w-0 flex-[1_1_14rem]">Your party sees this beside your name and in Table talk.</p>
      <button type="button" class="btn btn-sm" :disabled="busy" @click="picker!.click()">Choose a picture</button
      ><button v-if="me.avatar && !file" type="button" class="btn btn-sm btn-ghost" :disabled="busy" @click="remove">
        Remove
      </button>
      <button type="button" class="btn btn-sm btn-ghost" @click="emit('close')">Close</button>
    </div>
    <input
      ref="picker"
      type="file"
      hidden
      :accept="PICTURE_TYPES.join(',')"
      aria-label="Choose an avatar"
      @change="choose"
    />
    <form v-if="file" class="space-y-3" @submit.prevent="save">
      <TurnstileBox ref="widget" v-model="check" action="picture" />
      <button class="btn btn-primary" :disabled="busy || !check">{{ busy ? 'Saving…' : 'Save avatar' }}</button>
    </form>
    <p v-if="error" role="alert" class="font-bold text-error">{{ error }}</p>
  </section>
</template>
