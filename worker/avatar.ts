import type { Context } from 'hono'
import type { App } from './http'
import { dropPictures } from './pictureCleanup'
import { tellTalk } from './talk'

/** Changes or removes an avatar, and deletes the one before. False if there is no such player, or their link has changed. */
export async function setAvatar(c: Context<App>, member: string, avatar: string | null, link: string | null = null) {
  const campaign = c.get('member').campaign_id
  const [was, done] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT avatar FROM members WHERE id = ?').bind(member),
    c.env.DB.prepare(
      'UPDATE members SET avatar = ?3 WHERE id = ?1 AND campaign_id = ?2 AND (?4 IS NULL OR token_hash = ?4)',
    ).bind(member, campaign, avatar, link),
  ])
  if (!done!.meta.changes) return false
  const old = (was!.results[0] as { avatar: string | null }).avatar
  // Nothing changed, so nobody needs telling.
  if (old === avatar) return true
  c.executionCtx.waitUntil(
    Promise.all([
      old && dropPictures(c.env, [old]).catch(() => console.error(JSON.stringify({ message: 'old avatar left' }))),
      tellTalk(c.env, campaign, (t) => t.party()),
    ]),
  )
  return true
}
