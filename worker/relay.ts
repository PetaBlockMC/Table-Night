import type { Relay } from '../shared/talk'

/** Cloudflare's TURN service, which carries voice between browsers that never see each other's addresses. */
const API = 'https://rtc.live.cloudflare.com/v1/turn/keys'
/** Seconds. A page in voice for longer joins again by itself. */
const LASTS = 8 * 3600

export const canCall = (env: Env): boolean => !!(env.TURN_KEY_ID && env.TURN_KEY_TOKEN)
async function ask(env: Env, path: string, body?: object): Promise<Response> {
  const r = await fetch(`${API}/${encodeURIComponent(env.TURN_KEY_ID)}/credentials/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.TURN_KEY_TOKEN}`, 'Content-Type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!r.ok) throw new Error(`relay answered ${r.status}`)
  return r
}
/** A pass to the relay for one person. */
export async function relayPass(env: Env): Promise<Relay> {
  const r = await ask(env, 'generate-ice-servers', { ttl: LASTS }),
    { iceServers } = (await r.json()) as { iceServers?: Partial<Relay>[] },
    s = iceServers?.find((x) => x.username && x.credential)
  // Browsers refuse port 53, and a few ways in are enough: each is tried for every connection.
  const urls = s?.urls?.filter((u) => /^turn:.+:3478\?|^turns:.+:443\?/.test(u)) ?? []
  if (!s || !urls.length) throw new Error('relay gave no pass')
  return { urls, username: s.username!, credential: s.credential! }
}
/** Ends a pass early. It would end by itself, so trouble is only logged. */
export async function endPass(env: Env, username: string) {
  try {
    await ask(env, `${encodeURIComponent(username)}/revoke`)
  } catch (e) {
    console.error(JSON.stringify({ message: 'relay pass not ended', error: String(e) }))
  }
}
/** A connection description without any address but the relay's. */
export function relayOnly(sdp: string): string {
  return sdp
    .split(/\r?\n|\r/)
    .flatMap((l) => {
      if (!/^a=(remote-)?candidate/i.test(l))
        return l
          .replace(/^(o=.* IN IP)[46] .*$/, '$14 127.0.0.1')
          .replace(/^((?:c=|a=rtcp:\d+ )IN IP)[46] .*$/, '$14 0.0.0.0')
      // foundation, component, transport, priority, address, port, "typ", kind
      const m = /^(a=candidate:\S+ \d+ \S+ \d+ \S+ \d+ typ relay)(?: raddr \S+ rport \d+)?((?: \S+ \S+)*)$/.exec(l)
      return m ? [`${m[1]} raddr 0.0.0.0 rport 9${m[2]!.replace(/ raddr \S+/g, '')}`] : []
    })
    .join('\r\n')
}
