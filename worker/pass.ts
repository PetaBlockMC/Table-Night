import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { App } from './http'

/** How long a pass to see a campaign's pictures lasts. */
export const PASS_SECONDS = 3600
const nameOf = (campaign: string) => `pictures_${campaign}`
const bytes = (s: string) => new TextEncoder().encode(s)
const key = (secret: string) =>
  crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])

/** A signed cookie, as an <img> can't send a key. It says which campaign, never who. */
export async function givePass(c: Context<App>, campaign: string): Promise<void> {
  if (!c.env.PICTURE_SECRET) {
    console.error(JSON.stringify({ message: 'PICTURE_SECRET is not set, so no pictures can be seen' }))
    return
  }
  const expiry = Math.floor(Date.now() / 1000) + PASS_SECONDS
  const sig = await crypto.subtle.sign('HMAC', await key(c.env.PICTURE_SECRET), bytes(`${campaign}.${expiry}`))
  const text = btoa(String.fromCharCode(...new Uint8Array(sig)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace('=', '')
  setCookie(c, nameOf(campaign), `${expiry}.${text}`, {
    path: '/i/',
    maxAge: PASS_SECONDS,
    httpOnly: true,
    sameSite: 'Strict',
    secure: new URL(c.req.url).protocol === 'https:',
  })
}

export async function hasPass(c: Context<App>, campaign: string): Promise<boolean> {
  const [, expiry, text] = getCookie(c, nameOf(campaign))?.match(/^(\d{1,12})\.([\w-]{43})$/) ?? []
  if (!c.env.PICTURE_SECRET || !expiry || !text || Number(expiry) * 1000 <= Date.now()) return false
  const sig = Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/') + '='), (x) => x.charCodeAt(0))
  return crypto.subtle.verify('HMAC', await key(c.env.PICTURE_SECRET), sig, bytes(`${campaign}.${expiry}`))
}
