# Table Night

A D&D availability calendar: one Cloudflare Worker serving a Vue 3 / DaisyUI app and its API, stored in D1.

- `npm run dev` runs locally (creates the local database)
- `npm test` / `npm run typecheck`
- `npm run deploy` deploys, then applies database migrations (run `npx wrangler login` first; D1 is created on first deploy)

No accounts, analytics or advertising trackers. Creating a campaign, self-joining and each chat message use Cloudflare Turnstile to block bots. Calendar pages load it only when the chat is opened.
The chat runs `@cf/deepseek-ai/deepseek-v4.1-flash-1017` on Workers AI (needs the Workers Paid plan). It receives the message, the party's names and their answers; nothing is stored except daily message totals (caps are in `worker/index.ts`). It only proposes changes; people apply them.
The Worker needs a `TURNSTILE_SECRET` secret (`npx wrangler secret put TURNSTILE_SECRET`). For local development, copy `.dev.vars.example` to `.dev.vars`.
To self-host, set your own sitekey in `src/lib/turnstile.ts` and hostname in `wrangler.jsonc`.

 Private links hold a 192-bit key after the `#`, so it never reaches server logs in a URL;
only its hash is stored. A DM can replace any player's link. A lost DM link cannot be recovered.
The shared invite code is stored readable so the DM can copy it again.
