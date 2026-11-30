import { DurableObject } from 'cloudflare:workers'
import {
  GONE,
  KEPT,
  MAIN,
  MAX_ROOM_NAME,
  MAX_ROOMS,
  MAX_TALK,
  PROTOCOL,
  type FromClient,
  type FromServer,
  type TalkMessage,
  type TalkState,
} from '../shared/talk'
import { MAX_MEMBERS } from '../shared/types'

interface Who {
  id: string
  name: string
  dm: boolean
  /** Counts connections, so the oldest can be told apart. */
  seq?: number
}
interface RoomRow {
  id: string
  name: string
  open: number
  floor: number
}
type Row = Record<string, SqlStorageValue>
class Refused extends Error {}
const no = (message: string): never => {
  throw new Refused(message)
}

const IDLE = 24 * 3600e3,
  SOCKETS_EACH = 5,
  FRAME = 8192
const isId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,40}$/.test(v)
const line = (v: unknown, max: number) => {
  const s = typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : ''
  return s && s.length <= max ? s : no(`Write 1 to ${max.toLocaleString('en')} characters.`)
}

/**
 * One campaign's chat. People are already checked by the Worker before they get here.
 * Nothing is stored until a DM first opens the chat, and messages go when it closes.
 */
export class TableTalk extends DurableObject<Env> {
  private ready: boolean
  private said = new Map<string, number[]>()
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.ready = !!this.rows("SELECT 1 FROM sqlite_master WHERE name = 'messages'").length
    // Answered without waking this up.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }
  private rows<T extends Row>(q: string, ...v: unknown[]): T[] {
    return this.ctx.storage.sql.exec<T>(q, ...(v as SqlStorageValue[])).toArray()
  }
  private prepare() {
    if (this.ready) return
    this.ctx.storage.sql.exec(`
      CREATE TABLE talk (open INTEGER NOT NULL, locked INTEGER NOT NULL, active INTEGER NOT NULL);
      INSERT INTO talk VALUES (0, 0, 0);
      -- floor: messages up to this one were said in private, and stay with those who were there.
      CREATE TABLE rooms (id TEXT PRIMARY KEY, name TEXT NOT NULL, open INTEGER NOT NULL, floor INTEGER NOT NULL DEFAULT 0);
      INSERT INTO rooms (id, name, open) VALUES ('${MAIN}', 'The table', 1);
      -- since: the last message said before they were let in.
      CREATE TABLE guests (room TEXT NOT NULL, member TEXT NOT NULL, since INTEGER NOT NULL, PRIMARY KEY (room, member));
      CREATE TABLE places (member TEXT PRIMARY KEY, room TEXT NOT NULL);
      CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, member TEXT NOT NULL, name TEXT NOT NULL,
        dm INTEGER NOT NULL, shout INTEGER NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, key TEXT NOT NULL, UNIQUE (member, key, room));
      CREATE INDEX by_room ON messages (room, id);`)
    this.ready = true
  }

  // ---- Where everyone is ----
  private get talk() {
    return this.ready
      ? this.rows<{ open: number; locked: number; active: number }>('SELECT * FROM talk')[0]!
      : { open: 0, locked: 0, active: 0 }
  }
  private rooms() {
    return this.rows<RoomRow & Row>('SELECT * FROM rooms ORDER BY rowid')
  }
  private room(id: unknown): RoomRow {
    return this.rows<RoomRow & Row>('SELECT * FROM rooms WHERE id = ?', id)[0] ?? no('That room is gone.')
  }
  private place(member: string): string {
    return this.rows<{ room: string }>('SELECT room FROM places WHERE member = ?', member)[0]?.room ?? MAIN
  }
  private last() {
    return this.rows<{ n: number }>('SELECT coalesce(max(id), 0) AS n FROM messages')[0]!.n
  }
  /** The last message this player may not read there, or null if they may not be there. */
  private before(member: string, r: RoomRow): number | null {
    const g = this.rows<{ since: number }>('SELECT since FROM guests WHERE room = ? AND member = ?', r.id, member)[0]
    return r.open ? Math.min(r.floor, g?.since ?? r.floor) : (g?.since ?? null)
  }
  private let(member: string, r: RoomRow) {
    if (this.before(member, r) === null) this.rows('INSERT INTO guests VALUES (?, ?, ?)', r.id, member, this.last())
  }
  /** Puts them in a room, and shows it to them. */
  private put(member: string, r: RoomRow, by: 'dm' | 'me') {
    if (this.place(member) === r.id) return
    this.rows('INSERT INTO places VALUES (?1, ?2) ON CONFLICT (member) DO UPDATE SET room = ?2', member, r.id)
    for (const [ws, w] of this.people())
      if (w.id === member && !w.dm) {
        this.send(ws, { t: 'moved', room: r.id, by })
        this.send(ws, this.log(r, w))
      }
  }
  /** Anyone standing where they no longer may goes back to the main room. */
  private settle() {
    const rooms = new Map(this.rooms().map((r) => [r.id, r]))
    for (const p of this.rows<{ member: string; room: string }>('SELECT * FROM places')) {
      const r = rooms.get(p.room)
      if (!r || this.before(p.member, r) === null) this.put(p.member, rooms.get(MAIN)!, 'dm')
    }
  }

  // ---- What each person is sent ----
  private people(): [WebSocket, Who][] {
    return this.ctx.getWebSockets().flatMap((ws): [WebSocket, Who][] => {
      const w = ws.deserializeAttachment() as Who | null
      return w && ws.readyState === WebSocket.OPEN ? [[ws, w]] : []
    })
  }
  private send(ws: WebSocket, m: FromServer) {
    try {
      ws.send(JSON.stringify(m))
    } catch {
      // Already gone; its close is handled separately.
    }
  }
  private log(r: RoomRow, w: Who): FromServer {
    const after = w.dm ? 0 : this.before(w.id, r)
    const messages =
      after === null
        ? []
        : this.rows<Row>(
            'SELECT * FROM (SELECT * FROM messages WHERE room = ? AND id > ? ORDER BY id DESC LIMIT ?) ORDER BY id',
            r.id,
            after,
            KEPT,
          ).map((m) => this.message(m, w))
    return { t: 'log', room: r.id, messages }
  }
  private message(m: Row, w: Who): TalkMessage {
    return {
      id: m.id as number,
      room: m.room as string,
      from: m.member as string,
      name: m.name as string,
      dm: !!m.dm,
      all: !!m.shout,
      text: m.text as string,
      at: m.at as number,
      ...(m.member === w.id && { key: m.key as string }),
    }
  }
  /** Everything there is to know is read once, then cut down for each person. */
  private tell(only?: WebSocket) {
    const people = this.people(),
      to = only ? people.filter(([ws]) => ws === only) : people,
      { open, locked } = this.talk
    if (!open) {
      const dark: TalkState = { t: 'state', open: false, locked: !!locked, rooms: [], room: null }
      for (const [ws] of to) this.send(ws, dark)
      return
    }
    const rooms = this.rooms(),
      places = Object.fromEntries(
        this.rows<{ member: string; room: string }>('SELECT * FROM places').map((p) => [p.member, p.room]),
      ),
      guests = this.rows<{ room: string; member: string }>('SELECT room, member FROM guests'),
      online = [...new Set(people.filter(([, w]) => !w.dm).map(([, w]) => w.id))]
    for (const [ws, w] of to) {
      const may = (r: RoomRow) => w.dm || !!r.open || guests.some((g) => g.room === r.id && g.member === w.id)
      this.send(ws, {
        t: 'state',
        open: true,
        locked: !!locked,
        room: w.dm ? null : (places[w.id] ?? MAIN),
        rooms: rooms.filter(may).map((r) => ({
          id: r.id,
          name: r.name,
          open: !!r.open,
          here: online.filter((id) => (places[id] ?? MAIN) === r.id),
          ...(w.dm && { guests: guests.filter((g) => g.room === r.id).map((g) => g.member) }),
        })),
        ...(w.dm && { places, online }),
      })
    }
  }
  private logs(ws: WebSocket, w: Who) {
    if (!this.talk.open) return
    for (const r of w.dm ? this.rooms() : [this.room(this.place(w.id))]) this.send(ws, this.log(r, w))
  }
  private say(w: Who, rooms: RoomRow[], text: string, key: unknown, shout: boolean) {
    if (!isId(key)) return no('That message could not be read.')
    const now = Date.now(),
      recent = (this.said.get(w.id) ?? []).filter((t) => t > now - 10_000)
    if (recent.length >= 15) no('Slow down a little.')
    this.said.set(w.id, [...recent, now])
    for (const r of rooms) {
      // The same key again is the same message, sent again after a lost connection.
      const m = this.rows<Row>(
        `INSERT INTO messages (room, member, name, dm, shout, text, at, key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT DO NOTHING RETURNING *`,
        r.id,
        w.id,
        w.name,
        Number(w.dm),
        Number(shout),
        text,
        now,
        key,
      )[0]
      if (!m) continue
      this.rows(
        'DELETE FROM messages WHERE room = ?1 AND id <= (SELECT id FROM messages WHERE room = ?1 ORDER BY id DESC LIMIT 1 OFFSET ?2)',
        r.id,
        KEPT,
      )
      for (const [ws, to] of this.people())
        if (to.dm || this.place(to.id) === r.id) this.send(ws, { t: 'msg', message: this.message(m, to) })
    }
    this.rows('UPDATE talk SET active = ?', now)
  }

  // ---- Connections ----
  override async fetch(request: Request): Promise<Response> {
    const who = JSON.parse(request.headers.get('X-Who')!) as Who
    const people = this.people(),
      mine = people.filter(([, w]) => w.id === who.id).sort(([, a], [, b]) => a.seq! - b.seq!)
    for (const [ws] of mine.slice(0, Math.max(0, mine.length - SOCKETS_EACH + 1)))
      ws.close(GONE, 'Opened in too many places.')
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket]
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ ...who, seq: Math.max(0, ...people.map(([, w]) => w.seq!)) + 1 })
    this.logs(server, who)
    // Others only need telling when there is a chat to be seen in.
    this.tell(this.talk.open ? undefined : server)
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': PROTOCOL } })
  }
  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    const w = ws.deserializeAttachment() as Who
    let m: Partial<FromClient> & Record<string, unknown>
    try {
      if (typeof data !== 'string' || data.length > FRAME) throw 0
      m = JSON.parse(data) as typeof m
      if (!m || typeof m !== 'object') throw 0
    } catch {
      ws.close(1008, 'That could not be read.')
      return
    }
    try {
      this.ctx.storage.transactionSync(() => this.act(ws, w, m))
    } catch (e) {
      if (!(e instanceof Refused)) throw e
      this.send(ws, { t: 'no', error: e.message, ...(isId(m.key) && { key: m.key }) })
    }
  }
  override async webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code)
    } catch {
      // Already closed.
    }
    if (this.talk.open) this.tell()
  }
  override async webSocketError() {
    if (this.talk.open) this.tell()
  }

  private act(ws: WebSocket, w: Who, m: Record<string, unknown>) {
    if (!w.dm && m.t !== 'say' && m.t !== 'go') no('Only the DM can do that.')
    if (m.t === 'open') return this.start()
    if (!this.talk.open) no('The chat is closed.')
    switch (m.t) {
      case 'say': {
        const r = this.room(m.room)
        // Someone moved while typing must not say it to the wrong people.
        if (!w.dm && this.place(w.id) !== r.id) no('You are in another room now. Nothing was sent.')
        return this.say(w, [r], line(m.text, MAX_TALK), m.key, false)
      }
      case 'all':
        return this.say(w, this.rooms(), line(m.text, MAX_TALK), m.key, true)
      case 'go': {
        const r = this.room(m.room)
        if (w.dm) return
        if (this.before(w.id, r) === null) no('That room is gone.')
        if (this.talk.locked) no('Only the DM can move people now.')
        this.put(w.id, r, 'me')
        return this.tell()
      }
      case 'read':
        return this.send(ws, this.log(this.room(m.room), w))
      case 'close':
        return this.finish()
      case 'lock':
        this.rows('UPDATE talk SET locked = ?', Number(m.on === true))
        return this.tell()
      case 'room': {
        const name = line(m.name, MAX_ROOM_NAME).replace(/\s+/g, ' '),
          open = m.open === true || m.id === MAIN
        if (m.id === undefined) {
          if (this.rooms().length >= MAX_ROOMS) no(`There can be ${MAX_ROOMS} rooms at most.`)
          this.rows('INSERT INTO rooms (id, name, open) VALUES (?, ?, ?)', crypto.randomUUID(), name, Number(open))
          return this.tell()
        }
        const r = this.room(m.id)
        // Whoever is inside stays inside when the door closes.
        if (r.open && !open)
          for (const id of this.inside(r.id))
            this.rows(
              'INSERT INTO guests VALUES (?1, ?2, ?3) ON CONFLICT DO UPDATE SET since = ?3',
              r.id,
              id,
              this.before(id, r),
            )
        this.rows(
          'UPDATE rooms SET name = ?, open = ?, floor = ? WHERE id = ?',
          name,
          Number(open),
          !r.open && open ? this.last() : r.floor,
          r.id,
        )
        this.settle()
        return this.tell()
      }
      case 'remove': {
        const r = this.room(m.room)
        if (r.id === MAIN) no('This room always stays.')
        this.rows('DELETE FROM rooms WHERE id = ?', r.id)
        this.rows('DELETE FROM guests WHERE room = ?', r.id)
        this.rows('DELETE FROM messages WHERE room = ?', r.id)
        this.settle()
        return this.tell()
      }
      case 'guest': {
        const r = this.room(m.room)
        if (!isId(m.member)) return no('That player is gone.')
        if (m.on === true) this.admit(m.member, r)
        else this.rows('DELETE FROM guests WHERE room = ? AND member = ?', r.id, m.member)
        this.settle()
        return this.tell()
      }
      case 'move': {
        const r = this.room(m.room)
        if (!isId(m.member)) return no('That player is gone.')
        this.admit(m.member, r)
        this.put(m.member, r, 'dm')
        return this.tell()
      }
      case 'gather': {
        const r = this.room(m.room)
        if (!Array.isArray(m.members) || m.members.length > MAX_MEMBERS || !m.members.every(isId))
          return no('That could not be read.')
        for (const id of m.members as string[]) {
          this.admit(id, r)
          this.put(id, r, 'dm')
        }
        return this.tell()
      }
      default:
        no('That could not be read.')
    }
  }
  private admit(member: string, r: RoomRow) {
    if (r.open) return
    if (
      this.before(member, r) === null &&
      this.rows<{ n: number }>('SELECT count(*) AS n FROM guests WHERE room = ?', r.id)[0]!.n >= MAX_MEMBERS * 2
    )
      no('That room is full.')
    this.let(member, r)
  }
  /** Players who are in a room, or would be if they were here. */
  private inside(room: string): string[] {
    return room === MAIN
      ? []
      : this.rows<{ member: string }>('SELECT member FROM places WHERE room = ?', room).map((p) => p.member)
  }
  private start() {
    this.prepare()
    if (this.talk.open) return
    this.rows('UPDATE talk SET open = 1, active = ?', Date.now())
    void this.ctx.storage.setAlarm(Date.now() + IDLE)
    this.tell()
  }
  /** Rooms and who may enter them are kept for next time. */
  private finish() {
    this.rows('UPDATE talk SET open = 0, locked = 0')
    this.rows('DELETE FROM messages')
    this.rows('DELETE FROM places')
    // Message numbers never start over, so nobody is let in to more than they were.
    void this.ctx.storage.deleteAlarm()
    this.tell()
  }
  /** A chat someone forgot to close. */
  override async alarm() {
    const { open, active } = this.talk
    if (!open) return
    if (Date.now() - active >= IDLE) this.finish()
    else await this.ctx.storage.setAlarm(active + IDLE)
  }

  // ---- Called by the Worker when the party changes ----
  async rename(member: string, name: string) {
    for (const [ws, w] of this.people()) if (w.id === member) ws.serializeAttachment({ ...w, name })
  }
  /** Their link changed, or they left. An open connection must not outlive it. */
  async expel(member: string, forget: boolean) {
    for (const [ws, w] of this.people()) if (w.id === member) ws.close(GONE, 'This private link no longer works.')
    if (!this.ready) return
    if (forget) {
      this.rows('DELETE FROM places WHERE member = ?', member)
      this.rows('DELETE FROM guests WHERE member = ?', member)
    }
    if (this.talk.open) this.tell()
  }
  async erase() {
    for (const ws of this.ctx.getWebSockets()) ws.close(GONE, 'This campaign was deleted.')
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
    this.ready = false
  }
}

/** Keeps the chat in step with the party. The change itself is already saved, so trouble here is only logged. */
export async function tellTalk(env: Env, campaign: string, fn: (talk: DurableObjectStub<TableTalk>) => Promise<void>) {
  for (const last of [false, true])
    try {
      return await fn(env.TALK.getByName(campaign))
    } catch (e) {
      if (last) console.error(JSON.stringify({ message: 'table talk out of step', error: String(e) }))
    }
}
