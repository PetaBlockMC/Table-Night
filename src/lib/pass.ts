import { api } from './api'

const EVERY = 45 * 60_000
let token: string | null = null
let renewing: Promise<boolean> | null = null

/** Pictures need a pass, which lasts an hour. Any answer from the server brings one; false if none came. */
export function renewPass(): Promise<boolean> {
  if (token === null) return Promise.resolve(false)
  if (renewing) return renewing
  const mine: Promise<boolean> = api('GET', '/pass', token)
    .then(
      () => true,
      () => false,
    )
    .finally(() => {
      if (renewing === mine) renewing = null
    })
  return (renewing = mine)
}

/** Keeps the pass fresh while a campaign is open. Call the result when it closes. */
export function startPass(key: string): () => void {
  token = key
  renewing = null
  const timer = setInterval(() => void renewPass(), EVERY)
  return () => {
    clearInterval(timer)
    if (token === key) token = null
  }
}
