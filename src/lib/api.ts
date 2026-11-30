export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

/** Keys travel in the Authorization header only. They live after the # in the address, which browsers never send. */
export async function api<T>(
  method: string,
  path: string,
  token?: string,
  body?: unknown,
  keepalive = false,
): Promise<T> {
  let r: Response
  try {
    r = await fetch('/api' + path, {
      method,
      keepalive,
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError('Could not reach the server. Check your connection.', 0)
  }
  const data = (await r.json().catch(() => ({}))) as T & { error?: string }
  if (!r.ok) throw new ApiError(data.error ?? 'Something went wrong. Try again.', r.status)
  return data
}
export const linkFor = (kind: 'join' | 'me', token: string) => `${location.origin}/#/${kind}/${token}`
export const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.')
