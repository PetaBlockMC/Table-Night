import { pictureIds } from '../shared/richtext'
import { parseDoc } from './docs'

const PAGE = 100,
  R2_BATCH = 1000
// An object so tests can watch it.
export const bucket = {
  async remove(env: Env, ids: string[]) {
    for (let i = 0; i < ids.length; i += R2_BATCH) await env.PICTURES.delete(ids.slice(i, i + R2_BATCH))
  },
}
/** Deletes pictures for good. The rows go first and are final. */
export async function dropPictures(env: Env, ids: string[]) {
  if (!ids.length) return
  await env.DB.prepare('DELETE FROM images WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(ids))
    .run()
  await bucket.remove(env, ids)
}
export const keepPictures = (env: Env, ids: string[]) =>
  env.DB.prepare("UPDATE images SET last_used = datetime('now') WHERE id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(ids))
    .run()
const SOURCES = {
  posts: 'SELECT rowid AS n, doc, NULL AS cover FROM posts WHERE doc IS NOT NULL AND rowid > ?',
  pages: 'SELECT rowid AS n, doc, cover FROM wiki_pages WHERE rowid > ?',
}
/** Marks every picture found in a saved document, or used as a cover or avatar, as used now. False if any can't be read. */
export async function markUsed(env: Env): Promise<boolean> {
  await env.DB.prepare(
    "UPDATE images SET last_used = datetime('now') WHERE id IN (SELECT avatar FROM members WHERE avatar IS NOT NULL)",
  ).run()
  for (const query of Object.values(SOURCES)) {
    let after = 0
    for (;;) {
      const { results } = await env.DB.prepare(`${query} ORDER BY rowid LIMIT ${PAGE}`)
        .bind(after)
        .all<{ n: number; doc: string; cover: string | null }>()
      const ids = new Set<string>()
      for (const r of results) {
        const doc = parseDoc(r.doc)
        if (!doc) return false
        for (const id of pictureIds(doc)) ids.add(id)
        if (r.cover) ids.add(r.cover)
      }
      if (ids.size) await keepPictures(env, [...ids])
      if (results.length < PAGE) break
      after = results.at(-1)!.n
    }
  }
  return true
}
/** Deletes pictures unused for a week, then stored files that have no row. */
export async function dropUnused(env: Env, now = new Date()) {
  // The row goes first and is final. last_used is checked as it goes, so a save since can't lose its picture.
  const { results } = await env.DB.prepare("DELETE FROM images WHERE last_used < datetime(?, '-7 days') RETURNING id")
    .bind(now.toISOString())
    .all<{ id: string }>()
  await bucket.remove(
    env,
    results.map((r) => r.id),
  )
  // Whatever is left over: deleted campaigns, and uploads that failed half way.
  const dayAgo = now.getTime() - 864e5
  let cursor: string | undefined
  do {
    const page: R2Objects = await env.PICTURES.list({ cursor })
    const old = page.objects.filter((o) => o.uploaded.getTime() < dayAgo).map((o) => o.key)
    if (old.length) {
      const { results: known } = await env.DB.prepare(
        'SELECT id FROM images WHERE id IN (SELECT value FROM json_each(?))',
      )
        .bind(JSON.stringify(old))
        .all<{ id: string }>()
      const keep = new Set(known.map((r) => r.id))
      await bucket.remove(
        env,
        old.filter((k) => !keep.has(k)),
      )
    }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
}
