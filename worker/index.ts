import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { cleanup } from './cleanup'
import type { App } from './http'
import { dm } from './routes/dm'
import { member } from './routes/member'
import { open } from './routes/open'

const app = new Hono<App>().basePath('/api')

app.use('*', bodyLimit({ maxSize: 96 * 1024 }))
app.use('*', async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
})
app.onError((e, c) => {
  if (e instanceof HTTPException) return c.json({ error: e.message }, e.status)
  console.error(JSON.stringify({ message: 'unhandled', path: c.req.path, error: String(e) }))
  return c.json({ error: 'Something went wrong. Try again.' }, 500)
})
app.notFound((c) => c.json({ error: 'Not found.' }, 404))

app.route('/', open)
app.route('/', member)
app.route('/dm', dm)

export default {
  fetch: app.fetch,
  scheduled: (_controller, env, ctx) => ctx.waitUntil(cleanup(env)),
} satisfies ExportedHandler<Env>
