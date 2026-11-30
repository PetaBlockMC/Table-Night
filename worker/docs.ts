import type { Context } from 'hono'
import { checkDoc, pictureIds, toText, type Doc, type Picture } from '../shared/richtext'
import { fail, type App } from './http'

export interface SavedDoc {
  doc: Doc
  json: string
  text: string
}
type Size = { width: number; height: number }

/**
 * The sizes of a campaign's own pictures. Finding them also marks them as used, in one statement,
 * so the nightly clean-up can't delete one that is about to be saved.
 */
export async function ownPictures(c: Context<App>, ids: string[]): Promise<Map<string, Size>> {
  if (!ids.length) return new Map()
  const { results } = await c.env.DB.prepare(
    `UPDATE images SET last_used = datetime('now') WHERE campaign_id = ? AND id IN (SELECT value FROM json_each(?))
    RETURNING id, width, height`,
  )
    .bind(c.get('member').campaign_id, JSON.stringify(ids))
    .all<{ id: string } & Size>()
  return new Map(results.map(({ id, width, height }) => [id, { width, height }]))
}
export const missingPicture = () => fail(400, 'One of these pictures is no longer available. Remove it and save again.')

/** Checks a document sent by a DM. `stored` is what it replaces: a picture removed since then may stay in it. */
export async function saveDoc(c: Context<App>, v: unknown, maxBytes: number, stored: Doc | null): Promise<SavedDoc> {
  const r = checkDoc(v, maxBytes)
  if ('error' in r) return fail(400, r.error)
  const own = await ownPictures(c, pictureIds(r.doc))
  const sizes = new Map(stored?.content.flatMap((b) => (b.type === 'picture' ? [sizeOf(b)] : [])))
  for (const [id, size] of own) sizes.set(id, size)
  const doc: Doc = {
    type: 'doc',
    content: r.doc.content.map((b) => {
      if (b.type !== 'picture') return b
      const a = b.attrs as Picture['attrs'],
        size = sizes.get(a.id) ?? missingPicture()
      return { ...b, attrs: { ...a, ...size } }
    }),
  }
  return { doc, json: JSON.stringify(doc), text: toText(doc) }
}
const sizeOf = (b: Doc['content'][number]): [string, Size] => {
  const { id, width, height } = b.attrs as Picture['attrs']
  return [id, { width, height }]
}
/** null when there is none, or it can't be read. */
export function parseDoc(json: string | null): Doc | null {
  try {
    const d = JSON.parse(json ?? 'null') as Doc | null
    return d && Array.isArray(d.content) ? d : null
  } catch {
    return null
  }
}
