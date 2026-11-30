/** Cloudflare's published always-passes secret. Its replies carry no action, so only it skips that check. */
const TEST_SECRET = '1x0000000000000000000000000000000AA'

interface Verdict {
  success?: boolean
  action?: string
  hostname?: string
  'error-codes'?: string[]
}

/** Fails closed. The visitor's IP is deliberately not sent. */
export async function verifyTurnstile(env: Env, token: unknown, action: string): Promise<boolean> {
  // Read as plain strings: wrangler types narrows vars to their literal production values.
  const hostnames: string = env.TURNSTILE_HOSTNAMES,
    secret: string = env.TURNSTILE_SECRET
  const allowed = new Set(
    hostnames
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean),
  )
  if (!secret || !allowed.size || typeof token !== 'string' || !token || token.length > 2048) return false
  let v: Verdict
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({ secret, response: token }),
    })
    if (!r.ok) throw new Error(`siteverify ${r.status}`)
    v = await r.json<Verdict>()
  } catch (e) {
    console.error(JSON.stringify({ message: 'turnstile unavailable', error: String(e) }))
    return false
  }
  return (
    v.success === true && !!v.hostname && allowed.has(v.hostname) && (secret === TEST_SECRET || v.action === action)
  )
}
