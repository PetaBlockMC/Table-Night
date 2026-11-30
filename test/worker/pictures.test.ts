import { env, SELF } from 'cloudflare:test'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bucket, dropUnused, markUsed } from '../../worker/pictureCleanup'
import { bare, imager, isAnimated, sniff } from '../../worker/images'
import { newToken, type App } from '../../worker/http'
import { givePass, hasPass } from '../../worker/pass'
import { add, call, create, cron, DB, doc, emailLink, para, setup, state } from './helpers'
import { animatedPng, ascii, chunk, join, sample, vp8x, webp, withChunk } from './samples'

// The offline Images binding handles size and format. The real one also applies quality, turns photos upright, and keeps
// their metadata.
setup()
const MB = 1024 * 1024
const post = async (token: string | undefined, bytes: BodyInit, headers: Record<string, string> = {}) => {
  const r = await SELF.fetch('http://x/api/dm/images', {
    method: 'POST',
    headers: { ...(token && { Authorization: `Bearer ${token}` }), 'Content-Type': 'image/png', ...headers },
    body: bytes,
    ...(bytes instanceof ReadableStream && { duplex: 'half' }),
  } as RequestInit)
  return { status: r.status, data: (await r.json()) as any }
}
const rows = (): Promise<number | null> => DB.prepare('SELECT count(*) n FROM images').first<number>('n')
const objects = async () => (await env.PICTURES.list()).objects.length
const used = async (scope: string) =>
  (await DB.prepare('SELECT count FROM chat_usage WHERE scope = ?').bind(scope).first<number>('count')) ?? 0
const setUsed = (scope: string, n: number) =>
  DB.prepare('INSERT INTO chat_usage VALUES (?1, ?2, ?3) ON CONFLICT DO UPDATE SET count = ?3')
    .bind(scope, new Date().toISOString().slice(0, 10), n)
    .run()
const clear = async () => {
  await DB.prepare('DELETE FROM images').run()
  for (const o of (await env.PICTURES.list()).objects) await env.PICTURES.delete(o.key)
}
beforeEach(clear)
const png = () => sample('image/png')

describe('reading bytes', () => {
  it('knows the three types and nothing else', async () => {
    for (const t of ['image/png', 'image/jpeg', 'image/webp'] as const) expect(sniff(await sample(t))).toBe(t)
    for (const s of [
      '',
      'GIF89a......',
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
      'RIFF....WAVE',
      '\x89PN',
      '\xff\xd8',
    ])
      expect(sniff(ascii(s)), s).toBeNull()
  })
  it('knows animation', async () => {
    expect(isAnimated(await png())).toBe(false)
    expect(isAnimated(animatedPng(await png()))).toBe(true)
    expect(isAnimated(await sample('image/webp'))).toBe(false)
    expect(isAnimated(webp(vp8x(2)))).toBe(true)
    expect(isAnimated(webp(vp8x(0), chunk('ANIM', new Uint8Array(6))))).toBe(true)
    expect(isAnimated(webp(vp8x(0), chunk('ANMF', new Uint8Array(16))))).toBe(true)
  })
  it('keeps only what draws the picture', async () => {
    const w = await sample('image/webp'),
      picture = w.slice(12)
    expect(bare(w)).toEqual(w)
    expect(bare(withChunk(withChunk(withChunk(w, 'EXIF'), 'XMP '), 'JUNK'))).toEqual(w)
    // Its header says what it holds: here colours, see-through parts, EXIF and XMP.
    const kept = [chunk('ICCP', ascii('odd')), chunk('ALPH', ascii('even'))]
    expect(bare(webp(vp8x(0x3c), ...kept, picture, chunk('EXIF', ascii('secret'))))).toEqual(
      webp(vp8x(0x30), ...kept, picture),
    )
    for (const broken of [w.slice(0, w.length - 3), join(w, ascii('trailing')), await sample('image/png')])
      expect(bare(broken)).toBeNull()
  })
})

describe('uploading', () => {
  it.each(['image/png', 'image/jpeg', 'image/webp'] as const)('stores only the re-encoded %s', async (type) => {
    const gm = await create(),
      plain = await sample(type),
      bytes = type === 'image/webp' ? withChunk(plain, 'EXIF') : plain
    const { status, data } = await post(gm, bytes, { 'Content-Type': 'text/plain' })
    expect([status, data]).toEqual([201, { id: expect.stringMatching(/^[\w-]{32}$/), width: 40, height: 20 }])
    const stored = new Uint8Array(await (await env.PICTURES.get(data.id))!.arrayBuffer())
    expect(sniff(stored)).toBe('image/webp')
    expect(stored).not.toEqual(bytes)
    expect(await DB.prepare('SELECT width, height, bytes FROM images WHERE id = ?').bind(data.id).first()).toEqual({
      width: 40,
      height: 20,
      bytes: stored.length,
    })
  })
  it('scales down to fit 1600', async () => {
    const { data } = await post(await create(), await sample('image/jpeg', 2000, 500))
    expect(data).toMatchObject({ width: 1600, height: 400 })
  })
  it('takes the size of the finished picture, as for a phone photo turned upright', async () => {
    const turned = await sample('image/webp', 20, 40)
    vi.spyOn(imager, 'encode').mockResolvedValue(turned)
    expect((await post(await create(), await png())).data).toMatchObject({ width: 20, height: 40 })
  })
  it('refuses anything else, whatever it claims to be', async () => {
    const gm = await create(),
      real = await png()
    for (const [label, bytes] of [
      ['svg', ascii('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
      ['html', ascii('<!doctype html><script>alert(1)</script>')],
      ['gif', ascii('GIF89a' + '\0'.repeat(40))],
      ['heic', ascii('\0\0\0\x18ftypheic' + '\0'.repeat(40))],
      ['nothing', new Uint8Array(0)],
      ['animated png', animatedPng(real)],
      ['animated webp', webp(vp8x(2))],
      ['truncated', real.slice(0, 40)],
      ['a png signature before html', join(real.slice(0, 8), ascii('<script>'))],
    ] as [string, Uint8Array][])
      expect((await post(gm, bytes as BodyInit)).status, label).toBe(415)
    expect([await rows(), await objects()]).toEqual([0, 0])
    expect(await used(`picture:${(await state(gm)).campaign.id}`)).toBe(0)
  })
  it('refuses a type the decoder disagrees with', async () => {
    vi.spyOn(imager, 'info').mockResolvedValue({ format: 'image/svg+xml', width: 40, height: 20 })
    expect((await post(await create(), await png())).status).toBe(415)
  })
  it.each([
    [15, 100],
    [100, 15],
    [8001, 100],
    [8000, 5001],
  ])('refuses %i by %i pixels', async (width, height) => {
    const encode = vi.spyOn(imager, 'encode')
    vi.spyOn(imager, 'info').mockResolvedValue({ format: 'image/png', width, height })
    expect((await post(await create(), await png())).status).toBe(400)
    expect(encode).not.toHaveBeenCalled()
  })
  it('refuses over 10 MB, declared or not', async () => {
    const gm = await create()
    expect((await post(gm, new Uint8Array(10 * MB + 1))).status).toBe(413)
    let pulled = 0
    const endless = new ReadableStream({
      pull(c) {
        pulled += MB
        if (pulled > 40 * MB) c.close()
        else c.enqueue(new Uint8Array(MB))
      },
    })
    expect((await post(gm, endless)).status).toBe(413)
    expect(pulled).toBeLessThan(30 * MB)
    expect((await call('POST', '/dm/posts', gm, { title: 'x', body: 'x'.repeat(100 * 1024) })).status).toBe(413)
  })
  it('tries harder to shrink the output, then gives up', async () => {
    const gm = await create(),
      big = webp(vp8x(0), chunk('VP8 ', new Uint8Array(1.6 * MB))),
      small = await sample('image/webp')
    const encode = vi.spyOn(imager, 'encode').mockImplementation(async (_e, _b, q) => (q === 82 ? big : small))
    expect((await post(gm, await png())).status).toBe(201)
    expect(encode.mock.calls.map((c) => c[2])).toEqual([82, 60])
    encode.mockResolvedValue(big)
    expect((await post(gm, await png())).status).toBe(400)
    expect(await rows()).toBe(1)
  })
  it('never stores where or when a photo was taken, which the real service keeps', async () => {
    const w = await sample('image/webp')
    vi.spyOn(imager, 'encode').mockResolvedValue(withChunk(withChunk(w, 'EXIF'), 'XMP '))
    const { status, data } = await post(await create(), await png())
    expect(status).toBe(201)
    expect(new Uint8Array(await (await env.PICTURES.get(data.id))!.arrayBuffer())).toEqual(w)
    expect(await DB.prepare('SELECT bytes FROM images WHERE id = ?').bind(data.id).first('bytes')).toBe(w.length)
  })
  it('never stores an output that is not a sound WebP', async () => {
    const gm = await create(),
      w = await sample('image/webp')
    for (const out of [w.slice(0, w.length - 3), await png()]) {
      vi.spyOn(imager, 'encode').mockResolvedValue(out)
      expect((await post(gm, await png())).status).toBe(500)
    }
    expect([await rows(), await objects()]).toEqual([0, 0])
  })
  it('counts uploads, and refunds only what was refused early', async () => {
    const gm = await create(),
      scope = `picture:${(await state(gm)).campaign.id}`
    await post(gm, ascii('nope') as BodyInit)
    expect([await used(scope), await used('picture:*')]).toEqual([0, 0])
    vi.spyOn(imager, 'encode').mockRejectedValue(new Error('broken'))
    expect((await post(gm, await png())).status).toBe(415)
    expect([await used(scope), await used('picture:*')]).toEqual([1, 1])
    vi.mocked(imager.encode).mockRestore()
    await setUsed(scope, 29)
    expect((await post(gm, await png())).status).toBe(201)
    expect((await post(gm, await png())).status).toBe(429)
    await setUsed(scope, 0)
    await setUsed('picture:*', 140)
    expect((await post(gm, await png())).status).toBe(429)
    expect(await used(scope)).toBe(0)
  })
  it('stops when storage is full', async () => {
    const gm = await create(),
      other = await create()
    const fill = async (t: string, bytes: number) =>
      DB.prepare('INSERT INTO images (id, campaign_id, width, height, bytes) VALUES (?, ?, 1, 1, ?)')
        .bind(newToken(), (await state(t)).campaign.id, bytes)
        .run()
    await fill(gm, 200 * MB)
    expect((await post(gm, await png())).status).toBe(507)
    expect(await used('picture:*')).toBe(0)
    expect((await post(other, await png())).status).toBe(201)
    await fill(gm, 9 * 1024 * MB)
    expect((await post(other, await png())).status).toBe(507)
  })
  it("needs the DM's own link", async () => {
    const gm = await create(),
      p = await add(gm, 'Pip')
    expect((await post(undefined, await png())).status).toBe(401)
    expect((await post(p, await png())).status).toBe(403)
    expect((await post(await emailLink(gm), await png())).status).toBe(403)
    expect(await rows()).toBe(0)
  })
})

describe('serving', () => {
  const get = (id: string, cookie = '', method = 'GET') =>
    SELF.fetch(`http://x/i/${id}`, { method, headers: { Cookie: cookie } })
  const pass = async (token: string, origin = 'http://x') => {
    const r = await SELF.fetch(`${origin}/api/pass`, { headers: { Authorization: `Bearer ${token}` } })
    await r.arrayBuffer()
    return r.headers.get('set-cookie') ?? ''
  }
  const cookie = async (token: string) => (await pass(token)).split(';')[0]!
  const picture = async (token: string): Promise<string> => (await post(token, await png())).data.id
  const status = async (id: string, sent: string) => {
    const r = await get(id, sent)
    await r.arrayBuffer()
    return r.status
  }
  it('sends only the picture, locked down', async () => {
    const gm = await create(),
      id = await picture(gm),
      ticket = await cookie(gm)
    const r = await get(id, ticket)
    expect(r.status).toBe(200)
    expect(Object.fromEntries(r.headers)).toMatchObject({
      'content-type': 'image/webp',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
    })
    expect(sniff(new Uint8Array(await r.arrayBuffer()))).toBe('image/webp')
    const head = await get(id, ticket, 'HEAD')
    expect([head.status, head.headers.get('content-type'), (await head.arrayBuffer()).byteLength]).toEqual([
      200,
      'image/webp',
      0,
    ])
  })
  it('knows nothing else', async () => {
    const stray = newToken()
    await env.PICTURES.put(stray, 'x')
    for (const id of [newToken(), stray, 'short', '..%2f..%2fapi', `${newToken()}/x`]) {
      const r = await get(id)
      expect([r.status, r.headers.get('cache-control')], id).toEqual([404, 'no-store'])
      await r.arrayBuffer()
    }
    expect((await get(stray, '', 'POST')).status).toBe(404)
    expect((await get(stray, '', 'DELETE')).status).toBe(404)
  })
  it('is gone at once when its row is', async () => {
    const gm = await create(),
      id = await picture(gm),
      ticket = await cookie(gm)
    expect(await status(id, ticket)).toBe(200)
    await DB.prepare('DELETE FROM images WHERE id = ?').bind(id).run()
    expect(await status(id, ticket)).toBe(404)
  })
  it('gives a pass to a valid key only', async () => {
    const gm = await create(),
      p = await add(gm, 'Pip')
    for (const t of [gm, p, await emailLink(p)])
      expect(await pass(t)).toMatch(
        /^pictures_[\w-]+=\d+\.[\w-]{43}; Max-Age=3600; Path=\/i\/; HttpOnly; SameSite=Strict$/,
      )
    expect(await pass(gm, 'https://x')).toContain('; Secure')
    expect(await pass(newToken())).toBe('')
    const live = await SELF.fetch('http://x/api/talk', {
      headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `table-talk, ${gm}` },
    })
    expect([live.status, live.headers.get('set-cookie')]).toEqual([101, null])
    live.webSocket!.accept()
    live.webSocket!.close()
  })
  it('needs a pass', async () => {
    const gm = await create(),
      id = await picture(gm),
      mine = await cookie(gm),
      theirs = await cookie(await create())
    expect(await status(id, mine)).toBe(200)
    const [name, value] = mine.split('=') as [string, string],
      [expiry, sig] = value.split('.') as [string, string]
    const read = vi.spyOn(env.PICTURES, 'get')
    for (const bad of [
      '',
      `${name}=${expiry}.${sig[0] === 'A' ? 'B' : 'A'}${sig.slice(1)}`,
      `${name}=${Number(expiry) + 1}.${sig}`,
      theirs,
      `${name}=${theirs.split('=')[1]}`,
      `${name}=junk`,
      `${name}=%`,
      `${name}=${expiry}.a`,
    ])
      expect(await status(id, bad), bad).toBe(404)
    expect(read).not.toHaveBeenCalled()
    read.mockRestore()
  })
  it('lasts an hour', async () => {
    const gm = await create(),
      id = await picture(gm),
      now = Math.ceil(Date.now() / 1000) * 1000,
      clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    const ticket = await cookie(gm)
    clock.mockReturnValue(now + 3599_000)
    expect(await status(id, ticket)).toBe(200)
    clock.mockReturnValue(now + 3601_000)
    expect(await status(id, ticket)).toBe(404)
    clock.mockRestore()
  })
  it('keeps campaigns apart', async () => {
    const a = await create(),
      b = await create()
    const both = [await cookie(a), 'other=1', await cookie(b)].join('; ')
    expect(await status(await picture(a), both)).toBe(200)
    expect(await status(await picture(b), both)).toBe(200)
  })
  it('fails closed without its secret', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const app = new Hono<App>()
    app.get('/give', async (c) => (await givePass(c, 'a'), c.text('ok')))
    app.get('/has', async (c) => c.json(await hasPass(c, 'a')))
    const good = { PICTURE_SECRET: 'x' } as Env,
      none = { PICTURE_SECRET: '' } as Env
    const r = await app.request('/give', {}, none)
    expect([r.status, r.headers.get('set-cookie')]).toEqual([200, null])
    const Cookie = (await app.request('/give', {}, good)).headers.get('set-cookie')!.split(';')[0]!
    expect(await (await app.request('/has', { headers: { Cookie } }, good)).json()).toBe(true)
    expect(await (await app.request('/has', { headers: { Cookie } }, none)).json()).toBe(false)
    quiet.mockRestore()
  })
})

describe('in documents', () => {
  const pic = (id: string, o: object = {}) => ({
    type: 'picture',
    attrs: { id, alt: 'Map', width: 1, height: 1, caption: '', ...o },
  })
  const write = (t: string, ...content: object[]) =>
    call('POST', '/dm/posts', t, { title: 'News', doc: doc(para('Look'), ...content) })
  it('only their own campaign’s pictures, at their real size', async () => {
    const gm = await create(),
      { id } = (await post(gm, await png())).data
    await DB.prepare("UPDATE images SET last_used = '2020-01-01 00:00:00'").run()
    expect((await write(await create(), pic(id))).status).toBe(400)
    expect((await write(gm, pic(newToken()))).status).toBe(400)
    expect((await write(gm, pic(id))).status).toBe(201)
    expect((await state(gm)).posts[0].doc.content[1]).toEqual(pic(id, { width: 40, height: 20 }))
    const last = await DB.prepare('SELECT last_used FROM images WHERE id = ?').bind(id).first<string>('last_used')
    expect(Date.now() - Date.parse(`${last}Z`)).toBeLessThan(60_000)
  })
  it('a removed one may stay where it was, and nowhere else', async () => {
    const gm = await create(),
      { id } = (await post(gm, await png())).data
    await write(gm, pic(id))
    await write(gm)
    await DB.prepare('DELETE FROM images WHERE id = ?').bind(id).run()
    const [other, it] = (await state(gm)).posts
    const edit = (p: any) =>
      call('PUT', `/dm/posts/${p.id}`, gm, { title: 'E', doc: doc(para('New'), pic(id)), version: p.version })
    expect((await edit(other)).status).toBe(400)
    expect((await edit(it)).status).toBe(200)
    expect((await state(gm)).posts[1].doc.content[1].attrs).toMatchObject({ width: 40, height: 20 })
  })
})

describe('removing', () => {
  const age = (id: string, days: number) =>
    DB.prepare("UPDATE images SET last_used = datetime('now', ?) WHERE id = ?").bind(`-${days} days`, id).run()
  const exists = async (id: string) => [
    !!(await DB.prepare('SELECT 1 FROM images WHERE id = ?').bind(id).first()),
    !!(await env.PICTURES.head(id)),
  ]
  const pic = (id: string) => ({ type: 'picture', attrs: { id, alt: '', width: 1, height: 1, caption: '' } })
  const add1 = async (gm: string): Promise<string> => (await post(gm, await png())).data.id
  const write = (gm: string, id: string) =>
    call('POST', '/dm/posts', gm, { title: 'News', doc: doc(para('Look'), pic(id)) })

  it('keeps what is used, and what was used within a week', async () => {
    const gm = await create(),
      usedOne = await add1(gm),
      recent = await add1(gm),
      old = await add1(gm)
    await write(gm, usedOne)
    await age(usedOne, 30)
    await age(recent, 6)
    await age(old, 8)
    await cron()
    expect([await exists(usedOne), await exists(recent), await exists(old)]).toEqual([
      [true, true],
      [true, true],
      [false, false],
    ])
    const last = await DB.prepare('SELECT last_used FROM images WHERE id = ?').bind(usedOne).first<string>('last_used')
    expect(Date.now() - Date.parse(`${last}Z`)).toBeLessThan(60_000)
  })
  it('finds pictures in every update, however many there are', async () => {
    const gm = await create(),
      id = await add1(gm),
      { campaign } = await state(gm)
    await write(gm, id)
    await DB.batch(
      Array.from({ length: 250 }, (_, i) =>
        DB.prepare("INSERT INTO posts (id, campaign_id, title, body, doc) VALUES (?, ?, 'T', 'b', ?)").bind(
          `${crypto.randomUUID()}${i}`,
          campaign.id,
          JSON.stringify(doc(para('x'))),
        ),
      ),
    )
    await age(id, 30)
    await cron()
    expect(await exists(id)).toEqual([true, true])
  })
  it('keeps one saved between looking and deleting', async () => {
    const gm = await create(),
      id = await add1(gm)
    await age(id, 30)
    expect(await markUsed(env)).toBe(true)
    await write(gm, id)
    await dropUnused(env)
    expect(await exists(id)).toEqual([true, true])
  })
  it('deletes no pictures when any document is unreadable, but tidies the rest', async () => {
    const gm = await create(),
      id = await add1(gm)
    await call('POST', '/dm/posts', gm, { title: 'x', doc: doc(para('x')) })
    await DB.prepare("UPDATE posts SET doc = '{' WHERE campaign_id = ?")
      .bind((await state(gm)).campaign.id)
      .run()
    await age(id, 30)
    await DB.prepare("INSERT INTO chat_usage VALUES ('old', '2020-01-01', 1)").run()
    await cron()
    expect(await exists(id)).toEqual([true, true])
    expect(await used('old')).toBe(0)
    await DB.prepare("DELETE FROM posts WHERE doc = '{'").run()
  })
  it('sweeps stored files without a row, once they are a day old', async () => {
    const stray = newToken()
    await env.PICTURES.put(stray, 'x')
    await dropUnused(env)
    expect((await exists(stray))[1]).toBe(true)
    await dropUnused(env, new Date(Date.now() + 25 * 3600_000))
    expect((await exists(stray))[1]).toBe(false)
  })
  it('sweeps every page of files', async () => {
    const gm = await create(),
      kept = await add1(gm)
    const strays = Array.from({ length: 5 }, newToken)
    for (const s of strays) await env.PICTURES.put(s, 'x')
    const real = env.PICTURES.list.bind(env.PICTURES)
    await dropUnused(
      {
        ...env,
        DB,
        PICTURES: Object.assign(Object.create(env.PICTURES), {
          list: (o: R2ListOptions) => real({ ...o, limit: 2 }),
          delete: (k: string[]) => env.PICTURES.delete(k),
        }),
      } as Env,
      new Date(Date.now() + 25 * 3600_000),
    )
    expect(await objects()).toBe(1)
    expect((await exists(kept))[1]).toBe(true)
  })
  it('goes with its campaign, even when the bucket is down', async () => {
    const gm = await create(),
      id = await add1(gm)
    expect((await call('DELETE', '/dm/campaign', gm)).status).toBe(200)
    await vi.waitFor(async () => expect(await exists(id)).toEqual([false, false]))
    const other = await create()
    await add1(other)
    vi.spyOn(bucket, 'remove').mockRejectedValue(new Error('down'))
    expect((await call('DELETE', '/dm/campaign', other)).status).toBe(200)
    expect(await rows()).toBe(0)
  })
})
