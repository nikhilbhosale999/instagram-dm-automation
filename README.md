# Instagram DM Automation (a free, self-hosted ManyChat alternative)

When someone comments a keyword on your reel, they automatically get a DM with your link, the same "Comment GUIDE and I'll send it to you" flow big creators use. It runs on **your own** Instagram account, on Meta's **official** Instagram API, hosted **free** on Cloudflare, with a **dashboard** to manage your automations. No monthly fees.

**Choose your path:**

| You are… | Start here |
|---|---|
| Not technical | 📖 **[Step-by-step setup guide](docs/setup-guide.md)**: plain language, no coding |
| Using an AI agent (Claude, Codex, Cursor, Antigravity…) | 🤖 Give it this repository's link and say: *"Set up this Instagram DM bot for me."* It follows [AGENTS.md](AGENTS.md) |
| A developer | Keep reading |

It uses Meta's Instagram API with Unified login, which new Meta apps must use; the older Instagram login is still supported with `LOGIN_MODE=instagram`. It needs Standard Access only, so there is no App Review and no Facebook Page, because each deployment serves one Instagram account: its owner's.

What it does:

- Someone comments a keyword → a private reply DM with a button (Meta allows 1 per comment, within 7 days), plus an optional public reply under the comment.
- They tap the button → that opens the 24-hour window → a message with up to 3 link buttons, greeting them by name.
- A delayed follow-up (e.g. 40 minutes later), sent only while the 24-hour window is open.
- Keyword DMs start the same flows. **STOP** opts a person out, **HUMAN** pauses automation for 24 hours so a person can reply.
- One flow per person per day, duplicate webhooks ignored, the account's own comments ignored, a cap on sends per hour (default 200), retries with backoff, and a public "DM us" fallback when a DM can't be sent.
- Backup comment poll for missed webhooks, weekly token refresh, an admin log page, and the privacy and data-deletion pages Meta asks for.

It runs on **Cloudflare Workers, free plan** (no server to rent): the Worker checks webhook signatures and serves pages, and one Durable Object holds the SQLite database and sends queued messages from its alarm. The same code also runs as a plain Node.js process (Node 24, no runtime dependencies) for local testing or self-hosting.

```
Instagram ──webhook──▶ Worker (signature check) ──▶ Durable Object "main"
                                                      ├─ SQLite: contacts, queue, send log
                                                      ├─ alarm: sends due messages (cap, windows, retries)
Cron every 5 min ─────────────────────────────────────┴─ token refresh + backup comment poll
```

## Run it locally (dry run, nothing is sent)

```bash
cp .env.example .env    # then fill IG_APP_SECRET, WEBHOOK_VERIFY_TOKEN and ADMIN_PASSWORD with any random values
npm install             # dev tools only: TypeScript and Node types
npm run dev
```

In a second terminal, play the follower:

```bash
npm run simulate -- comment "guide please"
npm run simulate -- tap deliver
npm run simulate -- dm "human"
```

The bot logs `DRY RUN would send …` for each message. Open http://localhost:3000/admin (user `admin`, password from `.env`) to see sends, the queue and events.

To run it on Cloudflare's local runtime instead (same as production), put `IG_APP_SECRET`, `WEBHOOK_VERIFY_TOKEN` and `ADMIN_PASSWORD` in `.dev.vars`, then:

```bash
npm run cf:dev                                  # http://localhost:8787
npm run cf:simulate -- comment "guide please"   # in a second terminal
curl "http://localhost:8787/__scheduled?cron=*/5+*+*+*+*"   # run the cron job once
```

```bash
npm test             # 17 tests: flow, windows, caps, retries, fallback, webhook signature, admin login
npm run typecheck
npm run check-flows  # validates flows.json and prints each flow
```

## Automations dashboard

Open `https://<your bot>/admin/automations` (same login as `/admin`). Each automation is a form, like Meta's own automation screens:

1. **Trigger:** keywords, comments and/or DMs, whole-word matching (recommended), any post or only posts you pick from your recent posts.
2. **Public reply** under the comment: several variations, one picked at random. Optional fallback text when the DM can't be sent.
3. **Private message:** a first DM with one button ("Send me the guide"), or the links straight away.
4. **The links:** a message with 1 to 3 link buttons.
5. **Follow-up** (optional): one more message up to 20 hours after the tap.

A live preview shows the conversation. Saving checks everything Instagram would reject (button labels over 20 characters, non-https links, a keyword already used by another automation) and applies immediately: no deploy needed. The opt-out (STOP) and "talk to a person" (HUMAN) words are under *Settings* on the same page.

Automations are stored in the bot's database. `flows.json` is the starting set: it is copied in on the first run, and when a deploy changes it, its automations are applied by id (added or replaced). Automations created only in the dashboard are kept.

## Editing flows (`flows.json`)

Each flow has triggers, a start step and steps. Changes are picked up while the bot runs; a broken file is rejected and the previous version stays.

```jsonc
{
  "id": "guide",
  "triggers": {
    "commentKeywords": ["guide"],   // comment containing "guide" (case, spaces, punctuation, emoji ignored)
    "dmKeywords": ["guide"],
    "match": "word",                // whole word ("bio please" yes, "biology" no); "contains": anywhere; "exact": the whole comment
    "mediaIds": []                  // empty = every post and reel; or list IDs to limit it
  },
  "start": "opener",
  "publicReplies": ["Sent! Check your DMs 📩", "Just sent it 🙌"],   // one picked at random
  "fallbackPublicReply": "DM us GUIDE and we'll send it",            // when the DM can't be sent
  "steps": {
    "opener":  { "text": "Hey {username|there}! Tap below 👇", "buttons": [{ "title": "Send me the guide", "next": "deliver" }] },
    "deliver": { "text": "Hi {first_name|there}! Here it is",
                 "buttons": [{ "title": "Get the guide", "url": "https://…" }],
                 "then": { "after": "40m", "next": "followup" } },
    "followup": { "text": "Did it work for you?" }
  }
}
```

- `buttons`: up to 3, each a link (`url`, https only) or a next step (`next`). Titles up to 20 characters.
- `quickReplies`: up to 13 chips under the message, each with a `next` step. Use these instead of `buttons` if Instagram rejects buttons in the first (private reply) message.
- `buttonStyle`: `"button"` (default, text up to 640 characters) or `"generic"` (a card with an 80-character title).
- Text variables: `{first_name}`, `{name}`, `{username}`, with a fallback after `|`. The name is only known after the person taps or messages, so the opener should use `{username}` or no name.
- `then.after`: `90s`, `40m`, `2h` (must be under 24h).

## Meta setup (one time)

1. **Instagram account:** a professional account (Business or Creator), public. In the Instagram app turn on *Settings → Messages and story replies → Message controls → Connected tools → Allow access to messages* (Instagram moves this menu now and then).
2. **Meta app:** at [developers.facebook.com/apps](https://developers.facebook.com/apps) create an app with the Instagram use case ("Manage messaging and content on Instagram").
3. **Use cases → Instagram → Customize → Permissions and features:** make sure `instagram_basic`, `instagram_manage_messages` and `instagram_manage_comments` are added. Nothing else is needed.
4. **API setup with Unified login** (new apps; this tab needs the app to be connected to a business portfolio):
   - *Configure your app:* create a configuration and use it. Any https Redirect URL works for your own account, e.g. `https://<your-bot>/`.
   - *Generate access tokens:* Add account → your Instagram account (accept the tester invite in Instagram if asked) → Generate token. Put it in `IG_ACCESS_TOKEN`. It is shown only once. The bot finds your account ID with it and subscribes the account to webhooks by itself.
   - Copy the **App secret** from *App settings → Basic* into `IG_APP_SECRET` (with Unified login, webhooks are signed with the Meta app secret).
5. **Webhooks** (left menu) → choose the **Instagram** object: callback URL `https://<your-bot>/webhook`, verify token = `WEBHOOK_VERIFY_TOKEN`. Click Verify and save, then subscribe to **comments**, **messages** and **messaging_postbacks**.
   - Apps on the older *API setup with Instagram login* (set `LOGIN_MODE=instagram`): use the Instagram app secret and that tab's own webhook section instead; the 60-day token is refreshed automatically.
6. **App settings → Basic:** Privacy Policy URL `https://<your-bot>/privacy`, User data deletion → instructions URL `https://<your-bot>/data-deletion`, an app icon and a category. Set `BUSINESS_NAME` and `CONTACT_EMAIL` (in `wrangler.jsonc` vars, or `.env` for Node) so these pages are filled in.
7. **Roles:** if the dashboard asks, add your Instagram account as an Instagram tester under *App roles* and accept the invite in Instagram (*Settings → Website permissions → Apps and websites → Tester invites*).
8. **Switch the app to Live.** Standard Access needs no review. Webhooks may not arrive until the app is Live.

## Deploying to Cloudflare (free)

1. Create a free Cloudflare account, then log in from this folder:

   ```bash
   npx wrangler login
   ```

2. Set the secrets. `npm run secrets:init` creates `.secrets.env` (ignored by git) and generates `WEBHOOK_VERIFY_TOKEN` and `ADMIN_PASSWORD`. Paste `IG_APP_SECRET` and `IG_ACCESS_TOKEN` into it, then upload all four at once and delete the file:

   ```bash
   npm run secrets:init
   npm run cf:secrets
   ```

   Or one at a time: `npx wrangler secret put IG_APP_SECRET` (and the same for `WEBHOOK_VERIFY_TOKEN`, `ADMIN_PASSWORD`, `IG_ACCESS_TOKEN`).

3. Edit `vars` in `wrangler.jsonc` (`BUSINESS_NAME`, `CONTACT_EMAIL`; keep `DRY_RUN` as `"true"` for the first deploy), then deploy:

   ```bash
   npm run cf:deploy
   ```

   It checks `flows.json` first, then prints the URL, e.g. `https://instagram-dm-bot.<your-subdomain>.workers.dev`. Use `<that URL>/webhook` in the Meta dashboard, and `/privacy` and `/data-deletion` for the app settings.

4. Watch it with `npx wrangler tail` (live logs) or the Workers dashboard, and the admin page at `<URL>/admin`.

Changing `flows.json` or `wrangler.jsonc` needs another `npm run cf:deploy` (about 30 seconds). After changing bindings in `wrangler.jsonc`, run `npm run cf:types` too.

Free plan limits, which this bot stays far below: 100,000 requests a day, 10 ms CPU per request, 5 cron triggers per account, 5 GB of Durable Object storage. If a daily limit is ever hit, calls fail until 00:00 UTC.

## Self-hosting with Node (alternative)

It must run **as a single always-on instance** with a persistent `data/` folder (SQLite).

**Small VPS** (about $5 a month) with Docker and Caddy for HTTPS:

```bash
docker build -t ig-dm-bot .
docker run -d --name ig-dm-bot --restart unless-stopped --env-file .env -p 127.0.0.1:3000:3000 -v "$PWD/data:/app/data" ig-dm-bot
```

Caddyfile: `bot.example.com { reverse_proxy 127.0.0.1:3000 }`.

**Railway, Render or Fly.io:** deploy the Dockerfile, mount a volume at `/app/data`, set the variables from `.env.example`, and keep it to one instance.

## Going live safely

1. Deploy with `DRY_RUN=true`, register the webhook, and comment the keyword from a second Instagram account. The admin page should show "would send".
2. Set `mediaIds` to one test reel, switch to `DRY_RUN=false`, and test again from the second account: the button DM, the tap, the link card, the follow-up, and STOP and HUMAN.
3. Empty `mediaIds` to cover every post. **Disconnect ManyChat or any other tool from the account first**: two tools on one account cause "not the thread owner" errors and double replies.

Check these on the test account, because Meta's docs don't confirm them:

- **Buttons in the first message:** Meta's Private Replies docs only show text. If the opener with a button fails, the admin page shows the error. Switch the opener to `quickReplies`, or to plain text that asks them to reply with a word.
- **Name lookup:** the `name` field from the profile lookup.
- **The tap:** that it lands as a `messaging_postbacks` event and opens the 24-hour window.

## Rules the bot enforces

| Rule | Where |
| --- | --- |
| Private reply only once per comment, within 7 days | `src/worker.ts` (falls back to a public reply) |
| DMs only within 24 hours of the person's last message or tap (5-minute margin) | `src/worker.ts` |
| Our cap on sends per rolling hour, default 200 (Meta's limit is 750) | `MAX_SENDS_PER_HOUR` |
| One flow start per person per flow per day | `src/db.ts` triggers table |
| STOP opts out, HUMAN pauses for 24h | `src/engine.ts` |
| Never answer comments made before the bot was first started (backup poll) | `src/scheduler.ts` |
| Webhook signature checked with the app secret | `src/signature.ts` |

## Project layout

```
src/cloudflare.ts  Cloudflare entry: Worker + BotDO Durable Object (alarm sends, cron)
src/main.ts        Node entry: HTTP server, send loop, timers
src/app.ts         routes (Request → Response): /webhook, /admin, /privacy, /data-deletion, /health
src/engine.ts      webhook events → queued jobs (keywords, taps, STOP/HUMAN, dedupe)
src/worker.ts      sends jobs: windows, caps, retries, fallback, follow-ups
src/instagram.ts   Graph API client + dry-run client
src/flows.ts       flows.json format, keyword matching, validation, templates
src/scheduler.ts   token refresh and backup comment poll
src/db.ts          SQLite tables (Durable Object storage driver)
src/node-sqlite.ts node:sqlite driver for the Node version
src/pages.ts       admin, privacy and data-deletion pages
src/dashboard.ts   automations dashboard (/admin/automations)
src/flowstore.ts   automations stored in the database, seeded from flows.json
wrangler.jsonc     Cloudflare settings: Durable Object, cron, vars
scripts/           simulate.ts (fake webhooks), check-flows.ts, check-secrets.ts
docs/              setup-guide.md (non-technical guide), assets/app-icon.png
AGENTS.md          instructions for AI agents that set the bot up
test/              node:test suites
```

## License and disclaimer

[MIT](LICENSE): free to use, change and share, including commercially.

This project is not affiliated with or endorsed by Meta or Instagram. Each person runs it on their own accounts and is responsible for following [Meta's Platform Terms](https://developers.facebook.com/terms/) and Instagram's community guidelines. It uses only the official API and enforces Meta's messaging rules (one private reply per comment, the 24-hour window, opt-out with STOP), but no tool can guarantee how Meta treats an account.
