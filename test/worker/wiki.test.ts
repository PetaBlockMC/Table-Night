import { env, SELF } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { newToken } from '../../worker/http'
import { add, call, create, cron, DB, doc, emailLink, para, setup, state } from './helpers'
import { sample } from './samples'

setup()
const wiki = async (t: string) => (await call('GET', '/wiki', t)).data.sections as any[]
const page = async (t: string, id: string) => call('GET', `/wiki/pages/${id}`, t)
const addPage = async (gm: string, title: string, o: object = {}): Promise<string> =>
  (await call('POST', '/dm/wiki/pages', gm, { title, doc: doc(para('Lore')), ...o })).data.id
const show = (gm: string, id: string, hidden = false) => call('PATCH', `/dm/wiki/pages/${id}`, gm, { hidden })
const addSection = async (gm: string, name: string): Promise<string> =>
  (await call('POST', '/dm/wiki/sections', gm, { name })).data.id
const link = (id: string) => para('Strahd', { type: 'link', attrs: { href: `wiki:${id}` } })
const upload = async (gm: string): Promise<string> =>
  (
    (await (
      await SELF.fetch('http://x/api/dm/images', {
        method: 'POST',
        headers: { Authorization: `Bearer ${gm}` },
        body: (await sample('image/png')) as BodyInit,
      })
    ).json()) as any
  ).id

describe('permissions', () => {
  it("every writing route is the DM's own", async () => {
    const gm = await create(),
      p = await add(gm, 'Pip'),
      mail = await emailLink(gm),
      other = await create(),
      id = await addPage(gm, 'Barovia'),
      section = (await wiki(gm))[0].id
    const routes: [string, string, object, boolean][] = [
      ['POST', '/dm/wiki/sections', { name: 'Places' }, false],
      ['PATCH', `/dm/wiki/sections/${section}`, { name: 'Places' }, true],
      ['DELETE', `/dm/wiki/sections/${section}`, {}, true],
      ['POST', `/dm/wiki/sections/${section}/move`, { dir: 'up' }, true],
      ['POST', '/dm/wiki/pages', { title: 'X', doc: doc(para('x')) }, false],
      ['PUT', `/dm/wiki/pages/${id}`, { title: 'X', doc: doc(para('x')), cover: null, version: 1 }, true],
      ['PATCH', `/dm/wiki/pages/${id}`, { hidden: false }, true],
      ['POST', `/dm/wiki/pages/${id}/move`, { dir: 'up' }, true],
      ['DELETE', `/dm/wiki/pages/${id}`, {}, true],
    ]
    for (const [method, path, b, hasId] of routes) {
      expect((await call(method, path, undefined, b)).status, path).toBe(401)
      expect((await call(method, path, p, b)).status, path).toBe(403)
      expect((await call(method, path, mail, b)).status, path).toBe(403)
      if (hasId) expect((await call(method, path, other, b)).status, path).toBe(404)
    }
    expect((await page(gm, id)).data).toMatchObject({ title: 'Barovia', version: 1, hidden: true })
  })
  it('reading needs a link to that campaign', async () => {
    const gm = await create(),
      id = await addPage(gm, 'Barovia')
    await show(gm, id)
    for (const path of ['/wiki', `/wiki/pages/${id}`, '/wiki/search?q=lore'])
      expect((await call('GET', path)).status).toBe(401)
    const other = await create()
    expect((await page(other, id)).status).toBe(404)
    expect((await call('GET', '/wiki/search?q=lore', other)).data.ids).toEqual([])
  })
})

describe('hidden pages', () => {
  it("don't exist for players", async () => {
    const gm = await create(),
      p = await add(gm, 'Pip'),
      mail = await emailLink(gm),
      id = await addPage(gm, 'Vampire crypt')
    expect((await wiki(gm))[0]).toMatchObject({ name: 'World', pages: [{ id, title: 'Vampire crypt', hidden: true }] })
    for (const t of [p, mail]) {
      expect(await wiki(t)).toEqual([])
      expect((await page(t, id)).status).toBe(404)
      expect((await call('GET', '/wiki/search?q=crypt', t)).data.ids).toEqual([])
    }
    await show(gm, id)
    for (const t of [p, mail]) {
      expect((await wiki(t))[0].pages).toEqual([
        { id, title: 'Vampire crypt', hidden: false, updatedAt: expect.any(String) },
      ])
      expect((await page(t, id)).data).toMatchObject({ title: 'Vampire crypt', hidden: false })
      expect((await call('GET', '/wiki/search?q=crypt', t)).data.ids).toEqual([id])
    }
    await show(gm, id, true)
    expect(await wiki(p)).toEqual([])
    expect((await page(p, id)).status).toBe(404)
  })
  it('are only words when linked to', async () => {
    const gm = await create(),
      p = await add(gm, 'Pip'),
      secret = await addPage(gm, 'Crypt'),
      open = await addPage(gm, 'Village', { doc: doc(link(secret)) })
    await show(gm, open)
    for (let i = 0; i < 12; i++)
      await call('POST', '/dm/posts', gm, { title: `T${i}`, doc: doc(link(secret), link(open)) })
    const read = async (t: string) => {
      const s = await state(t)
      return JSON.stringify([
        (await page(t, open)).data,
        s.posts,
        (await call('GET', `/posts?before=${s.posts[9].id}`, t)).data,
      ])
    }
    expect((await read(gm)).split(secret)).toHaveLength(14)
    const seen = await read(p)
    expect(seen).not.toContain(secret)
    expect(seen.split(`wiki:${open}`)).toHaveLength(13)
    await show(gm, secret)
    expect(await read(p)).toContain(secret)
    await call('DELETE', `/dm/wiki/pages/${secret}`, gm)
    for (const t of [gm, p]) expect(await read(t)).not.toContain(secret)
  })
})

describe('sections', () => {
  it('have sensible names, once each', async () => {
    const gm = await create()
    expect(await wiki(gm)).toEqual([])
    const id = await addSection(gm, ' Places ')
    for (const name of ['', 'x'.repeat(41)])
      expect((await call('POST', '/dm/wiki/sections', gm, { name })).status).toBe(400)
    expect((await call('POST', '/dm/wiki/sections', gm, { name: 'PLACES' })).status).toBe(409)
    const people = await addSection(gm, 'People')
    expect((await call('PATCH', `/dm/wiki/sections/${people}`, gm, { name: 'places' })).status).toBe(409)
    expect((await call('PATCH', `/dm/wiki/sections/${people}`, gm, { name: 'Folk' })).status).toBe(200)
    expect((await wiki(gm)).map((s) => [s.id, s.name])).toEqual([
      [id, 'Places'],
      [people, 'Folk'],
    ])
    for (let i = 0; i < 18; i++) await addSection(gm, `S${i}`)
    expect((await call('POST', '/dm/wiki/sections', gm, { name: 'One more' })).status).toBe(409)
  })
  it('move one place at a time', async () => {
    const gm = await create()
    for (const n of ['A', 'B', 'C']) await addSection(gm, n)
    const ids = (await wiki(gm)).map((s) => s.id)
    const move = (id: string, dir: string) => call('POST', `/dm/wiki/sections/${id}/move`, gm, { dir })
    const order = async () => (await wiki(gm)).map((s) => s.name).join('')
    await move(ids[2], 'up')
    expect(await order()).toBe('ACB')
    await move(ids[0], 'down')
    expect(await order()).toBe('CAB')
    expect((await move(ids[2], 'up')).status).toBe(200)
    expect(await order()).toBe('CAB')
    expect((await move(ids[1], 'down')).status).toBe(200)
    expect(await order()).toBe('CAB')
    expect((await move(ids[1], 'sideways')).status).toBe(400)
  })
  it('can be deleted only when empty', async () => {
    const gm = await create(),
      id = await addPage(gm, 'Barovia'),
      section = (await wiki(gm))[0].id
    expect((await call('DELETE', `/dm/wiki/sections/${section}`, gm)).status).toBe(409)
    await call('DELETE', `/dm/wiki/pages/${id}`, gm)
    expect((await call('DELETE', `/dm/wiki/sections/${section}`, gm)).status).toBe(200)
    expect(await wiki(gm)).toEqual([])
  })
})

describe('pages', () => {
  it('start hidden, in World when there is nowhere else', async () => {
    const gm = await create()
    const r = await call('POST', '/dm/wiki/pages', gm, { title: 'Barovia', doc: doc(para('Mist')) })
    expect(r.status).toBe(201)
    expect((await page(gm, r.data.id)).data).toEqual({
      id: r.data.id,
      title: 'Barovia',
      hidden: true,
      updatedAt: expect.any(String),
      section: (await wiki(gm))[0].id,
      doc: doc(para('Mist')),
      version: 1,
      cover: null,
    })
    const second = await addPage(gm, 'Vallaki')
    expect((await wiki(gm)).map((s) => [s.name, s.pages.map((p: any) => p.id)])).toEqual([
      ['World', [r.data.id, second]],
    ])
  })
  it('can name a section, new or not', async () => {
    const gm = await create()
    await addSection(gm, 'Places')
    await addPage(gm, 'A', { sectionName: 'places' })
    await addPage(gm, 'B', { sectionName: 'People' })
    expect((await wiki(gm)).map((s) => [s.name, s.pages.length])).toEqual([
      ['Places', 1],
      ['People', 1],
    ])
    expect(
      (await call('POST', '/dm/wiki/pages', gm, { title: 'C', text: 'x', sectionName: 'x'.repeat(41) })).status,
    ).toBe(400)
    const other = await create(),
      theirs = await addSection(other, 'Theirs')
    expect((await call('POST', '/dm/wiki/pages', gm, { title: 'C', text: 'x', section: theirs })).status).toBe(404)
    for (let i = 0; i < 18; i++) await addSection(gm, `S${i}`)
    expect((await call('POST', '/dm/wiki/pages', gm, { title: 'C', text: 'x', sectionName: 'New' })).status).toBe(409)
    expect((await wiki(gm)).length).toBe(20)
  })
  it('can start as text', async () => {
    const gm = await create(),
      id = await addPage(gm, 'A', { doc: undefined, text: 'One\n\nTwo' })
    expect((await page(gm, id)).data.doc).toEqual(doc(para('One'), para('Two')))
    expect((await call('POST', '/dm/wiki/pages', gm, { title: 'A', text: 'x'.repeat(5001) })).status).toBe(400)
  })
  it('have limits', async () => {
    const gm = await create()
    const make = (o: object) => call('POST', '/dm/wiki/pages', gm, { title: 'T', doc: doc(para('x')), ...o })
    for (const o of [{ title: '' }, { title: 'x'.repeat(81) }, { doc: doc({ type: 'table' }) }, { doc: undefined }])
      expect((await make(o)).status, JSON.stringify(o)).toBe(400)
    // Heavily formatted: few characters, many bytes.
    const bytes = (n: number) =>
      doc(
        ...Array.from({ length: n }, () =>
          para('x'.repeat(10), { type: 'bold' }, { type: 'link', attrs: { href: `https://a.test/${'y'.repeat(60)}` } }),
        ),
      )
    expect((await make({ doc: bytes(150) })).status).toBe(201)
    expect((await make({ doc: bytes(330) })).status).toBe(400)
    const { campaign } = await state(gm),
      section = (await wiki(gm))[0].id
    await DB.batch(
      Array.from({ length: 199 }, (_, i) =>
        DB.prepare(
          "INSERT INTO wiki_pages (id, campaign_id, section_id, title, doc, text, position) VALUES (?, ?, ?, 'T', '{}', '', ?)",
        ).bind(crypto.randomUUID(), campaign.id, section, i + 5),
      ),
    )
    expect((await make({})).status).toBe(409)
    expect((await make({ sectionName: 'Fresh' })).status).toBe(409)
    expect((await wiki(gm)).map((s) => s.name)).toEqual(['World'])
    await DB.prepare("DELETE FROM wiki_pages WHERE doc = '{}'").run()
  })
  it('keep the newer edit, and only edits count as one', async () => {
    const gm = await create(),
      id = await addPage(gm, 'Barovia')
    await DB.prepare("UPDATE wiki_pages SET updated_at = '2026-01-01 00:00:00' WHERE id = ?").bind(id).run()
    const other = await addSection(gm, 'Places')
    await addPage(gm, 'Second')
    await show(gm, id)
    await call('POST', `/dm/wiki/pages/${id}/move`, gm, { dir: 'down' })
    await call('POST', `/dm/wiki/pages/${id}/move`, gm, { section: other })
    expect((await page(gm, id)).data).toMatchObject({
      version: 1,
      updatedAt: '2026-01-01 00:00:00',
      section: other,
      hidden: false,
    })
    const put = (o: object) =>
      call('PUT', `/dm/wiki/pages/${id}`, gm, { title: 'New', doc: doc(para('New')), cover: null, version: 1, ...o })
    expect(await put({})).toEqual({ status: 200, data: { version: 2 } })
    const now = (await page(gm, id)).data
    expect(now).toMatchObject({ title: 'New', version: 2, hidden: false, doc: doc(para('New')) })
    expect(now.updatedAt).not.toBe('2026-01-01 00:00:00')
    expect((await put({ title: 'Late' })).status).toBe(409)
    expect((await put({ version: undefined })).status).toBe(400)
    expect((await page(gm, id)).data.title).toBe('New')
    await call('DELETE', `/dm/wiki/pages/${id}`, gm)
    expect((await put({ version: 2 })).status).toBe(404)
  })
  it('keep their order when moved and deleted', async () => {
    const gm = await create(),
      ids: string[] = []
    for (const t of ['A', 'B', 'C', 'D']) ids.push(await addPage(gm, t))
    const order = async () => (await wiki(gm)).map((s) => s.pages.map((p: any) => p.title).join('')).join('|')
    const move = (i: number, b: object) => call('POST', `/dm/wiki/pages/${ids[i]}/move`, gm, b)
    await move(3, { dir: 'up' })
    expect(await order()).toBe('ABDC')
    await move(0, { dir: 'up' })
    expect(await order()).toBe('ABDC')
    await call('DELETE', `/dm/wiki/pages/${ids[1]}`, gm)
    await move(0, { dir: 'down' })
    expect(await order()).toBe('DAC')
    const section = await addSection(gm, 'Places')
    await move(3, { section })
    await move(0, { section })
    expect(await order()).toBe('C|DA')
    expect((await move(2, { section: await addSection(await create(), 'X') })).status).toBe(404)
    expect((await move(2, {})).status).toBe(400)
    expect(await order()).toBe('C|DA')
  })
})

describe('search', () => {
  it('finds words in titles and text, whatever their case', async () => {
    const gm = await create(),
      text = await addPage(gm, 'Village', { text: 'Strahd von Zarovich\nwatches Élise', doc: undefined }),
      title = await addPage(gm, 'ÉLISE')
    const find = async (q: string) => (await call('GET', `/wiki/search?q=${encodeURIComponent(q)}`, gm)).data.ids
    expect(await find('STRAHD')).toEqual([text])
    expect(await find('élise')).toEqual([title, text])
    expect(await find('zarovich watches')).toEqual([text])
    expect(await find('nothing here')).toEqual([])
    for (const q of ['%', '_', '*', "'", '"', '\\']) expect(await find(q), q).toEqual([])
    expect(await find('🐉'.repeat(40))).toEqual([])
    const odd = await addPage(gm, 'Odd', { doc: doc(para("100% of Pip_the's")) })
    for (const q of ['%', '_', "'"]) expect(await find(q), q).toEqual([odd])
    for (const q of ['', ' ', 'x'.repeat(81)])
      expect((await call('GET', `/wiki/search?q=${encodeURIComponent(q)}`, gm)).status).toBe(400)
  })
  it('follows edits', async () => {
    const gm = await create(),
      id = await addPage(gm, 'Barovia')
    await call('PUT', `/dm/wiki/pages/${id}`, gm, {
      title: 'Vallaki',
      doc: doc(para('Walls')),
      cover: null,
      version: 1,
    })
    expect((await call('GET', '/wiki/search?q=walls', gm)).data.ids).toEqual([id])
    expect((await call('GET', '/wiki/search?q=lore', gm)).data.ids).toEqual([])
  })
})

describe('pictures', () => {
  const pic = (id: string) => ({ type: 'picture', attrs: { id, alt: '', width: 1, height: 1, caption: '' } })
  const put = (gm: string, id: string, version: number, o: object) =>
    call('PUT', `/dm/wiki/pages/${id}`, gm, { title: 'T', doc: doc(para('x')), cover: null, version, ...o })
  it('covers belong to the campaign, and may stay once removed', async () => {
    const gm = await create(),
      id = await addPage(gm, 'T'),
      theirs = await upload(await create()),
      mine = await upload(gm)
    expect((await put(gm, id, 1, { cover: { id: theirs, alt: '' } })).status).toBe(400)
    expect((await put(gm, id, 1, { cover: { id: mine, alt: 'x'.repeat(201) } })).status).toBe(400)
    expect((await put(gm, id, 1, { cover: 'x' })).status).toBe(400)
    expect((await put(gm, id, 1, { cover: { id: mine, alt: 'Castle' } })).status).toBe(200)
    expect((await page(gm, id)).data.cover).toEqual({ id: mine, alt: 'Castle', width: 40, height: 20 })
    await DB.prepare('DELETE FROM images WHERE id = ?').bind(mine).run()
    expect((await put(gm, id, 2, { cover: { id: mine, alt: 'Castle' } })).status).toBe(200)
    expect((await page(gm, id)).data.cover).toMatchObject({ id: mine })
    expect((await put(gm, await addPage(gm, 'Two'), 1, { cover: { id: mine, alt: '' } })).status).toBe(400)
    expect((await put(gm, id, 3, {})).status).toBe(200)
    expect((await page(gm, id)).data.cover).toBeNull()
  })
  it('are kept while a page or its cover uses them', async () => {
    const gm = await create(),
      inPage = await upload(gm),
      cover = await upload(gm),
      unused = await upload(gm)
    await addPage(gm, 'T', { doc: doc(pic(inPage)), cover: { id: cover, alt: '' } })
    await DB.prepare("UPDATE images SET last_used = datetime('now', '-30 days')").run()
    await cron()
    for (const [id, kept] of [
      [inPage, true],
      [cover, true],
      [unused, false],
    ] as const)
      expect(!!(await env.PICTURES.head(id)), id).toBe(kept)
  })
})

it('stays through a change of year, and goes with its campaign', async () => {
  const gm = await create(),
    id = await addPage(gm, 'Barovia')
  const { campaign } = await state(gm)
  await call('POST', '/dm/year', gm, { year: 2026 })
  expect((await page(gm, id)).status).toBe(200)
  expect((await call('DELETE', '/dm/campaign', gm)).status).toBe(200)
  for (const t of ['wiki_pages', 'wiki_sections'])
    expect(await DB.prepare(`SELECT count(*) n FROM ${t} WHERE campaign_id = ?`).bind(campaign.id).first('n')).toBe(0)
})
it('knows nothing of made-up ids', async () => {
  const gm = await create()
  expect((await page(gm, newToken())).status).toBe(404)
  expect((await show(gm, 'x')).status).toBe(404)
})
