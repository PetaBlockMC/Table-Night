import { checkDoc, PAGE_BYTES, type Doc } from '../../shared/richtext'

/** Writing kept on this device until it is saved, because phones drop background tabs without asking. */
export interface Draft {
  title: string
  doc: Doc
  /** What it was based on. 0 for something new. */
  version: number
  at: number
  extra?: Record<string, string>
}
const PREFIX = 'draft:',
  KEEP = 7 * 864e5

export async function draftKey(token: string, place: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${token} ${place}`))
  return PREFIX + [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
export function readDraft(key: string): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(key) ?? 'null') as Draft | null
    return d &&
      typeof d.title === 'string' &&
      Number.isInteger(d.version) &&
      Date.now() - d.at <= KEEP &&
      'doc' in checkDoc(d.doc, PAGE_BYTES)
      ? d
      : null
  } catch {
    return null
  }
}
/** Storage may be full or switched off. Writing goes on without it. */
export function writeDraft(key: string, d: Draft) {
  try {
    localStorage.setItem(key, JSON.stringify(d))
  } catch {}
}
export function clearDraft(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {}
}
export function forgetOldDrafts() {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
    for (const k of keys) if (k.startsWith(PREFIX) && !readDraft(k)) localStorage.removeItem(k)
  } catch {}
}
