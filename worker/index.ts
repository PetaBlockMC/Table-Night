import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { cleanup } from './cleanup'
import type { App } from './http'
import { dm } from './routes/dm'
import { member } from './routes/member'
import { pictures } from './routes/pictures'
import { talk } from './routes/talk'
import { recover } from './routes/recover'
import { open } from './routes/open'
import { wiki, wikiDm } from './routes/wiki'

const app = new Hono<App>().basePath('/api')

const small = bodyLimit({ maxSize: 96 * 1024 })
// Uploads check their own, larger, size as they are read.
const UPLOADS = ['POST /api/dm/images', 'POST /api/talk/images', 'PUT /api/avatar']
const isUpload = (c: Context) => UPLOADS.includes(`${c.req.method} ${c.req.path}`)
app.use('*', (c, next) => (isUpload(c) ? next() : small(c, next)))
// Read in full before the key is checked, so a request can't be held open until after its key is replaced.
app.use('*', async (c, next) => {
  if (!['GET', 'HEAD'].includes(c.req.method) && !isUpload(c)) await c.req.text()
  await next()
})
app.use('*', async (c, next) => {
  await next()
  if (c.res.status === 101) return // A WebSocket's answer can't be changed.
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
app.route('/recover', recover)
app.route('/talk', talk)
app.route('/wiki', wiki)
app.route('/dm', dm)
app.route('/dm/wiki', wikiDm)

export { TableTalk } from './talk'
export default {
  fetch: (request, env, ctx) =>
    (new URL(request.url).pathname.startsWith('/i/') ? pictures : app).fetch(request, env, ctx),
  scheduled: (_controller, env, ctx) => ctx.waitUntil(cleanup(env)),
} satisfies ExportedHandler<Env>
