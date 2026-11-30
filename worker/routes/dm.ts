import { Hono, type Context } from 'hono'
import { isDate, pretty } from '../../shared/dates'
import { startInYear } from '../../shared/planner'
import { isEmpty, UPDATE_BYTES, type Doc } from '../../shared/richtext'
import { isTheme } from '../../shared/themes'
import type { Prefs } from '../../shared/types'
import { parseDoc, saveDoc } from '../docs'
import {
  addMember,
  auth,
  body,
  dmOnly,
  fail,
  getCampaign,
  hash,
  int,
  nameTaken,
  newToken,
  parsePrefs,
  prose,
  text,
  type App,
} from '../http'
import { upload } from '../images'
import { setAvatar } from '../avatar'
import { bucket, dropPictures } from '../pictureCleanup'
import { notify } from '../notify'
import { tellTalk } from '../talk'

/** The DM's own link only: emailed links never reach these. */
export const dm = new Hono<App>()
dm.use('*', auth, dmOnly)

dm.patch('/campaign', async (c) => {
  const k = await getCampaign(c, c.get('member').campaign_id),
    b = await body(c)
  const name = b.name === undefined ? k.name : text(b.name, 'Campaign name', 60)
  const prefs = b.prefs === undefined ? k.prefs : JSON.stringify(parsePrefs(b.prefs, k.year))
  const info = b.info === undefined ? k.info : prose(b.info, 'Game info', 5000)
  const theme = b.theme === undefined ? k.theme : isTheme(b.theme) ? b.theme : fail(400, 'Choose one of the themes.')
  const open = typeof b.openJoin === 'boolean' ? Number(b.openJoin) : k.open_join
  // With infoBase, save only if the info hasn't changed since it was read.
  const base = typeof b.infoBase === 'string' ? b.infoBase : null
  const r = await c.env.DB.prepare(
    'UPDATE campaigns SET name = ?1, prefs = ?2, open_join = ?3, info = ?4, theme = ?7 WHERE id = ?5 AND (?6 IS NULL OR info = ?6)',
  )
    .bind(name, prefs, open, info, k.id, base, theme)
    .run()
  if (!r.meta.changes) fail(409, 'The game info changed since this was written. Nothing was saved; ask again.')
  return c.json({ ok: true })
})
dm.put('/games/:date', async (c) => {
  const k = await getCampaign(c, c.get('member').campaign_id),
    b = await body(c),
    date = c.req.param('date')
  if (!isDate(date) || !date.startsWith(String(k.year))) return fail(400, `Games must be in ${k.year}.`)
  const time = prose(b.time, 'The time', 5),
    place = prose(b.place, 'The place', 120).replace(/\s+/g, ' '),
    note = prose(b.note, 'The note', 500)
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail(400, 'Enter a valid time.')
  // One game a night at most, so a campaign can never hold more than a year of them.
  await c.env.DB.prepare(
    `INSERT INTO games (id, campaign_id, date, time, place, note) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
    ON CONFLICT (campaign_id, date) DO UPDATE SET time = ?4, place = ?5, note = ?6`,
  )
    .bind(crypto.randomUUID(), k.id, date, time, place, note)
    .run()
  const what = [`Game night: ${pretty(date)}, ${k.year}${time ? ` at ${time}` : ''}`, place && `Where: ${place}`, note]
    .filter(Boolean)
    .join('\n')
  return c.json(b.notify === true ? await notify(c, k.name, `${k.name}: game on ${pretty(date)}`, what, date) : {})
})
dm.delete('/games/:date', async (c) => {
  const k = await getCampaign(c, c.get('member').campaign_id),
    date = c.req.param('date')
  const r = await c.env.DB.prepare('DELETE FROM games WHERE campaign_id = ? AND date = ?').bind(k.id, date).run()
  if (!r.meta.changes) fail(404, 'That game was already removed.')
  return c.json(
    c.req.query('notify') === '1'
      ? await notify(
          c,
          k.name,
          `${k.name}: game on ${pretty(date)} is off`,
          `The game on ${pretty(date)}, ${k.year} has been cancelled.`,
          date,
        )
      : {},
  )
})
/** An update as rich text, or as plain text from the Sage and older open pages. */
async function postContent(c: Context<App>, b: Record<string, unknown>, stored: Doc | null) {
  const title = text(b.title, 'The title', 100)
  if (b.doc === undefined) {
    const message = prose(b.body, 'The update', 5000)
    if (!message) fail(400, 'Write the update first.')
    return { title, text: message, json: null }
  }
  const saved = await saveDoc(c, b.doc, UPDATE_BYTES, stored)
  if (isEmpty(saved.doc)) fail(400, 'Write the update first.')
  return { title, ...saved }
}
const EMAILED = 5000
const inEmail = (s: string) =>
  s.length > EMAILED ? `${s.slice(0, EMAILED).trimEnd()}…\n\nRead the rest on the game page.` : s
dm.post('/posts', async (c) => {
  const k = await getCampaign(c, c.get('member').campaign_id),
    b = await body(c),
    p = await postContent(c, b, null)
  const r = await c.env.DB.prepare(
    'INSERT INTO posts (id, campaign_id, title, body, doc) SELECT ?1, ?2, ?3, ?4, ?5 WHERE (SELECT count(*) FROM posts WHERE campaign_id = ?2) < 500',
  )
    .bind(crypto.randomUUID(), k.id, p.title, p.text, p.json)
    .run()
  if (!r.meta.changes) fail(409, 'That is too many updates. Delete some old ones first.')
  return c.json(
    b.notify === true ? await notify(c, k.name, `${k.name}: ${p.title}`, `${p.title}\n\n${inEmail(p.text)}`) : {},
    201,
  )
})
dm.put('/posts/:id', async (c) => {
  const b = await body(c),
    where = [c.req.param('id'), c.get('member').campaign_id]
  const old = await c.env.DB.prepare('SELECT doc FROM posts WHERE id = ? AND campaign_id = ?')
    .bind(...where)
    .first<{ doc: string | null }>()
  if (!old) return fail(404, 'That update was already removed.')
  const p = await postContent(c, b, parseDoc(old.doc))
  if (p.json !== null && !int(b.version, 1, Number.MAX_SAFE_INTEGER)) fail(400, 'That request could not be read.')
  // Text alone can't say which version it was based on, so it may only replace text.
  const r = await c.env.DB.prepare(
    `UPDATE posts SET title = ?3, body = ?4, doc = ?5, version = version + 1
      WHERE id = ?1 AND campaign_id = ?2 AND CASE WHEN ?5 IS NULL THEN doc IS NULL ELSE version = ?6 END`,
  )
    .bind(...where, p.title, p.text, p.json, p.json === null ? null : b.version)
    .run()
  if (!r.meta.changes)
    fail(409, 'This update changed since you opened it. Nothing was saved. Copy your writing, then reload the page.')
  return c.json({})
})
dm.delete('/posts/:id', async (c) => {
  const r = await c.env.DB.prepare('DELETE FROM posts WHERE id = ? AND campaign_id = ?')
    .bind(c.req.param('id'), c.get('member').campaign_id)
    .run()
  if (!r.meta.changes) fail(404, 'That update was already removed.')
  return c.json({})
})
dm.post('/images', async (c) => c.json(await upload(c), 201))
dm.post('/join-code', async (c) => {
  await c.env.DB.prepare('UPDATE campaigns SET join_code = ? WHERE id = ?')
    .bind(newToken(), c.get('member').campaign_id)
    .run()
  return c.json({ ok: true })
})
dm.post('/members', async (c) => {
  const name = text((await body(c)).name, 'Player name', 30)
  return c.json({ token: await addMember(c, c.get('member').campaign_id, name, null) }, 201)
})
dm.post('/members/:id/link', async (c) => {
  const token = newToken(),
    fresh = await hash(token),
    id = c.req.param('id')
  // A new link shuts out every old one, including those in emails. The address goes too: whoever had the old link
  // may have put in their own, and it would let them back in. All at once, or not at all.
  const sweep = (table: 'email_links' | 'subscribers' | 'new_addresses') =>
    c.env.DB.prepare(
      `DELETE FROM ${table} WHERE member_id = ?1 AND EXISTS (SELECT 1 FROM members WHERE id = ?1 AND token_hash = ?2)`,
    ).bind(id, fresh)
  const [r] = await c.env.DB.batch([
    c.env.DB.prepare('UPDATE members SET token_hash = ? WHERE id = ? AND campaign_id = ?').bind(
      fresh,
      id,
      c.get('member').campaign_id,
    ),
    sweep('email_links'),
    sweep('subscribers'),
    sweep('new_addresses'),
  ])
  if (!r!.meta.changes) fail(404, 'That player is no longer in the party.')
  await tellTalk(c.env, c.get('member').campaign_id, (t) => t.expel(id, false))
  return c.json({ token })
})
dm.patch('/members/:id', async (c) => {
  const name = text((await body(c)).name, 'The name', 30)
  try {
    const r = await c.env.DB.prepare('UPDATE members SET name = ? WHERE id = ? AND campaign_id = ?')
      .bind(name, c.req.param('id'), c.get('member').campaign_id)
      .run()
    if (!r.meta.changes) fail(404, 'That player is no longer in the party.')
  } catch (e) {
    if (nameTaken(e)) fail(409, 'Someone in this party already uses that name.')
    throw e
  }
  const id = c.req.param('id')
  await tellTalk(c.env, c.get('member').campaign_id, (t) => t.rename(id, name))
  return c.json({ ok: true })
})
dm.delete('/members/:id/avatar', async (c) => {
  if (!(await setAvatar(c, c.req.param('id'), null))) fail(404, 'That player is no longer in the party.')
  return c.json({ ok: true })
})
dm.delete('/members/:id', async (c) => {
  // Gone with them, if they are in the party at all.
  const gone = await c.env.DB.prepare('SELECT avatar FROM members WHERE id = ? AND campaign_id = ? AND is_dm = 0')
    .bind(c.req.param('id'), c.get('member').campaign_id)
    .first<{ avatar: string | null }>()
  // Their answers, email address and emailed links go with them (ON DELETE CASCADE).
  const r = await c.env.DB.prepare('DELETE FROM members WHERE id = ? AND campaign_id = ? AND is_dm = 0')
    .bind(c.req.param('id'), c.get('member').campaign_id)
    .run()
  if (!r.meta.changes) fail(404, 'That player is no longer in the party.')
  const id = c.req.param('id')
  await tellTalk(c.env, c.get('member').campaign_id, (t) => t.expel(id, true))
  // The nightly job finishes this if it fails.
  if (gone?.avatar) c.executionCtx.waitUntil(dropPictures(c.env, [gone.avatar]).catch(() => {}))
  return c.json({ ok: true })
})
/** Moves the whole party to another year. Nothing is deleted, so moving back shows the old year again. */
dm.post('/year', async (c) => {
  const k = await getCampaign(c, c.get('member').campaign_id),
    { year } = await body(c),
    now = new Date().getUTCFullYear()
  // One spare year either side, because the visitor's own date can differ from UTC.
  if (!int(year, now - 1, now + 2)) return fail(400, 'Choose this year or next year.')
  const prefs = JSON.parse(k.prefs) as Prefs
  await c.env.DB.prepare('UPDATE campaigns SET year = ?, prefs = ? WHERE id = ?')
    .bind(year, JSON.stringify({ ...prefs, startDate: startInYear(prefs, year) }), k.id)
    .run()
  return c.json({ ok: true })
})
dm.delete('/campaign', async (c) => {
  const id = c.get('member').campaign_id
  const { results } = await c.env.DB.prepare('SELECT id FROM images WHERE campaign_id = ?')
    .bind(id)
    .all<{ id: string }>()
  await c.env.DB.prepare('DELETE FROM campaigns WHERE id = ?').bind(id).run()
  await tellTalk(c.env, id, (t) => t.erase())
  // The nightly job finishes this if it fails.
  c.executionCtx.waitUntil(
    bucket
      .remove(
        c.env,
        results.map((r) => r.id),
      )
      .catch(() => console.error(JSON.stringify({ message: 'campaign pictures left for the nightly job' }))),
  )
  return c.json({ ok: true })
})
