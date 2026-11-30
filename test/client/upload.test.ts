import { afterEach, expect, it, vi } from 'vitest'
import { uploadPicture } from '../../src/lib/upload'

class Xhr {
  static last: Xhr
  upload: { onprogress?: (e: object) => void } = {}
  status = 0
  response: unknown = null
  responseType = ''
  headers: Record<string, string> = {}
  opened: unknown[] = []
  sent: unknown
  onload?: () => void
  onerror?: () => void
  constructor() {
    Xhr.last = this
  }
  open(...a: unknown[]) {
    this.opened = a
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v
  }
  send(b: unknown) {
    this.sent = b
  }
  abort() {}
}
afterEach(() => vi.unstubAllGlobals())
const start = () => {
  vi.stubGlobal('XMLHttpRequest', Xhr)
  const seen: number[] = [],
    file = new File(['x'], 'a.png', { type: 'image/png' })
  return { p: uploadPicture(file, 'tok', (n) => seen.push(n)), seen, file, x: Xhr.last }
}
it('sends the file with the key in a header, and reports progress', async () => {
  const { p, seen, file, x } = start()
  expect(x.opened).toEqual(['POST', '/api/dm/images'])
  expect(x.headers.Authorization).toBe('Bearer tok')
  expect(x.sent).toBe(file)
  x.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 4 })
  expect(seen).toEqual([0.25])
  x.status = 201
  x.response = { id: 'i', width: 1, height: 2 }
  x.onload!()
  expect(await p).toEqual({ id: 'i', width: 1, height: 2 })
})
it('passes on the reason it failed', async () => {
  const a = start()
  a.x.status = 415
  a.x.response = { error: 'Use a still picture.' }
  a.x.onload!()
  await expect(a.p).rejects.toThrow('Use a still picture.')
  const b = start()
  b.x.onerror!()
  await expect(b.p).rejects.toThrow('Could not reach the server')
  const c = start()
  c.x.status = 502
  c.x.onload!()
  await expect(c.p).rejects.toThrow('Something went wrong. Try again.')
})
