import type { Context } from 'hono'
import { checkDoc, pictureIds, toText, type Doc } from '../shared/richtext'
import { fail, type App } from './http'

export interface SavedDoc {
  doc: Doc
  json: string
  text: string
  /** Run in the same batch as the save. */
  touch: D1PreparedStatement[]
}

/** Checks a document sent by a DM. `stored` is what it replaces. */
export async function saveDoc(_c: Context<App>, v: unknown, maxBytes: number, _stored: Doc | null): Promise<SavedDoc> {
  const r = checkDoc(v, maxBytes)
  if ('error' in r) return fail(400, r.error)
  if (pictureIds(r.doc).length) fail(400, 'One of these pictures is no longer available. Remove it and save again.')
  return { doc: r.doc, json: JSON.stringify(r.doc), text: toText(r.doc), touch: [] }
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
