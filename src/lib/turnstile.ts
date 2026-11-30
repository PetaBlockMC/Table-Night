/** Public by design, and set in .env.production. Development uses Cloudflare's always-passes test key. */
export const TURNSTILE_SITEKEY = import.meta.env.DEV
  ? '1x00000000000000000000AA'
  : import.meta.env.VITE_TURNSTILE_SITEKEY
