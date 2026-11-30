import { Hono } from 'hono'
import { fail, socketAuth, type App } from '../http'

/** The live chat. After this, everything happens in worker/talk.ts. */
export const talk = new Hono<App>()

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
