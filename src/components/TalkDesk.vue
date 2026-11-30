<script setup lang="ts">
import { computed, ref } from 'vue'
import { MAIN, MAX_ROOM_NAME, MAX_ROOMS, type FromClient } from '../../shared/talk'
import type { Member } from '../../shared/types'
import { ask as confirm } from '../lib/ask'
import type { Talk } from '../lib/talk'
/** The DM's controls: rooms, and who is where. */
const props = defineProps<{ talk: Talk; members: Member[] }>()
const t = props.talk
const players = computed(() => props.members.filter((m) => !m.isDm))
const placeOf = (id: string) => t.state.value.places?.[id] ?? MAIN
const here = (id: string) => !!t.state.value.online?.includes(id)
const voiced = computed(
  () => new Set(t.state.value.rooms.flatMap((r) => (r.voice ?? []).filter((x) => !x.dm).map((x) => x.id))),
)
const name = ref(''),
  open = ref(true)
function add() {
  if (t.send({ t: 'room', name: name.value, open: open.value })) {
    name.value = ''
    open.value = true
  }
}
const editing = ref<{ id: string; name: string; open: boolean }>()
function save() {
  if (t.send({ t: 'room', ...editing.value! })) editing.value = undefined
}
const removing = ref('')
function remove(room: string) {
  if (t.send({ t: 'remove', room })) removing.value = ''
}
/** Rooms chosen but not yet moved to: going through the list with the keyboard must move nobody. */
const chosen = ref<Record<string, string>>({})
const target = (id: string) => {
  const c = chosen.value[id]
  return t.state.value.rooms.some((r) => r.id === c) ? c! : placeOf(id)
}
function move(member: string) {
  if (t.send({ t: 'move', member, room: target(member) })) delete chosen.value[member]
}
/** Puts a switch back as it was. The server decides, and the switch follows it. */
function ask(e: Event, m: (on: boolean) => FromClient) {
  const box = e.target as HTMLInputElement,
    on = box.checked
  box.checked = !on
  t.send(m(on))
}
const gather = () => t.send({ t: 'gather', room: t.view.value, members: players.value.map((m) => m.id) })
/** One room's messages, or everyone's. */
const clear = async (r?: { id: string; name: string }) => {
  const what = r ? `Delete every message in ${r.name}?` : 'Delete every message in every room? Rooms stay.'
  if (await confirm(what, 'Delete messages')) t.send({ t: 'clear', ...(r && { room: r.id }) })
}
const closing = ref(false)
function close() {
  if (t.send({ t: 'close' })) closing.value = false
}
</script>
<template>
  <div class="space-y-5">
    <section>
      <h3 class="text-2xl">People</h3>
      <p v-if="!players.length">Add players in Party first.</p>
      <ul class="divide-y divide-base-300">
        <li v-for="m in players" :key="m.id" class="flex items-center gap-2 py-1.5">
          <i class="talk-lamp" :class="here(m.id) && 'lit'" /><span class="min-w-0 flex-1 break-words"
            >{{ m.name }}<span class="sr-only">, {{ here(m.id) ? 'here' : 'away' }}</span
            ><span v-if="voiced.has(m.id)" class="text-sm"> in voice</span></span
          ><select
            class="select w-auto max-w-[55%]"
            :aria-label="`Room for ${m.name}`"
            :value="target(m.id)"
            :disabled="!t.online.value"
            @change="chosen[m.id] = ($event.target as HTMLSelectElement).value"
          >
            <option v-for="r in t.state.value.rooms" :key="r.id" :value="r.id">{{ r.name }}</option>
          </select>
          <button
            v-if="target(m.id) !== placeOf(m.id)"
            type="button"
            class="btn btn-primary btn-sm"
            :aria-label="`Move ${m.name}`"
            :disabled="!t.online.value"
            @click="move(m.id)"
          >
            Move
          </button>
        </li>
      </ul>
      <button
        v-if="players.length && t.room.value && t.state.value.rooms.length > 1"
        type="button"
        class="btn btn-sm long mt-2"
        @click="gather"
      >
        Bring everyone to {{ t.room.value.name }}
      </button>
      <label class="mt-3 flex items-center gap-3"
        ><input
          type="checkbox"
          class="toggle"
          :checked="!t.state.value.locked"
          @change="ask($event, (on) => ({ t: 'lock', on: !on }))"
        />
        Players can change rooms themselves</label
      >
    </section>
    <section>
      <h3 class="text-2xl">Rooms</h3>
      <ul class="divide-y divide-base-300">
        <li v-for="r in t.state.value.rooms" :key="r.id" class="py-2">
          <form v-if="editing?.id === r.id" class="space-y-2" @submit.prevent="save">
            <input
              v-model="editing.name"
              required
              :maxlength="MAX_ROOM_NAME"
              class="input w-full"
              aria-label="Room name"
              @keydown.esc="editing = undefined"
            />
            <label v-if="r.id !== MAIN" class="flex items-center gap-3"
              ><input v-model="editing.open" type="checkbox" class="toggle" /> Open to everyone</label
            >
            <p v-if="r.id !== MAIN && r.open && !editing.open" class="text-sm">Only those inside stay.</p>
            <p v-if="r.id !== MAIN && !r.open && editing.open" class="text-sm">
              What was said in private stays with those who heard it.
            </p>
            <div class="flex gap-2">
              <button class="btn btn-primary btn-sm">Save</button
              ><button type="button" class="btn btn-sm" @click="editing = undefined">Cancel</button>
            </div>
          </form>
          <template v-else>
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span class="min-w-0 flex-1 break-words"
                ><b>{{ r.name }}</b> <span class="text-sm">{{ r.open ? 'Open' : 'Private' }}</span></span
              ><button
                type="button"
                class="btn btn-sm"
                :aria-label="`Edit ${r.name}`"
                @click="editing = { id: r.id, name: r.name, open: r.open }"
              >
                Edit</button
              ><button
                type="button"
                class="btn btn-sm"
                :aria-label="`Clear ${r.name}`"
                :disabled="!t.online.value"
                @click="clear(r)"
              >
                Clear</button
              ><button
                v-if="r.id !== MAIN"
                type="button"
                class="btn btn-sm btn-ghost text-error"
                :aria-label="`Remove ${r.name}`"
                @click="removing = r.id"
              >
                Remove
              </button>
            </div>
            <div v-if="removing === r.id" class="mt-2 border-2 border-error p-2">
              <p class="mb-2">Remove this room and its messages? Anyone inside goes back to the first room.</p>
              <button type="button" class="btn btn-error btn-sm mr-2" @click="remove(r.id)">Remove</button
              ><button type="button" class="btn btn-sm" @click="removing = ''">Keep</button>
            </div>
            <div
              v-if="!r.open && players.length"
              class="mt-1 flex flex-wrap gap-x-4 gap-y-1"
              role="group"
              :aria-label="`Who may enter ${r.name}`"
            >
              <label v-for="m in players" :key="m.id" class="flex items-center gap-2"
                ><input
                  type="checkbox"
                  class="checkbox checkbox-sm"
                  :checked="r.guests?.includes(m.id)"
                  @change="ask($event, (on) => ({ t: 'guest', room: r.id, member: m.id, on }))"
                />{{ m.name }}</label
              >
            </div>
          </template>
        </li>
      </ul>
      <form v-if="t.state.value.rooms.length < MAX_ROOMS" class="mt-2 space-y-2" @submit.prevent="add">
        <div class="join w-full">
          <input
            v-model="name"
            required
            :maxlength="MAX_ROOM_NAME"
            autocomplete="off"
            class="input join-item min-w-0 flex-1"
            placeholder="New room"
            aria-label="New room name"
          /><button class="btn join-item" :disabled="!t.online.value">Add room</button>
        </div>
        <label class="flex items-center gap-3"
          ><input v-model="open" type="checkbox" class="toggle" /> Open to everyone</label
        >
      </form>
    </section>
    <section class="space-y-2 border-t border-base-300 pt-4">
      <button type="button" class="btn btn-sm" :disabled="!t.online.value" @click="clear()">Clear all messages</button>
      <button v-if="!closing" type="button" class="btn btn-sm btn-ghost text-error" @click="closing = true">
        Close the chat
      </button>
      <div v-else class="space-y-2">
        <p>Close it for everyone and delete every message? Rooms are kept for next time.</p>
        <button type="button" class="btn btn-error btn-sm mr-2" @click="close">Close and delete</button
        ><button type="button" class="btn btn-sm" @click="closing = false">Keep it open</button>
      </div>
    </section>
  </div>
</template>
