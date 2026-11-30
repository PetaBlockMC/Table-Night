import type { Context } from 'hono'
import { keepPageLinks, toText, type Doc } from '../shared/richtext'
import type { WikiEntry, WikiPage, WikiSection } from '../shared/types'
import { parseDoc } from './docs'
import { fail, type App } from './http'

export const WIKI_LIMITS = { sections: 20, pages: 200 }
/** 1 for those who may see hidden pages. An emailed link never may. */
export const seesHidden = (c: Context<App>) => (c.get('member').is_dm ? 1 : 0)

/** What this reader may see. Players don't get empty sections: a name can be a spoiler. */
export async function listWiki(c: Context<App>): Promise<WikiSection[]> {
  const id = c.get('member').campaign_id,
    all = seesHidden(c)
  const [sections, pages] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT id, name FROM wiki_sections WHERE campaign_id = ? ORDER BY position, rowid').bind(id),
    c.env.DB.prepare(
      `SELECT id, title, hidden, updated_at AS updatedAt, section_id AS section FROM wiki_pages
      WHERE campaign_id = ? AND (hidden = 0 OR ?) ORDER BY position, rowid`,
    ).bind(id, all),
  ])
  const entries = pages!.results as (Omit<WikiEntry, 'hidden'> & { hidden: number; section: string })[]
  return (sections!.results as { id: string; name: string }[])
    .map((s) => ({
      ...s,
      pages: entries
        .filter((p) => p.section === s.id)
        .map(({ id, title, hidden, updatedAt }) => ({ id, title, hidden: !!hidden, updatedAt })),
    }))
    .filter((s) => all || s.pages.length)
}
export async function readPage(c: Context<App>, id: string): Promise<WikiPage> {
  const row = await c.env.DB.prepare(
    `SELECT p.id, p.title, p.hidden, p.updated_at AS updatedAt, p.section_id AS section, p.doc, p.version,
      p.cover, p.cover_alt AS alt, i.width, i.height
    FROM wiki_pages p LEFT JOIN images i ON i.id = p.cover
    WHERE p.id = ? AND p.campaign_id = ? AND (p.hidden = 0 OR ?)`,
  )
    .bind(id, c.get('member').campaign_id, seesHidden(c))
    .first<
      Omit<WikiPage, 'doc' | 'hidden' | 'cover'> & {
        doc: string
        hidden: number
        cover: string | null
        alt: string
        width: number | null
        height: number | null
      }
    >()
  if (!row) return fail(404, "This page isn't available.")
  const doc = parseDoc(row.doc)
  if (!doc) throw new Error('unreadable wiki page')
  const { cover, alt, width, height, ...rest } = row
  return {
    ...rest,
    hidden: !!row.hidden,
    doc: (await readable(c, [doc]))[0]!,
    cover: cover === null ? null : { id: cover, alt, width: width ?? 0, height: height ?? 0 },
  }
}
/** Documents as this reader may see them: links to pages they can't see are only words. */
export async function readable(c: Context<App>, docs: Doc[]): Promise<Doc[]> {
  if (!JSON.stringify(docs).includes('wiki:')) return docs
  const { results } = await c.env.DB.prepare('SELECT id FROM wiki_pages WHERE campaign_id = ? AND (hidden = 0 OR ?)')
    .bind(c.get('member').campaign_id, seesHidden(c))
    .all<{ id: string }>()
  const ids = new Set(results.map((r) => r.id))
  return docs.map((d) => keepPageLinks(d, (id) => ids.has(id)))
}
/** Lower-cased here, because SQLite only knows how for A to Z. */
export const searchable = (title: string, doc: Doc) => `${title}\n${toText(doc).replace(/\s+/g, ' ')}`.toLowerCase()
