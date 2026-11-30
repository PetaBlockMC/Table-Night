import { tellTalk } from './talk'
import { dropUnused, markUsed } from './pictureCleanup'

/** Runs nightly. Deletes what is no longer needed, so nothing has to scan for it while someone waits. */
export async function cleanup(env: Env, now = new Date()) {
  const old = now.getUTCFullYear() - 1
  const { results: ended } = await env.DB.prepare('SELECT id FROM campaigns WHERE year < ?')
    .bind(old)
    .all<{ id: string }>()
  // One whose chat couldn't be erased is kept, and tried again tomorrow.
  const kept: string[] = []
  for (const { id } of ended) if (!(await tellTalk(env, id, (t) => t.erase()))) kept.push(id)
  await env.DB.batch([
    env.DB.prepare("DELETE FROM subscribers WHERE active = 0 AND confirm_expires <= datetime('now')"),
    env.DB.prepare("DELETE FROM new_addresses WHERE expires <= datetime('now')"),
    env.DB.prepare("DELETE FROM email_links WHERE expires <= datetime('now')"),
    env.DB.prepare("DELETE FROM recoveries WHERE expires <= datetime('now')"),
    env.DB.prepare('DELETE FROM chat_usage WHERE day < ?').bind(now.toISOString().slice(0, 10)),
    // A full year after a campaign's year ends. Everything inside it goes too (ON DELETE CASCADE).
    env.DB.prepare('DELETE FROM campaigns WHERE year < ? AND id NOT IN (SELECT value FROM json_each(?))').bind(
      old,
      JSON.stringify(kept),
    ),
  ])
  // Kept apart, so trouble here can't stop the rest.
  if (await markUsed(env)) await dropUnused(env, now)
  else console.error(JSON.stringify({ message: 'picture cleanup skipped: a document could not be read' }))
}
