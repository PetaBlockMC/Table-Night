import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

const roomy = (namespace_id: string) => ({ namespace_id, simple: { limit: 1000, period: 60 as const } })
export default defineConfig(async () => ({
  test: {
    projects: [
      {
        plugins: [vue()],
        test: {
          name: 'client',
          include: ['test/client/**/*.test.ts'],
          environment: 'happy-dom',
          css: { include: /themes|style/ },
        },
      },
      {
        plugins: [
          cloudflareTest({
            remoteBindings: false,
            wrangler: { configPath: './wrangler.jsonc' },
            miniflare: {
              bindings: {
                TURNSTILE_SECRET: 'test-only',
                PICTURE_SECRET: 'test-only-pictures',
                TURN_KEY_ID: 'test-key',
                TURN_KEY_TOKEN: 'test-token',
                TURNSTILE_HOSTNAMES: 'good.test',
                PUBLIC_URL: 'https://good.test/',
                TEST_MIGRATIONS: await readD1Migrations('./migrations'),
              },
              ratelimits: {
                CHAT_LIMIT: roomy('71002'),
                CREATE_LIMIT: roomy('71001'),
                READ_LIMIT: roomy('71003'),
                PICTURE_LIMIT: roomy('71004'),
              },
            },
          }),
        ],
        test: { name: 'worker', include: ['test/worker/**/*.test.ts'] },
      },
    ],
  },
}))
