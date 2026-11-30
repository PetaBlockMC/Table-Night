import { Hono, type Context } from 'hono'
import { fromText, MAX_CAPTION, PAGE_BYTES, PICTURE_ID, type Doc } from '../../shared/richtext'
import { missingPicture, ownPictures, parseDoc, saveDoc } from '../docs'
import { auth, body, dmOnly, fail, int, limit, nameTaken, prose, text, type App } from '../http'
import { listWiki, readPage, searchable, seesHidden, WIKI_LIMITS } from '../wiki'

/** Anyone in the party, emailed links included. */
export const wiki = new Hono<App>()
wiki.get('/', auth, async (c) => c.json({ sections: await listWiki(c) }))
wiki.get('/pages/:id', auth, async (c) => c.json(await readPage(c, c.req.param('id'))))
wiki.get('/search', auth, async (c) => {
  await limit(c, c.env.READ_LIMIT)
  const q = text(c.req.query('q'), 'The search', 80).toLowerCase()
  const { results } = await c.env.DB.prepare(
    `SELECT id FROM wiki_pages WHERE campaign_id = ?1 AND (hidden = 0 OR ?2) AND instr(text, ?3)
    ORDER BY instr(substr(text, 1, instr(text, char(10))), ?3) = 0, position, rowid`,
  )
    .bind(c.get('member').campaign_id, seesHidden(c), q)
    .all<{ id: string }>()
  return c.json({ ids: results.map((r) => r.id) })
})

/** The DM's own link only. */
export const wikiDm = new Hono<App>()
wikiDm.use('*', auth, dmOnly)
const campaign = (c: Context<App>) => c.get('member').campaign_id
const gone = (): never => fail(404, 'That was already removed. Reload the page.')
const sectionName = (v: unknown) => text(v, 'The section name', 40)
const TAKEN = 'There is already a section with that name.',
  SECTIONS_FULL = `A wiki can have at most ${WIKI_LIMITS.sections} sections.`,
  PAGES_FULL = `A wiki can have at most ${WIKI_LIMITS.pages} pages.`

const insertSection = `INSERT INTO wiki_sections (id, campaign_id, name, position)
  SELECT ?1, ?2, ?3, (SELECT coalesce(max(position), -1) + 1 FROM wiki_sections WHERE campaign_id = ?2)
  WHERE (SELECT count(*) FROM wiki_sections WHERE campaign_id = ?2) < ${WIKI_LIMITS.sections}`
wikiDm.post('/sections', async (c) => {
  const id = crypto.randomUUID(),
    name = sectionName((await body(c)).name)
  try {
    const r = await c.env.DB.prepare(insertSection).bind(id, campaign(c), name).run()
    if (!r.meta.changes) fail(409, SECTIONS_FULL)
  } catch (e) {
    if (nameTaken(e)) fail(409, TAKEN)
    throw e
  }
  return c.json({ id }, 201)
})
wikiDm.patch('/sections/:id', async (c) => {
  const name = sectionName((await body(c)).name)
  try {
    const r = await c.env.DB.prepare('UPDATE wiki_sections SET name = ? WHERE id = ? AND campaign_id = ?')
      .bind(name, c.req.param('id'), campaign(c))
      .run()
    if (!r.meta.changes) gone()
  } catch (e) {
    if (nameTaken(e)) fail(409, TAKEN)
    throw e
  }
  return c.json({})
})
wikiDm.delete('/sections/:id', async (c) => {
  const key = [c.req.param('id'), campaign(c)]
  const r = await c.env.DB.prepare(
    'DELETE FROM wiki_sections WHERE id = ?1 AND campaign_id = ?2 AND NOT EXISTS (SELECT 1 FROM wiki_pages WHERE section_id = ?1)',
  )
    .bind(...key)
    .run()
  if (r.meta.changes) return c.json({})
  const there = await c.env.DB.prepare('SELECT 1 FROM wiki_sections WHERE id = ? AND campaign_id = ?')
    .bind(...key)
    .first()
  return there ? fail(409, 'Move or delete its pages first.') : gone()
})
/** Swaps a row with its neighbour, then numbers the whole list again so it never drifts. */
async function reorder(
  c: Context<App>,
  table: 'wiki_sections' | 'wiki_pages',
  id: string,
  dir: unknown,
  ids: string[],
) {
  const from = ids.indexOf(id)
  if (from < 0) return gone()
  if (dir !== 'up' && dir !== 'down') return fail(400, 'Choose up or down.')
  const to = from + (dir === 'up' ? -1 : 1)
  if (to < 0 || to >= ids.length) return
  ;[ids[from], ids[to]] = [ids[to]!, ids[from]!]
  await c.env.DB.batch(ids.map((x, i) => c.env.DB.prepare(`UPDATE ${table} SET position = ? WHERE id = ?`).bind(i, x)))
}
wikiDm.post('/sections/:id/move', async (c) => {
  const { dir } = await body(c)
  const { results } = await c.env.DB.prepare(
    'SELECT id FROM wiki_sections WHERE campaign_id = ? ORDER BY position, rowid',
  )
    .bind(campaign(c))
    .all<{ id: string }>()
  await reorder(
    c,
    'wiki_sections',
    c.req.param('id'),
    dir,
    results.map((r) => r.id),
  )
  return c.json({})
})

/** Pages hold their cover's id, so it must be this campaign's, or the one already there. */
async function readCover(c: Context<App>, v: unknown, stored: string | null) {
  if (v === undefined || v === null) return { id: null, alt: '' }
  const { id, alt } = v as { id?: unknown; alt?: unknown }
  if (typeof id !== 'string' || !PICTURE_ID.test(id)) return fail(400, 'That cover could not be read.')
  if (typeof alt !== 'string' || alt.length > MAX_CAPTION)
    return fail(400, `Describe the cover in at most ${MAX_CAPTION} characters.`)
  if (id !== stored && !(await ownPictures(c, [id])).has(id)) missingPicture()
  return { id, alt: alt.trim() }
}
wikiDm.post('/pages', async (c) => {
  const b = await body(c),
    id = crypto.randomUUID(),
    k = campaign(c),
    title = text(b.title, 'The title', 80),
    // The Sage's drafts come as plain text.
    source = b.doc === undefined && typeof b.text === 'string' ? fromText(prose(b.text, 'The page', 5000)) : b.doc,
    saved = await saveDoc(c, source, PAGE_BYTES, null),
    cover = await readCover(c, b.cover, null)
  const named = b.section === undefined
  // Given no section, the last one is used, or "World" is begun.
  const last = named && b.sectionName === undefined ? await lastSection(c) : null
  const where = named ? (last ?? sectionName(b.sectionName ?? 'World')) : String(b.section)
  const results = await c.env.DB.batch([
    ...(named
      ? [
          c.env.DB.prepare(
            `${insertSection} AND (SELECT count(*) FROM wiki_pages WHERE campaign_id = ?2) < ${WIKI_LIMITS.pages}
            ON CONFLICT DO NOTHING`,
          ).bind(crypto.randomUUID(), k, where),
        ]
      : []),
    c.env.DB.prepare(
      `INSERT INTO wiki_pages (id, campaign_id, section_id, title, doc, text, cover, cover_alt, position)
      SELECT ?1, ?2, s.id, ?4, ?5, ?6, ?7, ?8,
        (SELECT coalesce(max(position), -1) + 1 FROM wiki_pages WHERE section_id = s.id)
      FROM wiki_sections s WHERE s.campaign_id = ?2 AND s.${named ? 'name' : 'id'} = ?3
        AND (SELECT count(*) FROM wiki_pages WHERE campaign_id = ?2) < ${WIKI_LIMITS.pages}`,
    ).bind(id, k, where, title, saved.json, searchable(title, saved.doc), cover.id, cover.alt),
  ])
  if (results.at(-1)!.meta.changes) return c.json({ id }, 201)
  const full = await c.env.DB.prepare('SELECT count(*) AS n FROM wiki_pages WHERE campaign_id = ?')
    .bind(k)
    .first<number>('n')
  if (full! >= WIKI_LIMITS.pages) return fail(409, PAGES_FULL)
  return named ? fail(409, SECTIONS_FULL) : gone()
})
const lastSection = (c: Context<App>) =>
  c.env.DB.prepare('SELECT name FROM wiki_sections WHERE campaign_id = ? ORDER BY position DESC, rowid DESC LIMIT 1')
    .bind(campaign(c))
    .first<string>('name')
wikiDm.put('/pages/:id', async (c) => {
  const b = await body(c),
    key = [c.req.param('id'), campaign(c)]
  const old = await c.env.DB.prepare('SELECT doc, cover FROM wiki_pages WHERE id = ? AND campaign_id = ?')
    .bind(...key)
    .first<{ doc: string; cover: string | null }>()
  if (!old) return gone()
  const title = text(b.title, 'The title', 80),
    stored: Doc | null = parseDoc(old.doc),
    saved = await saveDoc(c, b.doc, PAGE_BYTES, stored),
    cover = await readCover(c, b.cover, old.cover)
  if (!int(b.version, 1, Number.MAX_SAFE_INTEGER)) return fail(400, 'That request could not be read.')
  const version = await c.env.DB.prepare(
    `UPDATE wiki_pages SET title = ?3, doc = ?4, text = ?5, cover = ?6, cover_alt = ?7, version = version + 1,
      updated_at = datetime('now')
    WHERE id = ?1 AND campaign_id = ?2 AND version = ?8 RETURNING version`,
  )
    .bind(...key, title, saved.json, searchable(title, saved.doc), cover.id, cover.alt, b.version)
    .first<number>('version')
  if (version === null)
    fail(409, 'This page changed since you opened it. Nothing was saved. Copy your writing, then reload the page.')
  return c.json({ version })
})
wikiDm.patch('/pages/:id', async (c) => {
  const { hidden } = await body(c)
  const r =
    typeof hidden === 'boolean'
      ? await c.env.DB.prepare('UPDATE wiki_pages SET hidden = ? WHERE id = ? AND campaign_id = ?')
          .bind(Number(hidden), c.req.param('id'), campaign(c))
          .run()
      : fail(400, 'Choose whether players can see it.')
  if (!r.meta.changes) gone()
  return c.json({})
})
wikiDm.post('/pages/:id/move', async (c) => {
  const b = await body(c),
    id = c.req.param('id'),
    k = campaign(c)
  if (b.section !== undefined) {
    const r = await c.env.DB.prepare(
      `UPDATE wiki_pages SET section_id = ?3,
        position = (SELECT coalesce(max(position), -1) + 1 FROM wiki_pages WHERE section_id = ?3)
      WHERE id = ?1 AND campaign_id = ?2 AND EXISTS (SELECT 1 FROM wiki_sections WHERE id = ?3 AND campaign_id = ?2)`,
    )
      .bind(id, k, String(b.section))
      .run()
    if (!r.meta.changes) gone()
    return c.json({})
  }
  const { results } = await c.env.DB.prepare(
    `SELECT id FROM wiki_pages WHERE campaign_id = ?1
      AND section_id = (SELECT section_id FROM wiki_pages WHERE id = ?2 AND campaign_id = ?1) ORDER BY position, rowid`,
  )
    .bind(k, id)
    .all<{ id: string }>()
  await reorder(
    c,
    'wiki_pages',
    id,
    b.dir,
    results.map((r) => r.id),
  )
  return c.json({})
})
wikiDm.delete('/pages/:id', async (c) => {
  const r = await c.env.DB.prepare('DELETE FROM wiki_pages WHERE id = ? AND campaign_id = ?')
    .bind(c.req.param('id'), campaign(c))
    .run()
  if (!r.meta.changes) gone()
  return c.json({})
})
