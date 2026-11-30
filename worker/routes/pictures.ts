import { Hono } from 'hono'
import { PICTURE_ID } from '../../shared/richtext'
import { limit, type App } from '../http'

/** Pictures by their unguessable id, with no key: an <img> can't send one. */
export const pictures = new Hono<App>()
pictures.use('*', async (c, next) => {
  await next()
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('X-Robots-Tag', 'noindex')
  c.header('Cache-Control', c.res.ok ? 'private, max-age=3600' : 'no-store')
})
pictures.onError((e, c) => {
  if ('status' in e && e.status === 429) return c.text('Too many requests', 429)
  console.error(JSON.stringify({ message: 'picture failed', error: e.name }))
  return c.text('Something went wrong', 500)
})
pictures.notFound((c) => c.text('Not found', 404))
pictures.get('/i/:id', async (c) => {
  const id = c.req.param('id')
  if (!PICTURE_ID.test(id)) return c.notFound()
  await limit(c, c.env.PICTURE_LIMIT)
  const row = await c.env.DB.prepare('SELECT 1 FROM images WHERE id = ?').bind(id).first()
  const object = row && (await c.env.PICTURES.get(id))
  if (!object) return c.notFound()
  return c.body(object.body, 200, {
    'Content-Type': 'image/webp',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin',
  })
})
