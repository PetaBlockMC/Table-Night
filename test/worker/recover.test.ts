import { createExecutionContext, env, SELF } from 'cloudflare:test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hash } from '../../worker/http'
import worker from '../../worker/index'
import { mailer } from '../../worker/mail'
import { add, call, create, cron, DB, emailLink, sent, setup, state, subscribe } from './helpers'

setup()
beforeEach(async () => {
  await DB.prepare('DELETE FROM subscribers').run()
  await DB.prepare('DELETE FROM new_addresses').run()
})
const ask = (email: unknown, turnstile: unknown = 'recover') =>
  call('POST', '/recover', undefined, { email, turnstile })
const mailed = () => sent.at(-1)!.text.match(/#\/recover\/([\w-]{32})/)![1]!
const open = (key: string) => call('POST', '/recover/open', undefined, { key })
/** Everything up to the page that lists the games. */
async function page(email: string) {
  const n = sent.length
  expect((await ask(email)).status).toBe(200)
  await vi.waitFor(() => expect(sent.length).toBe(n + 1))
  return (await open(mailed())).data as { key: string; games: any[] }
}
const renew = (key: string, member: string) => call('POST', '/recover/link', undefined, { key, member })

describe('asking', () => {
  it('answers the same for every address, and only writes to confirmed ones', async () => {
    const gm = await create()
    await call('POST', '/subscribe', gm, { email: 'pending@x.test', turnstile: 'subscribe' })
    sent.length = 0
    const answers = [await ask('nobody@x.test'), await ask('pending@x.test')]
    await subscribe(gm, 'dee@x.test')
    const n = sent.length
    answers.push(await ask('DEE@x.test'))
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1)
    await vi.waitFor(() => expect(sent.length).toBe(n + 1))
    expect(sent.at(-1)!.to).toBe('dee@x.test')
    // Nothing from the game is in it.
    expect(sent.at(-1)!.text).not.toMatch(/Strahd|Dee/)
  })
  it('needs the bot check and a real address', async () => {
    expect((await ask('a@x.test', 'join')).status).toBe(403)
    expect((await ask('nope')).status).toBe(400)
  })
  it('writes to one address a few times a day, and never says it has stopped', async () => {
    const gm = await create()
    await subscribe(gm, 'dee@x.test')
    sent.length = 0
    for (let i = 0; i < 8; i++) expect((await ask('dee@x.test')).status).toBe(200)
    await vi.waitFor(() => expect(sent.length).toBe(5))
    await new Promise((f) => setTimeout(f, 100))
    expect(sent.length).toBe(5)
  })
  it('an email that could not be sent is not counted', async () => {
    const gm = await create()
    await subscribe(gm, 'dee@x.test')
    vi.mocked(mailer.send).mockRejectedValue(new Error('down'))
    for (let i = 0; i < 6; i++) await ask('dee@x.test')
    await vi.waitFor(async () =>
      expect(await DB.prepare("SELECT sum(count) AS n FROM chat_usage WHERE scope LIKE 'recover:%'").first('n')).toBe(
        0,
      ),
    )
  })
})

describe('the page', () => {
  it('lists the games of that address and nothing else', async () => {
    const a = await create(),
      b = await create(),
      pip = await add(b, 'Pip')
    await subscribe(a, 'me@x.test')
    await subscribe(pip, 'me@x.test')
    await subscribe(b, 'other@x.test')
    const p = await page('me@x.test')
    expect(p.games.map((g) => [g.campaign, g.year, g.name, g.isDm]).sort()).toEqual([
      ['Strahd', 2027, 'Dee', true],
      ['Strahd', 2027, 'Pip', false],
    ])
    expect(JSON.stringify(p.games)).not.toMatch(/token|hash|@/)
  })
  it('the emailed link opens once, and only for half an hour', async () => {
    const gm = await create()
    await subscribe(gm, 'me@x.test')
    await ask('me@x.test')
    await vi.waitFor(() => expect(sent.at(-1)!.text).toMatch('recover'))
    const key = mailed()
    expect((await open(key)).status).toBe(200)
    expect((await open(key)).status).toBe(404)
    await ask('me@x.test')
    await vi.waitFor(() => expect(mailed()).not.toBe(key))
    await DB.prepare("UPDATE recoveries SET expires = datetime('now', '-1 minute')").run()
    expect((await open(mailed())).status).toBe(404)
    await cron()
    expect(await DB.prepare('SELECT count(*) AS n FROM recoveries').first('n')).toBe(0)
  })
  it('the emailed key is not the page key, and the other way round', async () => {
    const gm = await create()
    await subscribe(gm, 'me@x.test')
    const id = (await state(gm)).me.id
    await ask('me@x.test')
    await vi.waitFor(() => expect(sent.at(-1)!.text).toMatch('recover'))
    expect((await renew(mailed(), id)).status).toBe(404)
    const p = (await open(mailed())).data
    expect((await open(p.key)).status).toBe(404)
  })
})

describe('a new link', () => {
  it('works, with the same powers, and ends every old one', async () => {
    const gm = await create()
    await subscribe(gm, 'me@x.test')
    const mail = await emailLink(gm),
      p = await page('me@x.test')
    const r = await renew(p.key, p.games[0].member)
    expect(r.status).toBe(200)
    expect((await state(r.data.token)).me).toMatchObject({ name: 'Dee', isDm: true })
    for (const old of [gm, mail]) expect((await call('GET', '/state', old)).status).toBe(401)
    // The address stays, so it can be done again.
    expect((await state(r.data.token)).subscription.active).toBe(true)
  })
  it('ends a chat open on the old one', async () => {
    const gm = await create()
    await subscribe(gm, 'me@x.test')
    const s = await SELF.fetch('http://x/api/talk', {
      headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `table-talk, ${gm}` },
    })
    let closed = 0
    s.webSocket!.accept()
    s.webSocket!.addEventListener('close', (e) => void (closed = e.code))
    const p = await page('me@x.test')
    await renew(p.key, p.games[0].member)
    await vi.waitFor(() => expect(closed).toBe(4001))
  })
  it("is never made for another address's player", async () => {
    const gm = await create(),
      pip = await add(gm, 'Pip')
    await subscribe(gm, 'dee@x.test')
    await subscribe(pip, 'pip@x.test')
    const p = await page('pip@x.test')
    for (const id of [(await state(gm)).me.id, 'x', {}, null])
      expect((await renew(p.key, id as string)).status).toBe(404)
    expect((await call('GET', '/state', gm)).status).toBe(200)
  })
  it('is refused once the address has changed, or the page has expired', async () => {
    const gm = await create()
    await subscribe(gm, 'old@x.test')
    const p = await page('old@x.test')
    await subscribe(gm, 'new@x.test')
    expect((await renew(p.key, p.games[0].member)).status).toBe(404)
    const q = await page('new@x.test')
    await DB.prepare("UPDATE recoveries SET expires = datetime('now', '-1 minute')").run()
    expect((await renew(q.key, q.games[0].member)).status).toBe(404)
  })
  it('the page can also forget the address', async () => {
    const gm = await create()
    await subscribe(gm, 'me@x.test')
    const p = await page('me@x.test')
    expect((await call('POST', '/recover/forget', undefined, { key: p.key, member: p.games[0].member })).status).toBe(
      200,
    )
    expect((await state(gm)).subscription).toBeNull()
  })
})

describe('keeping the address safe', () => {
  it('a link from an email can not change it', async () => {
    const gm = await create()
    await subscribe(gm, 'dee@x.test')
    const mail = await emailLink(gm)
    for (const [m, b] of [
      ['POST', { email: 'thief@x.test', turnstile: 'subscribe' }],
      ['PATCH', { news: false }],
      ['DELETE', undefined],
    ] as const) {
      const r = await call(m, '/subscribe', mail, b)
      expect([m, r.status]).toEqual([m, 403])
    }
    expect((await state(gm)).subscription).toEqual({
      email: 'd***@x***.test',
      active: true,
      news: true,
      recovers: true,
    })
  })
  it('a new link from the DM forgets it, confirmed or not', async () => {
    const gm = await create(),
      pip = await add(gm, 'Pip'),
      id = (await state(pip)).me.id
    await subscribe(pip, 'thief@x.test')
    const r = await call('POST', `/dm/members/${id}/link`, gm)
    expect((await state(r.data.token)).subscription).toBeNull()
  })
  it('unsubscribing stops the news but still recovers', async () => {
    const gm = await create()
    await subscribe(gm, 'me@x.test')
    const key = await DB.prepare("SELECT leave_key FROM subscribers WHERE email = 'me@x.test'").first('leave_key')
    expect((await call('POST', '/unsubscribe', undefined, { key })).status).toBe(200)
    const s = await state(gm)
    expect([s.subscription.news, s.subscribers]).toEqual([false, 0])
    expect((await page('me@x.test')).games).toHaveLength(1)
  })
  it('news can be off from the start, and switched without confirming again', async () => {
    const gm = await create()
    await call('POST', '/subscribe', gm, { email: 'me@x.test', news: false, turnstile: 'subscribe' })
    const c = await call('POST', '/confirm', undefined, { key: sent.at(-1)!.text.match(/confirm\/([\w-]{32})/)![1] })
    expect(c.data).toEqual({ ok: true, news: false, recovers: true })
    const n = sent.length
    await call('POST', '/dm/posts', gm, {
      title: 'T',
      doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }] },
      notify: true,
    })
    expect(sent.length).toBe(n)
    expect((await call('PATCH', '/subscribe', gm, { news: true })).status).toBe(200)
    expect((await state(gm)).subscribers).toBe(1)
    expect((await call('PATCH', '/subscribe', gm, { news: 'x' })).status).toBe(400)
  })
})

describe('a key that has since been replaced', () => {
  it('can not finish a request it began before', async () => {
    const gm = await create(),
      pip = await add(gm, 'Pip'),
      id = (await state(pip)).me.id
    let more!: ReadableStreamDefaultController<Uint8Array>
    const bytes = (s: string) => new TextEncoder().encode(s)
    const ctx = createExecutionContext()
    const slow = worker.fetch(
      new Request('http://x/api/subscribe', {
        method: 'POST',
        headers: { Authorization: `Bearer ${pip}`, 'Content-Type': 'application/json', 'Content-Length': '50' },
        body: new ReadableStream({ start: (c) => void (more = c) }),
      }) as any,
      env,
      ctx,
    ) as Promise<Response>
    more.enqueue(bytes('{"email":"thief@x.test",'))
    await new Promise((f) => setTimeout(f, 50))
    await call('POST', `/dm/members/${id}/link`, gm)
    more.enqueue(bytes('"turnstile":"subscribe"}'))
    more.close()
    expect((await slow).status).toBe(401)
    expect(sent).toEqual([])
  })
  it.each([
    ['POST', { email: 'thief@x.test', turnstile: 'subscribe' }],
    ['POST', { email: 'pip@x.test', news: false, turnstile: 'subscribe' }],
  ])('is checked again when the address is written: %s %o', async (method, b) => {
    const gm = await create(),
      pip = await add(gm, 'Pip'),
      id = (await state(pip)).me.id
    await subscribe(pip, 'pip@x.test')
    sent.length = 0
    // The link is replaced while the bot check is under way, by the owner, whose address stays.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      await DB.prepare("UPDATE members SET token_hash = 'new' || id WHERE id = ?").bind(id).run()
      return Response.json({ success: true, hostname: 'good.test', action: 'subscribe' })
    })
    expect((await call(method, '/subscribe', pip, b)).status).toBe(401)
    expect(sent).toEqual([])
    expect(await DB.prepare('SELECT count(*) AS n FROM new_addresses').first('n')).toBe(0)
    expect(await DB.prepare('SELECT news FROM subscribers WHERE member_id = ?').bind(id).first('news')).toBe(1)
  })
  it("an address it asked for can't be confirmed afterwards", async () => {
    const gm = await create()
    await subscribe(gm, 'dee@x.test')
    const p = await page('dee@x.test')
    await call('POST', '/subscribe', gm, { email: 'thief@x.test', turnstile: 'subscribe' })
    const key = sent.at(-1)!.text.match(/confirm\/([\w-]{32})/)![1]
    expect((await renew(p.key, p.games[0].member)).status).toBe(200)
    expect((await call('POST', '/confirm', undefined, { key })).status).toBe(404)
  })
})

describe('changing the address', () => {
  const change = async (gm: string) => {
    await subscribe(gm, 'old@x.test')
    const r = await call('POST', '/subscribe', gm, { email: 'new@x.test', news: false, turnstile: 'subscribe' })
    return r.status
  }
  it('keeps the old one working until the new one is confirmed', async () => {
    const gm = await create()
    expect(await change(gm)).toBe(201)
    const key = sent.at(-1)!.text.match(/confirm\/([\w-]{32})/)![1]
    expect((await state(gm)).subscription).toEqual({
      email: 'o***@x***.test',
      active: true,
      news: true,
      recovers: true,
      pending: 'n***@x***.test',
    })
    expect((await page('old@x.test')).games).toHaveLength(1)
    await call('POST', '/confirm', undefined, { key })
    expect((await state(gm)).subscription).toEqual({
      email: 'n***@x***.test',
      active: true,
      news: false,
      recovers: true,
    })
  })
  it('can be called off, and expires, without losing the old one', async () => {
    const gm = await create()
    await change(gm)
    expect((await call('DELETE', '/subscribe?pending=1', gm)).status).toBe(200)
    expect((await state(gm)).subscription).toMatchObject({ email: 'o***@x***.test', active: true })
    expect((await state(gm)).subscription.pending).toBeUndefined()
    await call('POST', '/subscribe', gm, { email: 'new@x.test', turnstile: 'subscribe' })
    await DB.prepare("UPDATE new_addresses SET expires = datetime('now', '-1 minute')").run()
    const key = sent.at(-1)!.text.match(/confirm\/([\w-]{32})/)![1]
    expect((await call('POST', '/confirm', undefined, { key })).status).toBe(404)
    await cron()
    expect(await DB.prepare('SELECT count(*) AS n FROM new_addresses').first('n')).toBe(0)
    expect((await state(gm)).subscription).toMatchObject({ email: 'o***@x***.test', active: true, recovers: true })
  })
  it('keeps the old one when the email could not be sent', async () => {
    const gm = await create()
    await subscribe(gm, 'old@x.test')
    vi.mocked(mailer.send).mockRejectedValueOnce(new Error('down'))
    expect((await call('POST', '/subscribe', gm, { email: 'new@x.test', turnstile: 'subscribe' })).status).toBe(502)
    expect((await state(gm)).subscription).toEqual({
      email: 'o***@x***.test',
      active: true,
      news: true,
      recovers: true,
    })
  })
})

describe('addresses from before recovery', () => {
  const old = async (gm: string, active: number, confirm: string | null = null) => {
    const me = (await state(gm)).me.id
    await DB.prepare(
      `INSERT INTO subscribers (member_id, campaign_id, email, active, confirm_hash, confirm_expires, leave_key)
      SELECT id, campaign_id, 'old@x.test', ?, ?, datetime('now', '+1 day'), id FROM members WHERE id = ?`,
    )
      .bind(active, confirm && (await hash(confirm)), me)
      .run()
  }
  it('get news but can not recover until confirmed for it', async () => {
    const gm = await create()
    await old(gm, 1)
    expect((await state(gm)).subscription).toMatchObject({ active: true, recovers: false })
    await ask('old@x.test')
    await new Promise((f) => setTimeout(f, 100))
    expect(sent).toEqual([])
    await subscribe(gm, 'old@x.test')
    expect((await state(gm)).subscription).toMatchObject({ active: true, recovers: true })
    expect((await page('old@x.test')).games).toHaveLength(1)
  })
  it('a confirmation emailed back then gives only news', async () => {
    const gm = await create(),
      key = 'k'.repeat(32)
    await old(gm, 0, key)
    const r = await call('POST', '/confirm', undefined, { key })
    expect(r.data).toEqual({ ok: true, news: true, recovers: false })
    expect((await state(gm)).subscription).toMatchObject({ active: true, recovers: false })
  })
})

it('a new link is refused, and nothing changes, when the DM has just replaced it', async () => {
  const gm = await create(),
    pip = await add(gm, 'Pip'),
    id = (await state(pip)).me.id
  await subscribe(pip, 'thief@x.test')
  const p = await page('thief@x.test')
  const { token } = (await call('POST', `/dm/members/${id}/link`, gm)).data
  expect((await renew(p.key, id)).status).toBe(404)
  expect((await call('GET', '/state', token)).status).toBe(200)
})
it('forgetting the last game leaves nothing of the address', async () => {
  const gm = await create()
  await subscribe(gm, 'me@x.test')
  const p = await page('me@x.test')
  await call('POST', '/recover/forget', undefined, { key: p.key, member: p.games[0].member })
  expect(await DB.prepare('SELECT count(*) AS n FROM recoveries WHERE email = ?').bind('me@x.test').first('n')).toBe(0)
})
