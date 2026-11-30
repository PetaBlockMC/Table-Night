# Table Night

A D&D availability calendar: one Cloudflare Worker serving a Vue 3 / DaisyUI app and its API, stored in D1.

- `npm run dev` runs locally (creates the local database)
- `npm test` / `npm run typecheck`
- `npm run deploy` deploys, then applies database migrations (run `npx wrangler login` first; D1 is created on first deploy)

No accounts, cookies or analytics. Private links hold a 192-bit key after the `#`, so it never reaches server logs in a URL;
only its hash is stored. A DM can replace any player's link. A lost DM link cannot be recovered.
The shared invite code is stored readable so the DM can copy it again.
