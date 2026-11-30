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
export const uploadPicture = (file: File, token: string, onProgress: (share: number) => void): Promise<Uploaded> =>
  new Promise((resolve, reject) => {
    const x = new XMLHttpRequest()
    x.open('POST', '/api/dm/images')
    x.responseType = 'json'
    x.setRequestHeader('Authorization', `Bearer ${token}`)
    x.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total)
    }
    x.onerror = () => reject(new ApiError('Could not reach the server. Check your connection.', 0))
    x.onload = () => {
      const r = x.response as (Uploaded & { error?: string }) | null
      if (x.status === 201 && r) resolve({ id: r.id, width: r.width, height: r.height })
      else reject(new ApiError(r?.error ?? 'Something went wrong. Try again.', x.status))
    }
    x.send(file)
  })
