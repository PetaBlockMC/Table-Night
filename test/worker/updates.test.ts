import { expect, it } from 'vitest'
import { add, call, create, DB, doc, emailLink, para, sent, setup, state, subscribe } from './helpers'

setup()
const write = async (gm: string, o: object = {}) =>
  call('POST', '/dm/posts', gm, { title: 'News', doc: doc(para('One'), para('Two')), ...o })

it('saves a doc and its text', async () => {
  const gm = await create()
  expect((await write(gm)).status).toBe(201)
  const [post] = (await state(gm)).posts
  expect(post).toMatchObject({ title: 'News', body: 'One\n\nTwo', doc: doc(para('One'), para('Two')), version: 1 })
})
it('still takes plain text', async () => {
  const gm = await create()
  expect((await call('POST', '/dm/posts', gm, { title: 'News', body: 'Plain' })).status).toBe(201)
  expect((await state(gm)).posts[0]).toMatchObject({ body: 'Plain', doc: null, version: 1 })
  expect((await call('POST', '/dm/posts', gm, { title: 'News', body: 'x'.repeat(5001) })).status).toBe(400)
})
it('refuses a bad or empty doc', async () => {
  const gm = await create()
  const picture = { type: 'picture', attrs: { id: 'p'.repeat(32), alt: '', width: 1, height: 1, caption: '' } }
  for (const d of [doc({ type: 'table' }), doc(para(' ')), doc(), doc(picture), 'x', null])
    expect((await write(gm, { doc: d })).status, JSON.stringify(d)).toBe(400)
  expect((await state(gm)).posts).toEqual([])
})
it('keeps the newer edit', async () => {
  const gm = await create()
  await write(gm)
  const { id } = (await state(gm)).posts[0]
  const edit = (o: object) => call('PUT', `/dm/posts/${id}`, gm, { title: 'Edited', doc: doc(para('New')), ...o })
  expect((await edit({ version: 1 })).status).toBe(200)
  expect((await state(gm)).posts[0]).toMatchObject({ title: 'Edited', body: 'New', version: 2 })
  expect((await edit({ version: 1, title: 'Late' })).status).toBe(409)
  expect((await state(gm)).posts[0]).toMatchObject({ title: 'Edited', version: 2 })
  expect((await edit({})).status).toBe(400)
  expect(
    (await call('PUT', `/dm/posts/${id}`, await create(), { title: 'x', doc: doc(para('x')), version: 2 })).status,
  ).toBe(404)
  await call('DELETE', `/dm/posts/${id}`, gm)
  expect((await edit({ version: 2 })).status).toBe(404)
})
it("text alone can't replace a doc", async () => {
  const gm = await create()
  await write(gm)
  await call('POST', '/dm/posts', gm, { title: 'Old', body: 'Plain' })
  const [old, rich] = (await state(gm)).posts
  expect((await call('PUT', `/dm/posts/${rich.id}`, gm, { title: 'x', body: 'wiped' })).status).toBe(409)
  expect((await call('PUT', `/dm/posts/${old.id}`, gm, { title: 'Old', body: 'Changed' })).status).toBe(200)
  const now = (await state(gm)).posts
  expect(now[0]).toMatchObject({ body: 'Changed', version: 2 })
  expect(now[1]).toMatchObject({ body: 'One\n\nTwo', version: 1 })
})
it('pages through updates posted in the same second', async () => {
  const gm = await create(),
    id = (await state(gm)).campaign.id
  await DB.batch(
    Array.from({ length: 25 }, (_, i) =>
      DB.prepare(
        "INSERT INTO posts (id, campaign_id, title, body, created_at) VALUES (?, ?, ?, 'b', '2027-01-01 00:00:00')",
      ).bind(crypto.randomUUID(), id, `T${i}`),
    ),
  )
  const s = await state(gm)
  expect(s.posts).toHaveLength(10)
  expect(s.morePosts).toBe(true)
  const two = (await call('GET', `/posts?before=${s.posts[9].id}`, gm)).data
  expect(two).toMatchObject({ posts: { length: 10 }, more: true })
  const three = (await call('GET', `/posts?before=${two.posts[9].id}`, gm)).data
  expect(three).toMatchObject({ posts: { length: 5 }, more: false })
  const titles = [...s.posts, ...two.posts, ...three.posts].map((p) => p.title)
  expect(titles).toEqual(Array.from({ length: 25 }, (_, i) => `T${24 - i}`))
  expect((await call('GET', `/posts?before=${s.posts[9].id}`, await create())).status).toBe(404)
  await call('DELETE', `/dm/posts/${s.posts[9].id}`, gm)
  expect(await call('GET', `/posts?before=${s.posts[9].id}`, gm)).toEqual({
    status: 404,
    data: { error: 'That update was removed. Reload the page.' },
  })
})
it('needs a link to read, and the DM to write', async () => {
  const gm = await create(),
    p = await add(gm, 'Pip'),
    mail = await emailLink(gm)
  for (let i = 0; i < 2; i++) await write(gm)
  const { id } = (await state(gm)).posts[0]
  expect((await call('GET', `/posts?before=${id}`)).status).toBe(401)
  for (const t of [p, mail]) {
    expect((await call('GET', `/posts?before=${id}`, t)).data.posts).toHaveLength(1)
    expect((await write(t)).status).toBe(403)
    expect((await call('PUT', `/dm/posts/${id}`, t, { title: 'x', doc: doc(para('x')), version: 1 })).status).toBe(403)
  }
})
it('emails a long update in part', async () => {
  const gm = await create()
  await subscribe(gm, 'a@x.test')
  await write(gm, { doc: doc(para('x'.repeat(6000))), notify: true })
  const { text } = sent.at(-1)!
  expect(text).toContain('x'.repeat(5000))
  expect(text).not.toContain('x'.repeat(5001))
  expect(text).toContain('Read the rest on the game page.')
  await write(gm, { notify: true })
  expect(sent.at(-1)!.text).toContain('One\n\nTwo')
  expect(sent.at(-1)!.text).not.toContain('Read the rest')
})
it('an unreadable stored doc falls back to text', async () => {
  const gm = await create()
  await write(gm)
  await DB.prepare("UPDATE posts SET doc = '{' WHERE campaign_id = ?")
    .bind((await state(gm)).campaign.id)
    .run()
  expect((await state(gm)).posts[0]).toMatchObject({ body: 'One\n\nTwo', doc: null })
})
