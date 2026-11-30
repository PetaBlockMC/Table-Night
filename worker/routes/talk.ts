import { Hono } from 'hono'
import { auth, fail, NOT_VALID, socketAuth, stillIn, type App } from '../http'
import { upload } from '../images'
import { dropPictures } from '../pictureCleanup'

export const talk = new Hono<App>()

/** A picture to be said next, by the one who sent it. */
talk.post('/images', auth, async (c) => {
  const me = c.get('member'),
    chat = c.env.TALK.getByName(me.campaign_id)
  if (!(await chat.isOpen())) fail(409, 'The chat is closed.')
  const p = await upload(c, 'talk')
  const good = await stillIn(c)
  if (!good || !(await chat.hold(me.id, !!me.is_dm, p))) {
    c.executionCtx.waitUntil(dropPictures(c.env, [p.id]))
    if (!good) fail(401, NOT_VALID)
    fail(409, 'The chat is closed.')
  }
  return c.json(p, 201)
})
/** The live chat. After this, everything happens in worker/talk.ts. */
talk.get('/', socketAuth, async (c) => {
  if (c.req.header('Upgrade') !== 'websocket') fail(400, 'This address is only for the live chat.')
  const me = c.get('member')
  const { success } = await c.env.READ_LIMIT.limit({ key: `talk:${me.id}:${me.is_dm}` })
  if (!success) fail(429, 'Too many attempts. Wait a minute and try again.')
  return c.env.TALK.getByName(me.campaign_id).fetch('https://talk/', {
    headers: {
      Upgrade: 'websocket',
      // Header values can't hold every letter, so names are escaped.
      'X-Who': JSON.stringify({
        id: me.id,
        name: me.name,
        dm: !!me.is_dm,
        campaign: me.campaign_id,
        hash: me.token_hash,
      }).replace(/[^\x20-\x7e]/g, (x) => '\\u' + x.charCodeAt(0).toString(16).padStart(4, '0')),
    },
  })
})
