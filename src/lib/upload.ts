import { ApiError } from './api'

export const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export interface Uploaded {
  id: string
  width: number
  height: number
}
/** Why a file can't be sent, or ''. The server checks properly. */
export const refuse = (f: File): string =>
  !PICTURE_TYPES.includes(f.type)
    ? 'Use a JPEG, PNG or WebP picture.'
    : f.size > 10 * 1024 * 1024
      ? 'Pictures can be at most 10 MB.'
      : ''
/** XMLHttpRequest, because fetch can't report progress. */
export const uploadPicture = (
  file: File,
  token: string,
  onProgress: (share: number) => void,
  { to = 'POST /dm/images', check = '', signal }: { to?: string; check?: string; signal?: AbortSignal } = {},
): Promise<Uploaded> =>
  new Promise((resolve, reject) => {
    const x = new XMLHttpRequest()
    const [method, path] = to.split(' ') as [string, string]
    x.open(method, `/api${path}`)
    x.responseType = 'json'
    x.setRequestHeader('Authorization', `Bearer ${token}`)
    if (check) x.setRequestHeader('X-Turnstile', check)
    x.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total)
    }
    x.timeout = 120_000
    x.ontimeout = x.onabort = () => reject(new ApiError('That took too long. Try again.', 0))
    signal?.addEventListener('abort', () => x.abort())
    x.onerror = () => reject(new ApiError('Could not reach the server. Check your connection.', 0))
    x.onload = () => {
      const r = x.response as (Uploaded & { error?: string }) | null
      if (x.status < 300 && r) resolve({ id: r.id, width: r.width, height: r.height })
      else reject(new ApiError(r?.error ?? 'Something went wrong. Try again.', x.status))
    }
    x.send(file)
  })
