import { env } from 'cloudflare:test'

const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
export const stream = (b: Uint8Array) => new Response(b as BodyInit).body!
/** A real picture, made by the offline Images binding. */
export async function sample(
  format: 'image/png' | 'image/jpeg' | 'image/webp',
  width = 40,
  height = 20,
): Promise<Uint8Array> {
  const dot = Uint8Array.from(atob(DOT), (c) => c.charCodeAt(0))
  const r = await env.IMAGES.input(stream(dot)).transform({ width, height, fit: 'squeeze' }).output({ format })
  return new Uint8Array(await r.response().arrayBuffer())
}
export const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
export const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}
const be = (n: number) => Uint8Array.of(n >>> 24, n >>> 16, n >>> 8, n)
const le = (n: number) => Uint8Array.of(n, n >>> 8, n >>> 16, n >>> 24)
/** The same PNG, marked as animated. */
export const animatedPng = (png: Uint8Array) =>
  join(png.slice(0, 33), be(8), ascii('acTL'), be(2), be(0), be(0), png.slice(33))
export const chunk = (name: string, data: Uint8Array) =>
  join(ascii(name), le(data.length), data, new Uint8Array(data.length % 2))
export const webp = (...chunks: Uint8Array[]) => {
  const body = join(ascii('WEBP'), ...chunks)
  return join(ascii('RIFF'), le(body.length), body)
}
export const vp8x = (flags: number) => chunk('VP8X', Uint8Array.of(flags, 0, 0, 0, 39, 0, 0, 19, 0, 0))
/** Adds a chunk to the end of a real WebP. */
export const withChunk = (w: Uint8Array, name: string) => webp(w.slice(12), chunk(name, ascii('secret')))
