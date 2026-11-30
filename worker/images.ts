import type { Context } from 'hono'
import { MAX_SIDE } from '../shared/richtext'
import { fail, human, limit, newToken, type App } from './http'
import { ALL_PICTURES, ALL_TALK_PICTURES, LIMITS, refund, spend, type Charge } from './quota'

const MB = 1024 * 1024
export const PICTURE_LIMITS = {
  upload: 10 * MB,
  stored: 1.5 * MB,
  perCampaign: 200 * MB,
  perSite: 9 * 1024 * MB,
  minSide: 16,
  maxSide: 8000,
  pixels: 40_000_000,
}
type PictureType = 'image/jpeg' | 'image/png' | 'image/webp'

const at = (b: Uint8Array, i: number, s: string) => [...s].every((c, j) => b[i + j] === c.charCodeAt(0))
/** What the bytes are, whatever the file was called. */
export function sniff(b: Uint8Array): PictureType | null {
  if (at(b, 0, '\xff\xd8\xff')) return 'image/jpeg'
  if (at(b, 0, '\x89PNG\r\n\x1a\n')) return 'image/png'
  if (at(b, 0, 'RIFF') && at(b, 8, 'WEBP')) return 'image/webp'
  return null
}
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
interface Chunk {
  name: string
  /** Its header, data and padding. */
  bytes: Uint8Array
}
/** A WebP's chunks, or null if it isn't laid out properly. */
function webpChunks(b: Uint8Array): Chunk[] | null {
  if (sniff(b) !== 'image/webp' || view(b).getUint32(4, true) + 8 !== b.length) return null
  const chunks: Chunk[] = []
  let i = 12
  while (i + 8 <= b.length) {
    const size = view(b).getUint32(i + 4, true),
      end = i + 8 + size + (size % 2)
    chunks.push({ name: String.fromCharCode(...b.subarray(i, i + 4)), bytes: b.subarray(i, end) })
    i = end
  }
  return i === b.length ? chunks : null
}
export function isAnimated(b: Uint8Array): boolean {
  if (sniff(b) === 'image/webp')
    return (
      (at(b, 12, 'VP8X') && !!(b[20]! & 2)) || !!webpChunks(b)?.some(({ name }) => name === 'ANIM' || name === 'ANMF')
    )
  if (sniff(b) !== 'image/png') return false
  // acTL must come before the picture data.
  for (let i = 8; i + 8 <= b.length && !at(b, i + 4, 'IDAT'); i += 12 + view(b).getUint32(i))
    if (at(b, i + 4, 'acTL')) return true
  return false
}
// The picture itself: its header, colour profile, transparency and pixels.
const DRAWN = ['VP8X', 'ICCP', 'ALPH', 'VP8 ', 'VP8L']
/** A still WebP without where or when a photo was taken, which Cloudflare Images keeps. null if it can't be read. */
export function bare(webp: Uint8Array): Uint8Array | null {
  const chunks = webpChunks(webp)?.filter((c) => DRAWN.includes(c.name))
  if (!chunks?.length) return null
  const out = new Uint8Array(12 + chunks.reduce((n, c) => n + c.bytes.length, 0))
  out.set(webp.subarray(0, 12))
  view(out).setUint32(4, out.length - 8, true)
  let i = 12
  for (const { name, bytes } of chunks) {
    out.set(bytes, i)
    // Its flags promise only what is left: a colour profile and transparency.
    if (name === 'VP8X') out[i + 8]! &= 0x30
    i += bytes.length
  }
  return out
}

const stream = (b: Uint8Array) => new Response(b as BodyInit).body!
// An object so tests can watch it.
export const imager = {
  async info(env: Env, b: Uint8Array): Promise<{ format: string; width: number; height: number }> {
    const i = await env.IMAGES.info(stream(b))
    return 'width' in i ? i : { format: i.format, width: 0, height: 0 }
  },
  async encode(env: Env, b: Uint8Array, quality: 82 | 60, square?: number): Promise<Uint8Array> {
    const r = await env.IMAGES.input(stream(b))
      .transform(
        square
          ? { width: square, height: square, fit: 'cover' }
          : { width: MAX_SIDE, height: MAX_SIDE, fit: 'scale-down' },
      )
      .output({ format: 'image/webp', quality, anim: false })
    return new Uint8Array(await r.response().arrayBuffer())
  },
}

const TOO_BIG = 'Pictures can be at most 10 MB.',
  BAD_TYPE = 'Use a still JPEG, PNG or WebP picture.',
  UNREADABLE = 'This picture could not be read. Try saving it again, or use another.'
/** Reads the upload, giving up as soon as it is too long. */
async function read(c: Context<App>): Promise<Uint8Array> {
  if (Number(c.req.header('Content-Length') ?? 0) > PICTURE_LIMITS.upload) fail(413, TOO_BIG)
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of c.req.raw.body ?? []) {
    size += part.length
    if (size > PICTURE_LIMITS.upload) fail(413, TOO_BIG)
    parts.push(part)
  }
  const out = new Uint8Array(size)
  let i = 0
  for (const p of parts) {
    out.set(p, i)
    i += p.length
  }
  return out
}
async function attempt<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    // Codes only: messages may quote the file.
    console.error(
      JSON.stringify({
        message: `picture ${what} failed`,
        code: e instanceof Error && 'code' in e ? e.code : 'unknown',
      }),
    )
    return fail(415, UNREADABLE)
  }
}
async function checkRoom(c: Context<App>, campaign: string) {
  const r = await c.env.DB.prepare(
    'SELECT coalesce(sum(bytes), 0) AS site, coalesce(sum(CASE WHEN campaign_id = ? THEN bytes END), 0) AS mine FROM images',
  )
    .bind(campaign)
    .first<{ site: number; mine: number }>()
  if (r!.mine >= PICTURE_LIMITS.perCampaign)
    fail(507, 'This campaign has no room for more pictures. Remove some; unused ones are deleted after a week.')
  if (r!.site >= PICTURE_LIMITS.perSite) fail(507, 'Table Night has no room for more pictures right now.')
}
async function check(c: Context<App>, b: Uint8Array) {
  const type = sniff(b)
  if (!type || isAnimated(b)) fail(415, BAD_TYPE)
  const { format, width, height } = await attempt('info', () => imager.info(c.env, b))
  if (format !== type) fail(415, BAD_TYPE)
  const L = PICTURE_LIMITS
  if (Math.min(width, height) < L.minSide || Math.max(width, height) > L.maxSide || width * height > L.pixels)
    fail(400, 'Pictures must be between 16 and 8,000 pixels a side, and at most 40 megapixels.')
}

const badOutput = (): never => {
  throw new Error('picture output failed its check')
}
export type PictureKind = 'page' | 'talk' | 'avatar'
const AVATAR = 128
/** Takes a picture from the request. Only the re-encoded picture is ever stored. */
export async function upload(
  c: Context<App>,
  kind: PictureKind = 'page',
): Promise<{ id: string; width: number; height: number }> {
  const { id: member, campaign_id: campaign } = c.get('member')
  await limit(c, c.env.READ_LIMIT)
  // Anyone in the party may send these, so a bot could too.
  if (kind !== 'page') await human(c, c.req.header('X-Turnstile'), 'picture')
  const original = await read(c)
  const site = { scope: ALL_PICTURES, max: LIMITS.picturesPerSite },
    shared = { scope: ALL_TALK_PICTURES, max: LIMITS.talkPicturesPerSite },
    charges: Charge[] = {
      page: [{ scope: `picture:${campaign}`, max: LIMITS.picturesPerCampaign }, site],
      talk: [
        { scope: `talk-picture:${member}`, max: LIMITS.talkPicturesPerPerson },
        { scope: `talk-picture:${campaign}`, max: LIMITS.talkPicturesPerCampaign },
        shared,
        site,
      ],
      avatar: [
        { scope: `avatar:${member}`, max: LIMITS.avatarsPerPerson },
        { scope: `avatar:${campaign}`, max: LIMITS.avatarsPerCampaign },
        shared,
        site,
      ],
    }[kind]
  const full = await spend(c, charges)
  if (full)
    fail(
      429,
      full === ALL_PICTURES || full === ALL_TALK_PICTURES
        ? 'Table Night has taken all the pictures it can today. Try again tomorrow.'
        : `That is ${charges.find((x) => x.scope === full)!.max} pictures today. Try again tomorrow.`,
    )
  try {
    await checkRoom(c, campaign)
    await check(c, original)
  } catch (e) {
    await refund(c, charges)
    throw e
  }
  // From here on it counts: each re-encode uses the monthly allowance.
  const encode = async (quality: 82 | 60) =>
    bare(
      await attempt('encode', () => imager.encode(c.env, original, quality, kind === 'avatar' ? AVATAR : undefined)),
    ) ?? badOutput()
  let out = await encode(82)
  if (out.length > PICTURE_LIMITS.stored) out = await encode(60)
  if (out.length > PICTURE_LIMITS.stored) fail(400, 'This picture is too detailed. Use a smaller version.')
  const { format, width, height } = await attempt('info', () => imager.info(c.env, out))
  if (format !== 'image/webp' || Math.max(width, height) > MAX_SIDE) badOutput()
  const id = newToken()
  await c.env.PICTURES.put(id, out)
  await c.env.DB.prepare('INSERT INTO images (id, campaign_id, width, height, bytes, kind) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, campaign, width, height, out.length, kind)
    .run()
  return { id, width, height }
}
