import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig(async () => ({
  plugins: [cloudflareTest({
    remoteBindings: false,
    wrangler: { configPath: './wrangler.jsonc' },
    miniflare: {
      bindings: { TURNSTILE_SECRET: 'test-only', TURNSTILE_HOSTNAMES: 'good.test', PUBLIC_URL: 'https://good.test', TEST_MIGRATIONS: await readD1Migrations('./migrations') },
      ratelimits: { CHAT_LIMIT: { namespace_id: '71002', simple: { limit: 1000, period: 60 } }, CREATE_LIMIT: { namespace_id: "71001", simple: { limit: 1000, period: 60 } } },
    },
  })],
}))
