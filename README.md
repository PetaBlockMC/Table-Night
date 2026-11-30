# Table Night

A D&D campaign companion: game nights, live chat and voice, a wiki and updates. One Cloudflare Worker serving a Vue 3 / DaisyUI app and its API, stored in D1.

- `npm run dev` runs locally (creates the local database)
- `npm run check` runs the formatter check, type checks, tests and build, as CI does. `npm run format` tidies the code
- `npm run deploy` runs those checks, applies database migrations, then deploys (run `npx wrangler login` first). Migrations go first, so write them to work with the Worker that is still live: add before you use, remove only after nothing uses it

No accounts, analytics or advertising trackers. Creating a campaign, self-joining and each chat message use Cloudflare Turnstile to block bots. Calendar pages load it only when the chat is opened.
The chat runs the Workers AI model named in `AI_MODEL` (needs the Workers Paid plan). It receives the message, the party's names and their answers, the game page, and wiki page titles and section names; nothing is stored except daily message totals (caps are in `worker/quota.ts`). It only proposes changes; people apply them. For the DM that includes games, updates, game info and new hidden wiki pages; it never sends email by itself.
The Worker needs a `TURNSTILE_SECRET` secret (`npx wrangler secret put TURNSTILE_SECRET`). For local development, copy `.dev.vars.example` to `.dev.vars`.
Email updates use Cloudflare Email Sending from `no-reply@` your domain: run `npx wrangler email sending enable <domain>`, then set `EMAIL_FROM`, `send_email` and `PUBLIC_URL` in `wrangler.jsonc`. Signup needs a private link, Turnstile and a confirmation click; addresses are deleted when removed on the game page, or within a day or so of the 2-day confirmation link expiring unused, and are never shown to anyone else. Game news is a separate tick; unsubscribing turns only that off. Each news email carries a fresh private link for its recipient: stored as a hash, valid 60 days, without DM powers, and revoked when the DM issues that player a new link.
To self-host, set your own sitekey in `.env.production` and the values under `vars` in `wrangler.jsonc`, then run `npx wrangler d1 create dnd-calendar` once and put its id there too.

Updates are rich text: a small JSON format checked on every save (`shared/richtext.ts`) and drawn by Vue, so no user HTML is stored or shown. The editor (Tiptap) is downloaded only by a DM who opens it.
The wiki is written by the DM for the party. Pages start hidden; hidden ones never leave the server except to the DM's own link.
Table talk (`worker/talk.ts`) is a live chat on one Durable Object per campaign, created when a game page is first opened and empty until its DM opens the chat. The DM reads every room; players get only rooms they are in. Messages go when the DM closes it, or after a day without one. The DM can also clear rooms and delete any message, and everyone their own; pictures go with their messages. Formatting is parsed from plain text by the reader (`shared/talktext.ts`). YouTube links load nothing until someone presses play. Keys travel as a WebSocket subprotocol, not in the address.
Voice is part of table talk: your room there is your room in voice, and the DM moves both. The chat decides who is connected to whom; browsers then send each other encrypted sound through Cloudflare's TURN relay (`worker/relay.ts`, `src/lib/voice.ts`), so they never learn each other's addresses and nothing is recorded. At most 12 people of a campaign are in voice at once, and a relay pass lasts 8 hours and is ended on leaving (daily caps in `worker/quota.ts`). It needs a TURN key (Cloudflare dashboard, Realtime, TURN Server) as the secrets `TURN_KEY_ID` and `TURN_KEY_TOKEN`; locally, voice is hidden without them. To deploy without voice, take both out of `secrets.required` in `wrangler.jsonc`. The relay is billed by data, and six people talking for four hours use about 3 GB.
The DM can choose one of five themes (`shared/themes.ts`, `src/themes.css`, `src/art/`); only the one in use is downloaded. The paintings were generated with Gemini.
Pictures are stored in R2 (`npx wrangler r2 bucket create dnd-calendar-images`, and enable R2 and Images on the account). An upload must really be a still JPEG, PNG or WebP of at most 10 MB and 40 megapixels; only a re-encoded WebP without metadata is kept (`worker/images.ts`, caps there and in `worker/quota.ts`). Pictures can be seen by everyone in the campaign who has the picture's address, even on hidden pages. A functional cookie (`worker/pass.ts`), given with each answer to a valid private link, allows this for 60 minutes; it names no one. It needs a `PICTURE_SECRET` secret (`npx wrangler secret put PICTURE_SECRET`, any long random value) before deploying. Chat pictures and avatars come from any player, so each upload must pass Turnstile, and they share a smaller daily allowance. There is no automatic content scanning. Pictures unused for a week are deleted nightly. To remove one by hand, take the id from its address (`/i/<id>`):

```bash
npx wrangler d1 execute DB --remote --command "DELETE FROM images WHERE id = '<id>'"
```

```bash
npx wrangler r2 object delete dnd-calendar-images/<id> --remote
```

A confirmed address can recover its games (`worker/routes/recover.ts`): after Turnstile, an email with a link that opens once within 30 minutes, which can make each of that address's players, DMs included, a new private link. It ends the old one. Links in news emails can't change an address, and a DM's new link for a player removes it.

A DM can rename players, move the calendar to another year (keeping links, emails and each year's answers) and delete the campaign. A nightly job (`worker/cleanup.ts`) deletes campaigns a full year after their year ends, with everything in them.

Private links hold a 192-bit key after the `#`, so it never reaches server logs in a URL;
only its hash is stored. A DM can replace any player's link. A lost DM link cannot be recovered.
The shared invite code is stored readable so the DM can copy it again.
