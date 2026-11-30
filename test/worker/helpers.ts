import {
  applyD1Migrations,
  createExecutionContext,
  createScheduledController,
  env,
  SELF,
  waitOnExecutionContext,
} from 'cloudflare:test'
import { beforeAll, beforeEach, vi } from 'vitest'
import { hash, newToken } from '../../worker/http'
import worker from '../../worker/index'
import { mailer, type Mail } from '../../worker/mail'

export const DB = env.DB
export const call = async (method: string, path: string, token?: string, body?: unknown) => {
  const r = await SELF.fetch('http://x/api' + path, {
    method,
    headers: { ...(token && { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: r.status, data: (await r.json()) as any }
}
export const prefs = { cadence: 'weekly', startDate: '2027-01-08', startFlex: 3, weekdays: [5], minPlayers: 0 }
export const create = async (): Promise<string> =>
  (
    await call('POST', '/campaigns', undefined, {
      name: 'Strahd',
      dmName: 'Dee',
      year: 2027,
      prefs,
      turnstile: 'create',
    })
  ).data.token
export const add = async (gm: string, name: string): Promise<string> =>
  (await call('POST', '/dm/members', gm, { name })).data.token
export const state = async (t: string) => (await call('GET', '/state', t)).data
/** A link like those sent in emails. */
export async function emailLink(t: string): Promise<string> {
  const token = newToken()
  await DB.prepare("INSERT INTO email_links VALUES (?, ?, datetime('now', '+1 day'))")
    .bind(await hash(token), (await state(t)).me.id)
    .run()
  return token
}
export const sent: Mail[] = []
export const subscribe = async (t: string, email: string) => {
  const n = sent.length
  await call('POST', '/subscribe', t, { email, turnstile: 'subscribe' })
  await call('POST', '/confirm', undefined, { key: sent[n]!.text.match(/confirm\/([\w-]{32})/)![1] })
}
export const cron = async () => {
  const ctx = createExecutionContext()
  await (worker as any).scheduled(createScheduledController(), env, ctx)
  await waitOnExecutionContext(ctx)
}
export function setup() {
  beforeAll(() => applyD1Migrations(DB, env.TEST_MIGRATIONS))
  beforeEach(async () => {
    vi.restoreAllMocks()
    sent.length = 0
    vi.spyOn(mailer, 'send').mockImplementation(async (_e, m) => void sent.push(m))
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) =>
      Response.json({ success: true, hostname: 'good.test', action: (init?.body as URLSearchParams).get('response') }),
    )
    await DB.prepare('DELETE FROM chat_usage').run()
  })
}
export const doc = (...content: object[]) => ({ type: 'doc', content })
export const para = (text: string, ...marks: object[]) => ({
  type: 'paragraph',
  content: [{ type: 'text', text, ...(marks.length && { marks }) }],
})
