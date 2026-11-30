/** Public by design. Development uses Cloudflare's always-passes test key. */
export const TURNSTILE_SITEKEY = import.meta.env.DEV ? '1x00000000000000000000AA' : '0x4AAAAAAGZANpdMedst8ugI'
