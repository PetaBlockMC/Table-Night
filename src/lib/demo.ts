import { computed, onScopeDispose, reactive, ref } from 'vue'
import { MAIN, type FromClient, type TalkMessage, type TalkRoom, type TalkState } from '../../shared/talk'
import { MONTHS, make, monthDates, pretty, weekday } from '../../shared/dates'
import { matchPattern, plan, type Change } from '../../shared/patterns'
import { bestNights, rateNight } from '../../shared/planner'
import { fromText, keepPageLinks, toText, type Block, type Doc, type Inline } from '../../shared/richtext'
import type { Marks, Member, State, Status } from '../../shared/types'
import type { Talk } from './talk'
import { keyOf, type VoiceCall } from './voice'

export interface DemoPage {
  id: string
  section: string
  title: string
  hidden: boolean
  doc: Doc
  /** One of the old road's paintings. */
  cover?: string
}
export interface DemoSaid {
  role: 'user' | 'assistant'
  text: string
  lines?: string[]
  changes?: Change
  page?: DemoPage
  outcome?: 'applied' | 'dismissed'
}
interface Room {
  id: string
  name: string
  open: boolean
}

const t = (text: string): Inline => ({ type: 'text', text })
const b = (text: string): Inline => ({ type: 'text', text, marks: [{ type: 'bold' }] })
const to = (text: string, id: string): Inline => ({
  type: 'text',
  text,
  marks: [{ type: 'link', attrs: { href: `wiki:${id}` } }],
})
const p = (...content: Inline[]): Block => ({ type: 'paragraph', content })
const head = (text: string): Block => ({ type: 'heading', attrs: { level: 2 }, content: [t(text)] })
const list = (...items: Inline[][]): Block => ({
  type: 'bulletList',
  content: items.map((x) => ({ type: 'listItem', content: [p(...x)] })),
})
const doc = (...content: Block[]): Doc => ({ type: 'doc', content })
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const LIGHT = id(1),
  FERRY = id(2),
  ODO = id(3),
  BELL = id(4)
const PAGES: DemoPage[] = [
  {
    id: LIGHT,
    section: 'Places',
    title: 'The Drowned Light',
    hidden: false,
    cover: 'm3',
    doc: doc(
      p(
        t('Twice a day the tide swallows the lighthouse to its third window, and twice a day the lamp burns on. The '),
        to('ferrymen of Low Harrow', FERRY),
        t(' will not name it. They only row a little faster.'),
      ),
      head('What the party knows'),
      list(
        [b('Two doors. '), t('One above the water, one below it.')],
        [b('No keeper. '), t('Nobody has bought lamp oil here in forty years.')],
        [to('Old Odo', ODO), t(' claims to have been inside. He is missing three fingers.')],
      ),
      { type: 'blockquote', content: [p(t('"It is not the light you follow. It is what the light is following."'))] },
    ),
  },
  {
    id: FERRY,
    section: 'Places',
    title: 'Low Harrow',
    hidden: false,
    cover: 'm6',
    doc: doc(
      p(
        t('Forty houses on stilts, one inn, and a bell that rings under the water. Boats to the '),
        to('Drowned Light', LIGHT),
        t(' leave at dusk, for those who insist.'),
      ),
    ),
  },
  {
    id: ODO,
    section: 'People',
    title: 'Old Odo',
    hidden: false,
    doc: doc(
      p(
        t('Ferryman, gossip, terrible liar. He pays his debts in eels and knows every sandbar from here to '),
        to('Low Harrow', FERRY),
        t('.'),
      ),
    ),
  },
  {
    id: BELL,
    section: 'People',
    title: 'The bell-keeper',
    hidden: true,
    doc: doc(
      p(t('Not a ghost. A mimic, two hundred years old, and very lonely. It has been the bell the whole time.')),
      p(b('Show this page '), t('when the party reaches the belfry.')),
    ),
  },
]
export const DEMO_UPDATE: Doc = doc(
  p(t('You left Low Harrow at dusk with two lanterns, one boat and a goose nobody remembers buying.')),
  list(
    [b('Bring: '), t('level 4 sheets, and something warm.')],
    [b('Open question: '), t('who locked the lower door?')],
  ),
)
const REPLIES: Record<string, string[]> = {
  pip: ['I check the door for traps. **Again.**', 'Can I keep the goose?', 'That is a *terrible* idea. I love it.'],
  bran: ['Shield up. I go first.', '> Nobody splits the party\nWe have split the party.', 'I rolled a 3. Moving on.'],
  sable: ['I already have a `Detect Magic` up.', 'Quietly. Something is listening.', '🕯️'],
}

/** A whole campaign that lives only in this page: nothing is sent, and nothing is kept. */
export function useDemo(today: string, year: number) {
  const dm = ref(true)
  const members: Member[] = [
    { id: 'mira', name: 'Mira', isDm: true },
    { id: 'pip', name: 'Pip', isDm: false },
    { id: 'bran', name: 'Bran', isDm: false },
    { id: 'sable', name: 'Sable', isDm: false },
  ]
  const me = computed(() => members.find((m) => m.id === (dm.value ? 'mira' : 'pip'))!)
  const nameOf = (x: string) => members.find((m) => m.id === x)!.name

  // ---- Nights ----
  const ahead = today.startsWith(String(year))
  const month = ref(ahead ? Math.min(11, Number(today.slice(5, 7))) : 0)
  const first = month.value
  const availability = reactive<Record<string, Marks>>({ mira: {}, pip: {}, bran: {}, sable: {} })
  const usual: Record<string, (day: number, n: number) => Status | undefined> = {
    pip: (w) => (w === 5 ? 'yes' : w === 6 ? 'maybe' : w === 2 ? 'no' : undefined),
    bran: (w, n) => (w === 6 || (w === 5 && n < 22) ? 'yes' : w === 5 ? 'no' : undefined),
    sable: (w) => (w === 5 || w === 6 ? 'yes' : w === 0 ? 'maybe' : undefined),
  }
  for (let m = 0; m < 12; m++)
    for (const d of monthDates(year, m)) {
      const n = Number(d.slice(8))
      for (const [who, f] of Object.entries(usual)) {
        const s = f(weekday(d), n)
        if (s) availability[who]![d] = s
      }
      if (m === first && weekday(d) === 5 && n < 15) availability.mira![d] = 'yes'
      if (m === first && weekday(d) === 6 && n > 14 && n < 22) availability.mira![d] = 'maybe'
    }
  const state = ref<State>({
    campaign: {
      id: 'demo',
      name: 'The Drowned Light',
      year,
      openJoin: false,
      info: '',
      theme: 'road',
      prefs: { cadence: 'biweekly', startDate: make(year, first, 8), startFlex: 7, weekdays: [5, 6], minPlayers: 2 },
    },
    games: [],
    posts: [],
    morePosts: false,
    subscription: null,
    me: members[0]!,
    members,
    availability,
  })
  const marks = computed(() => availability[me.value.id]!)
  const began = Object.keys(availability.mira!).length
  const brush = ref<Status | 'clear'>('yes')
  const wanted = (): Status | null => (brush.value === 'clear' ? null : brush.value)
  function apply(c: Change) {
    for (const [d, s] of Object.entries(c)) {
      if (s) marks.value[d] = s
      else delete marks.value[d]
    }
  }
  const pick = (d: string) => {
    if (d >= today) apply({ [d]: marks.value[d] === wanted() ? null : wanted() })
  }
  const drag = (d: string) => apply(plan([d], wanted, marks.value, today, false))
  const best = computed(() => bestNights({ ...state.value, availability }, today))
  const nights = computed(() => best.value.filter((n) => Number(n.date.slice(5, 7)) - 1 === month.value))
  const rate = (d: string) => rateNight(d, { ...state.value, availability })
  function confirm(date: string) {
    const games = state.value.games
    if (games.some((g) => g.date === date)) return
    games.push({ id: date, date, time: '19:00', place: "Mira's kitchen", note: '' })
    games.sort((x, y) => x.date.localeCompare(y.date))
  }
  confirm((nights.value[1] ?? nights.value[0])?.date ?? make(year, first, 8))

  // ---- Table talk ----
  const rooms = ref<Room[]>([
    { id: MAIN, name: 'The Gilded Griffin', open: true },
    { id: 'crypt', name: 'The crypt', open: false },
    { id: 'market', name: 'Night market', open: true },
  ])
  const open = ref(true),
    locked = ref(false),
    places = reactive<Record<string, string>>({ pip: MAIN, bran: MAIN, sable: 'crypt' }),
    /** Who may enter a private room, and the last thing said before they could. */
    guests = reactive<Record<string, Record<string, number>>>({ crypt: { sable: 0 } }),
    all = reactive<Record<string, TalkMessage[]>>({}),
    seen = reactive<Record<string, number>>({}),
    looking = ref(MAIN),
    draft = ref(''),
    error = ref(''),
    movedTo = ref('')
  let last = 0,
    made = 0
  function put(room: string, from: string, text: string, every = false, at = Date.now()) {
    const m: TalkMessage = { id: ++last, room, from, name: nameOf(from), dm: from === 'mira', all: every, text, at }
    ;(all[room] ??= []).push(m)
  }
  const ago = (min: number) => Date.now() - min * 60_000
  put(MAIN, 'mira', 'The innkeeper slides a **wet key** across the bar.', false, ago(9))
  put(MAIN, 'bran', 'Which of us is she looking at?', false, ago(8))
  put(MAIN, 'pip', 'Me. It is always me. 🗝️', false, ago(7))
  put('crypt', 'mira', 'Only you hear it: *knocking, from inside the third coffin.*', false, ago(5))
  put('crypt', 'sable', 'I knock back.', false, ago(4))
  seen[MAIN] = seen.crypt = seen.market = last
  put('crypt', 'sable', 'Please tell me that was the wind.', false, ago(1))

  const may = (who: string, r: Room) => r.open || guests[r.id]?.[who] !== undefined
  const placed = computed(() => places.pip!)
  const view = computed({ get: () => (dm.value ? looking.value : placed.value), set: (v) => (looking.value = v) })
  const logs = computed(() => {
    const mine = (m: TalkMessage): TalkMessage => (m.from === me.value.id ? { ...m, key: String(m.id) } : m)
    if (dm.value) return Object.fromEntries(Object.entries(all).map(([r, l]) => [r, l.map(mine)]))
    const r = rooms.value.find((x) => x.id === placed.value)!,
      since = r.open ? 0 : (guests[r.id]?.pip ?? 0)
    return { [r.id]: (all[r.id] ?? []).filter((m) => m.id > since).map(mine) }
  })
  function walk(who: string, room: string, by: 'dm' | 'me') {
    const r = rooms.value.find((x) => x.id === room)
    if (!r || places[who] === room) return
    if (!r.open && guests[room]?.[who] === undefined) (guests[room] ??= {})[who] = last
    places[who] = room
    if (who === 'pip') movedTo.value = by === 'dm' ? room : ''
  }
  function send(m: FromClient): boolean {
    error.value = ''
    if (m.t === 'move') walk(m.member, m.room, 'dm')
    else if (m.t === 'gather') for (const x of m.members) walk(x, m.room, 'dm')
    else if (m.t === 'go') {
      const r = rooms.value.find((x) => x.id === m.room)
      if (r && !locked.value && may('pip', r)) walk('pip', m.room, 'me')
    } else if (m.t === 'lock') locked.value = m.on
    else if (m.t === 'guest') {
      const g = (guests[m.room] ??= {})
      if (m.on) g[m.member] ??= last
      else {
        delete g[m.member]
        if (places[m.member] === m.room) walk(m.member, MAIN, 'dm')
      }
    } else if (m.t === 'room') {
      const name = m.name.trim(),
        r = rooms.value.find((x) => x.id === m.id)
      if (!name) return false
      if (!r) rooms.value.push({ id: `room-${++made}`, name, open: m.open })
      else {
        // Only those inside stay, with what they have heard.
        if (r.open && !m.open)
          guests[r.id] = Object.fromEntries(
            Object.keys(places)
              .filter((x) => places[x] === r.id)
              .map((x) => [x, 0]),
          )
        Object.assign(r, { name, open: m.open })
      }
    } else if (m.t === 'remove') {
      for (const x of Object.keys(places)) if (places[x] === m.room) walk(x, MAIN, 'dm')
      rooms.value = rooms.value.filter((r) => r.id !== m.room)
      delete all[m.room]
      delete guests[m.room]
      if (looking.value === m.room) looking.value = MAIN
      if (stand.value === m.room) stand.value = MAIN
    } else if (m.t === 'del') all[m.room] = (all[m.room] ?? []).filter((x) => x.id !== m.id)
    else if (m.t === 'clear') for (const r of m.room ? [m.room] : Object.keys(all)) all[r] = []
    else if (m.t === 'close') {
      leave()
      open.value = false
      for (const r of Object.keys(all)) delete all[r]
    } else if (m.t === 'open') open.value = true
    return true
  }
  const talkState = computed<TalkState>(() => {
    const seenRooms = rooms.value.filter((r) => dm.value || may('pip', r))
    return {
      t: 'state',
      open: open.value,
      locked: locked.value,
      room: dm.value ? null : placed.value,
      calls: true,
      rooms: seenRooms.map((r): TalkRoom => ({
        ...r,
        here: Object.keys(places).filter((x) => places[x] === r.id),
        voice: inVoice(r.id),
        ...(dm.value && { guests: Object.keys(guests[r.id] ?? {}) }),
      })),
      ...(dm.value && { places: { ...places }, online: ['pip', 'bran', 'sable'] }),
    }
  })
  const unread = (room: string) =>
    room === view.value
      ? 0
      : (logs.value[room] ?? []).filter((m) => m.id > (seen[room] ?? 0) && m.from !== me.value.id).length
  const read = () => (seen[view.value] = last)
  function look(room: string) {
    read()
    if (dm.value) looking.value = room
    else send({ t: 'go', room })
    read()
  }
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let turn = 0
  async function say(every = false) {
    const text = draft.value.trim()
    if (!text) return
    draft.value = error.value = movedTo.value = ''
    const room = view.value,
      from = me.value.id
    for (const r of every && dm.value ? rooms.value.map((x) => x.id) : [room]) put(r, from, text, every && dm.value)
    // Someone in the room answers.
    const there = Object.keys(places).filter((x) => places[x] === room && x !== from)
    const who = there[turn++ % there.length]
    if (!who) return
    const timer = setTimeout(() => {
      timers.delete(timer)
      if (!open.value || places[who] !== room) return
      const lines = REPLIES[who]!
      put(room, who, lines[turn % lines.length]!)
      if (room === view.value) read()
    }, 1600)
    timers.add(timer)
  }

  // ---- Voice, for show ----
  const status = ref<'off' | 'joining' | 'on'>('off'),
    muted = ref(true),
    stand = ref(MAIN),
    aloud = ref(false),
    note = ref(''),
    speaking = reactive(new Set<string>()),
    hushed: Record<string, boolean> = { pip: false, bran: false, sable: true }
  const voiceRoom = computed(() => (status.value === 'off' ? '' : dm.value ? stand.value : placed.value))
  function inVoice(room: string) {
    const out = Object.keys(places)
      // Whoever you are is in voice only once you join.
      .filter((x) => places[x] === room && (dm.value || x !== 'pip' || status.value === 'on'))
      .map((x) => ({ id: x, dm: false, muted: !dm.value && x === 'pip' ? muted.value : hushed[x]! }))
    if (dm.value && status.value === 'on' && stand.value === room)
      out.unshift({ id: 'mira', dm: true, muted: muted.value })
    return out
  }
  let chatter: ReturnType<typeof setInterval> | undefined
  function speak() {
    speaking.clear()
    const able = inVoice(voiceRoom.value).filter((x) => !x.muted)
    const who = able[Math.floor(Math.random() * (able.length + 1))]
    if (who) speaking.add(keyOf({ member: who.id, dm: who.dm }))
  }
  function leave() {
    clearInterval(chatter)
    speaking.clear()
    status.value = 'off'
    muted.value = true
    aloud.value = false
    note.value = ''
  }
  const voice: Partial<VoiceCall> = {
    status,
    muted,
    aloud,
    note,
    speaking,
    room: voiceRoom,
    mic: ref(true),
    silent: ref(false),
    callers: ref([]),
    reached: reactive(new Set<string>()),
    volumes: reactive({}),
    tunable: false,
    async join(room?: string) {
      clearInterval(chatter)
      stand.value = room ?? MAIN
      status.value = 'on'
      note.value = 'Just for show: your microphone stays off and there is no sound.'
      chatter = setInterval(speak, 1300)
      speak()
    },
    async toggle() {
      muted.value = !muted.value
    },
    leave,
    stand: (r: string) => {
      stand.value = r
      return true
    },
    shout: (on: boolean) => {
      aloud.value = on
      return true
    },
  }
  onScopeDispose(() => {
    clearInterval(chatter)
    for (const x of timers) clearTimeout(x)
  })
  const talk: Talk = {
    state: talkState,
    online: ref(true),
    ended: ref(false),
    get logs() {
      return logs.value
    },
    view,
    room: computed(() => talkState.value.rooms.find((r) => r.id === view.value)),
    error,
    moved: computed(() => (dm.value ? '' : movedTo.value)),
    draft,
    pending: ref(),
    picture: ref(),
    share: ref(),
    party: ref(0),
    total: computed(() => 0),
    unread,
    send,
    say,
    async attach() {
      error.value = 'Pictures stay home in this demo. In your game they go to the room you are in.'
    },
    detach() {},
    look,
    watch: read,
    voice: voice as VoiceCall,
  }

  // ---- Wiki ----
  const wiki = ref<DemoPage[]>(structuredClone(PAGES))
  const pages = computed(() => {
    if (dm.value) return wiki.value
    const shown = wiki.value.filter((x) => !x.hidden)
    return shown.map((x) => ({ ...x, doc: keepPageLinks(x.doc, (i) => shown.some((y) => y.id === i)) }))
  })
  const chosen = ref(LIGHT)
  const page = computed(() => pages.value.find((x) => x.id === chosen.value) ?? pages.value[0])
  function show(which: string, on: boolean) {
    const x = wiki.value.find((y) => y.id === which)
    if (x) x.hidden = !on
  }
  const find = (q: string) => {
    const s = q.trim().toLowerCase()
    return pages.value.filter((x) => !s || `${x.title} ${toText(x.doc)}`.toLowerCase().includes(s))
  }

  // ---- The Sage ----
  const said = ref<DemoSaid[]>([])
  const FRIDAYS = computed(() => `I'm free every Friday in ${MONTHS[month.value]}`),
    NEXT = 'When can everyone play next?',
    LAST = 'Last Saturday of each month is a maybe',
    WRITE = 'Write a wiki page about the goose'
  const ideas = computed(() => [FRIDAYS.value, NEXT, dm.value ? WRITE : LAST])
  const nightsFor = (text: string, dates: string[], s: Status): DemoSaid => {
    const changes = plan(dates, () => s, marks.value, today, false),
      n = Object.keys(changes).length
    return n
      ? {
          role: 'assistant',
          text: 'Here is what I would mark for you.',
          lines: [`${text}: ${n} night${n === 1 ? '' : 's'} marked ${s}`],
          changes,
        }
      : { role: 'assistant', text: 'Those nights are marked that way already.' }
  }
  function answer(q: string): DemoSaid {
    if (q === FRIDAYS.value)
      return nightsFor(
        `Every Friday in ${MONTHS[month.value]}`,
        matchPattern(year, { mode: 'weekday', ordinals: [], weekdays: [5], months: [month.value] }),
        'yes',
      )
    if (q === LAST)
      return nightsFor(
        'Last Saturday of each month',
        matchPattern(year, { mode: 'weekday', ordinals: [-1], weekdays: [6], months: [] }),
        'maybe',
      )
    if (q === WRITE) {
      const title = 'The goose'
      if (wiki.value.some((x) => x.title === title))
        return { role: 'assistant', text: 'The goose has its page already. It seems pleased.' }
      return {
        role: 'assistant',
        text: 'I would add this, hidden until you choose to show it.',
        lines: ['New hidden wiki page, in People: The goose'],
        page: {
          id: id(5),
          section: 'People',
          title,
          hidden: true,
          doc: fromText(
            'Nobody bought it. Nobody can lose it. It has boarded every boat since Low Harrow, and it has never once looked at the lighthouse.',
          ),
        },
      }
    }
    const n = best.value.filter((x) => x.everyone).sort((x, y) => x.date.localeCompare(y.date))[0]
    return {
      role: 'assistant',
      text: n ? `Everyone can make ${pretty(n.date)}.` : 'No night works for everyone yet.',
    }
  }
  function ask(q: string) {
    for (const e of said.value) if (e.lines && !e.outcome) e.outcome = 'dismissed'
    said.value.push({ role: 'user', text: q }, answer(q))
  }
  function accept(e: DemoSaid) {
    if (e.outcome) return
    e.outcome = 'applied'
    if (e.changes) apply(e.changes)
    if (e.page) {
      wiki.value.push(e.page)
      chosen.value = e.page.id
    }
  }

  /** Looks at it all as the DM, or as a player. */
  function see(as: boolean) {
    if (as === dm.value) return
    leave()
    // What was proposed was for whoever asked.
    said.value = []
    draft.value = error.value = ''
    dm.value = as
    read()
  }
  return {
    today,
    year,
    dm,
    me,
    members,
    see,
    month,
    state,
    marks,
    began,
    brush,
    pick,
    drag,
    nights,
    rate,
    confirm,
    talk,
    pages,
    page,
    chosen,
    show,
    find,
    said,
    ideas,
    ask,
    accept,
  }
}
export type Demo = ReturnType<typeof useDemo>
