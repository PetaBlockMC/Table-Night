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
  campaign: string
  /** Of the private key they came with, so it can be checked again. */
  hash: string
  /** Counts connections, so the oldest can be told apart. */
  seq?: number
}
interface RoomRow {
  id: string
  name: string
  open: number
  floor: number
  /** Messages ever said here. Counted in each room alone, so numbers give away nothing about the others. */
  said: number
}
type Row = Record<string, SqlStorageValue>
class Refused extends Error {}
const no = (message: string): never => {
  throw new Refused(message)
}

const IDLE = 24 * 3600e3,
  /** How often an open chat checks that everyone's link still works. */
  CHECK = 3600e3,
  SOCKETS_EACH = 5,
  /** Frames one person may send in ten seconds, of any kind. */
  BUSY = 60,
  /** People a room, or the list of who is where, may hold. Some may have left the party since. */
  CROWD = MAX_MEMBERS * 2,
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
  private frames = new Map<string, number[]>()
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
      CREATE TABLE rooms (id TEXT PRIMARY KEY, name TEXT NOT NULL, open INTEGER NOT NULL, floor INTEGER NOT NULL DEFAULT 0,
        said INTEGER NOT NULL DEFAULT 0);
      INSERT INTO rooms (id, name, open) VALUES ('${MAIN}', 'The table', 1);
      -- since: the last message said before they were let in. moved: let in only by being moved there.
      CREATE TABLE guests (room TEXT NOT NULL, member TEXT NOT NULL, since INTEGER NOT NULL, moved INTEGER NOT NULL, PRIMARY KEY (room, member));
      CREATE TABLE places (member TEXT PRIMARY KEY, room TEXT NOT NULL);
      CREATE TABLE messages (id INTEGER NOT NULL, room TEXT NOT NULL, member TEXT NOT NULL, name TEXT NOT NULL,
        dm INTEGER NOT NULL, shout INTEGER NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, key TEXT NOT NULL, PRIMARY KEY (room, id), UNIQUE (member, key, room));`)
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
  /** The last message this player may not read there, or null if they may not be there. */
  private before(member: string, r: RoomRow): number | null {
    const g = this.rows<{ since: number }>('SELECT since FROM guests WHERE room = ? AND member = ?', r.id, member)[0]
    return r.open ? Math.min(r.floor, g?.since ?? r.floor) : (g?.since ?? null)
  }
  /** Puts them in a room, and shows it to them. */
  private put(member: string, r: RoomRow, by: 'dm' | 'me') {
    const from = this.place(member)
    if (from === r.id) return
    // Being moved out undoes being moved in. Someone chosen by name may still walk back.
    if (by === 'dm')
      this.rows(
        'DELETE FROM guests WHERE room = ? AND member = ? AND moved = 1 AND room IN (SELECT id FROM rooms WHERE open = 0)',
        from,
        member,
      )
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
  private busy(all: Map<string, number[]>, w: Who, most: number) {
    const now = Date.now(),
      key = w.id + w.dm,
      recent = (all.get(key) ?? []).filter((t) => t > now - 10_000)
    all.set(key, recent)
    if (recent.length >= most) return true
    recent.push(now)
    return false
  }
  private say(w: Who, rooms: RoomRow[], text: string, key: unknown, shout: boolean) {
    if (!isId(key)) return no('That message could not be read.')
    const now = Date.now()
    if (this.busy(this.said, w, 15)) no('Slow down a little.')
    for (const r of rooms) {
      const m = this.rows<Row>(
        `INSERT INTO messages (id, room, member, name, dm, shout, text, at, key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING *`,
        r.said + 1,
        r.id,
        w.id,
        w.name,
        Number(w.dm),
        Number(shout),
        text,
        now,
        key,
      )[0]!
      this.rows('UPDATE rooms SET said = said + 1 WHERE id = ?', r.id)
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
      mine = people.filter(([, w]) => w.id === who.id && w.dm === who.dm).sort(([, a], [, b]) => a.seq! - b.seq!)
    for (const [ws] of mine.slice(0, Math.max(0, mine.length - SOCKETS_EACH + 1)))
      this.drop(ws, 'Opened in too many places.')
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket]
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ ...who, seq: Math.max(0, ...people.map(([, w]) => w.seq!)) + 1 })
    // Their link may have ended while they were on their way here. From now on, ending it also ends this.
    const good = await this.links([who.hash]).catch(() => null)
    if (!good?.results.length || !server.deserializeAttachment()) {
      this.drop(server, 'This private link no longer works.')
      return new Response(null, { status: good ? 401 : 503 })
    }
    this.logs(server, who)
    // Others only need telling when there is a chat to be seen in.
    this.tell(this.talk.open ? undefined : server)
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': PROTOCOL } })
  }
  /** Which of these keys still open a door. */
  private links(hashes: string[]) {
    const list = JSON.stringify([...new Set(hashes)])
    return this.env.DB.prepare(
      `SELECT token_hash AS hash FROM members WHERE token_hash IN (SELECT value FROM json_each(?1))
      UNION ALL SELECT token_hash FROM email_links WHERE expires > datetime('now') AND token_hash IN (SELECT value FROM json_each(?1))`,
    )
      .bind(list)
      .all<{ hash: string }>()
  }
  /** Ends a connection at once: until the other end agrees to close, it could still send. */
  private drop(ws: WebSocket, why: string, code = GONE) {
    ws.serializeAttachment(null)
    ws.close(code, why)
  }
  /** Lets go of anyone whose link has ended, should the Worker have failed to say so. */
  private async check() {
    const people = this.people()
    if (!people.length) return
    const campaign = people[0]![1].campaign
    if (!(await this.env.DB.prepare('SELECT 1 FROM campaigns WHERE id = ?').bind(campaign).first())) return this.erase()
    const { results } = await this.links(people.map(([, w]) => w.hash)),
      good = new Set(results.map((r) => r.hash)),
      ended = people.filter(([, w]) => !good.has(w.hash))
    for (const [ws] of ended) this.drop(ws, 'This private link no longer works.')
    if (ended.length && this.talk.open) this.tell()
  }
  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    const w = ws.deserializeAttachment() as Who | null
    if (!w || ws.readyState !== WebSocket.OPEN) return
    if (this.busy(this.frames, w, BUSY)) {
      this.drop(ws, 'Too much at once.', 1008)
      if (this.talk.open) this.tell()
      return
    }
    let m: Partial<FromClient> & Record<string, unknown>
    try {
      if (typeof data !== 'string' || data.length > FRAME) throw 0
      m = JSON.parse(data) as typeof m
      if (!m || typeof m !== 'object') throw 0
    } catch {
      this.drop(ws, 'That could not be read.', 1008)
      if (this.talk.open) this.tell()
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
    // The same key again is the same message, sent again after a lost connection.
    if (
      (m.t === 'say' || m.t === 'all') &&
      isId(m.key) &&
      this.rows('SELECT 1 FROM messages WHERE member = ? AND key = ?', w.id, m.key).length
    )
      return this.send(ws, { t: 'ok', key: m.key })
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
        // Whoever is inside stays inside when the door closes, and nobody else may come in.
        if (r.open && !open) {
          const inside = this.inside(r.id).map((id) => [id, this.before(id, r)] as const)
          this.rows(
            'DELETE FROM guests WHERE room = ?1 AND member NOT IN (SELECT member FROM places WHERE room = ?1)',
            r.id,
          )
          for (const [id, since] of inside)
            this.rows('INSERT INTO guests VALUES (?1, ?2, ?3, 1) ON CONFLICT DO UPDATE SET since = ?3', r.id, id, since)
        }
        this.rows(
          'UPDATE rooms SET name = ?, open = ?, floor = ? WHERE id = ?',
          name,
          Number(open),
          !r.open && open ? r.said : r.floor,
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
        if (m.on === true) this.admit(m.member, r, false)
        else this.rows('DELETE FROM guests WHERE room = ? AND member = ?', r.id, m.member)
        this.settle()
        return this.tell()
      }
      case 'move': {
        const r = this.room(m.room)
        if (!isId(m.member)) return no('That player is gone.')
        this.admit(m.member, r, true)
        this.put(m.member, r, 'dm')
        return this.tell()
      }
      case 'gather': {
        const r = this.room(m.room)
        if (!Array.isArray(m.members) || m.members.length > MAX_MEMBERS || !m.members.every(isId))
          return no('That could not be read.')
        // Everyone is let in before anyone is told, so a full room moves nobody.
        for (const id of m.members as string[]) this.admit(id, r, true)
        for (const id of m.members as string[]) this.put(id, r, 'dm')
        return this.tell()
      }
      default:
        no('That could not be read.')
    }
  }
  private admit(member: string, r: RoomRow, moving: boolean) {
    const full = (where: string, ...v: unknown[]) =>
      this.rows<{ n: number }>(`SELECT count(*) AS n FROM ${where}`, ...v)[0]!.n >= CROWD && no('That room is full.')
    if (!r.open) {
      if (this.before(member, r) === null) {
        full('guests WHERE room = ?', r.id)
        this.rows('INSERT INTO guests VALUES (?, ?, ?, ?)', r.id, member, r.said, Number(moving))
      } else if (!moving) this.rows('UPDATE guests SET moved = 0 WHERE room = ? AND member = ?', r.id, member)
    }
    if (moving && !this.rows('SELECT 1 FROM places WHERE member = ?', member).length) {
      full('places')
      this.rows('INSERT INTO places VALUES (?, ?)', member, MAIN)
    }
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
    void this.ctx.storage.setAlarm(Date.now() + CHECK)
    this.ctx.waitUntil(this.check())
    this.tell()
  }
  /** Rooms and who may enter them are kept for next time. */
  private finish() {
    this.rows('UPDATE talk SET open = 0, locked = 0')
    this.rows('DELETE FROM messages')
    this.rows('DELETE FROM places')
    // Message numbers never start over, so nobody is let in to more than they were. Moves end with the chat.
    this.rows('DELETE FROM guests WHERE moved = 1')
    void this.ctx.storage.deleteAlarm()
    this.tell()
  }
  /** Closes a chat someone forgot to. */
  override async alarm() {
    const { open, active } = this.talk
    if (!open) return
    if (Date.now() - active >= IDLE) return this.finish()
    // Set first, so trouble reaching the database can't stop the next one.
    await this.ctx.storage.setAlarm(Math.min(active + IDLE, Date.now() + CHECK))
    await this.check()
  }

  // ---- Called by the Worker when the party changes ----
  async rename(member: string, name: string) {
    for (const [ws, w] of this.people()) if (w.id === member) ws.serializeAttachment({ ...w, name })
  }
  /** Their link changed, or they left. An open connection must not outlive it. */
  async expel(member: string, forget: boolean) {
    for (const [ws, w] of this.people()) if (w.id === member) this.drop(ws, 'This private link no longer works.')
    if (!this.ready) return
    if (forget) {
      this.rows('DELETE FROM places WHERE member = ?', member)
      this.rows('DELETE FROM guests WHERE member = ?', member)
    }
    if (this.talk.open) this.tell()
  }
  async erase() {
    for (const ws of this.ctx.getWebSockets()) this.drop(ws, 'This campaign was deleted.')
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
    this.ready = false
  }
}

/** Keeps the chat in step with the party. The change itself is already saved, so trouble here is only logged. */
export async function tellTalk(
  env: Env,
  campaign: string,
  fn: (talk: DurableObjectStub<TableTalk>) => Promise<void>,
): Promise<boolean> {
  for (const last of [false, true])
    try {
      await fn(env.TALK.getByName(campaign))
      return true
    } catch (e) {
      if (last) console.error(JSON.stringify({ message: 'table talk out of step', error: String(e) }))
    }
  return false
}
