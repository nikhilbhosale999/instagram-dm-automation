# AGENTS.md: setting up this bot for a user

You are an AI agent (Claude, Codex, Cursor, Antigravity or similar) helping a person set up **their own** Instagram comment-to-DM bot from this repository. Assume the person is **not technical**: use plain words, one step at a time, and tell them exactly what to click.

The full human guide is [docs/setup-guide.md](docs/setup-guide.md). Its steps are referred to below as **Guide step N**. When a step happens in Meta's, Instagram's or Cloudflare's website, send the person the matching part of the guide and wait for them.

## What this bot is

- When someone comments a keyword on the person's Instagram post, the bot posts a public reply and sends a DM with a button. When they tap it, a second DM with links follows.
- It runs on **Cloudflare Workers** (free plan): one Worker plus one Durable Object (SQLite). Code: `src/cloudflare.ts`. Settings: `wrangler.jsonc`.
- It uses Meta's official **Instagram API with Unified login** (`graph.facebook.com`). Each deployment serves **one** Instagram account (the owner's), so Standard Access is enough: no App Review.
- Automations are managed in the bot's dashboard at `<bot address>/admin/automations`. `flows.json` only seeds the first example, which is switched off.

## Rules (always)

1. **Never ask for, read, print or repeat secrets** (access token, app secret, passwords). The person types them into `.secrets.env` themselves; you only run commands that upload or check them. If they paste a secret into the chat anyway, don't repeat it. Tell them to generate a new one (Guide step 4.7 for the token; App settings → Basic → Reset for the app secret).
2. **The person does every login and approval themselves:** `npx wrangler login`, `gh auth login`, Meta, Instagram and Cloudflare dashboards. Never enter passwords, and never approve OAuth screens for them.
3. **Keep `DRY_RUN` set to `"true"`** until a test comment from a second account has worked (Guide step 8). Switch it to `"false"` only when the person confirms.
4. **Never deploy with a `workers.dev` address that contains the person's private name or email** unless they agree. Check the subdomain with them first (Guide step 2.1).
5. Don't change the source code to get the setup working. If something fails, read the error, check the troubleshooting table below and the person's settings, and explain what to fix.
6. Run commands from the repository root. Node.js **24 or newer** is required (`node --version`).

## Step 0 · Checklist (ask in one message, then wait)

Ask the person to confirm each item. For anything missing, point them to the guide and wait.

- [ ] Instagram account is **professional** (Business or Creator) and public (Guide step 1.1)
- [ ] **Allow access to messages** is on in Instagram (Guide step 1.2)
- [ ] No other tool (Meta Business Suite, ManyChat…) auto-replies to the keywords they will use (Guide step 1.3)
- [ ] They have a **Facebook account** for developers.facebook.com
- [ ] They have a free **Cloudflare** account
- [ ] They have a free **GitHub** account (optional, recommended for keeping their copy)
- [ ] They have a **second Instagram account** for testing

Also ask for these **non-secret** details:

- Business or brand name (shown on the bot's privacy page)
- Public contact email (shown on the privacy page)
- Their Cloudflare **workers.dev subdomain** (Cloudflare dashboard → Workers & Pages → Subdomain). If it contains their private name, suggest changing it first (Guide step 2.1).

## Step 1 · Get their own copy of the code

If GitHub is set up (`gh auth status` works), create a private copy from this template and work in it:

```bash
gh repo create instagram-dm-bot --private --clone --template nikhilbhosale999/instagram-dm-automation
cd instagram-dm-bot
```

If they don't use GitHub, a plain `git clone https://github.com/nikhilbhosale999/instagram-dm-automation.git` is fine.

Then:

```bash
npm install
npm test
```

## Step 2 · Deploy to Cloudflare in dry run (Guide step 2)

1. Check the login: `npx wrangler whoami`. If not logged in, ask the person to run `npx wrangler login` and click **Allow** in the browser.
2. In `wrangler.jsonc` → `vars`, set `BUSINESS_NAME` and `CONTACT_EMAIL`. Keep `"DRY_RUN": "true"`.
3. Deploy: `npm run cf:deploy`. The output ends with the bot's address, `https://instagram-dm-bot.<subdomain>.workers.dev`. Call it **BOT**.
4. Check `curl -s BOT/privacy` shows their business name. Give the person **BOT**: they'll paste it into Meta several times.

## Step 3 · Meta app and Instagram connection (Guide steps 3 and 4)

These happen in the person's browser. Send them Guide step 3, then step 4, one at a time. Tell them:

- The **App name** must not contain Instagram, IG, Insta, Facebook, FB, Meta or WhatsApp.
- In **API setup with Unified login → Configure your app**, use **Create from template**, and set the redirect URL to `BOT/`.
- Add their Instagram account as an **Instagram Tester** and accept the invite on instagram.com: Settings → Website permissions → Apps and websites → **Tester invitations**.
- **Generate token** → **Continue with Instagram** → share **only the Instagram account**, no ad account. The token is shown once. They keep it for Step 4 and **do not paste it into the chat**.

If a screen looks different, ask for a screenshot and match it to the guide by purpose, not exact wording.

## Step 4 · Secrets (Guide step 5)

```bash
npm run secrets:init
```

This creates `.secrets.env` (ignored by git) and fills `WEBHOOK_VERIFY_TOKEN` and `ADMIN_PASSWORD` with random values. It prints names only. Then:

1. Open the file for the person (`open -e .secrets.env` on macOS, `notepad .secrets.env` on Windows, or their editor). Don't read it yourself.
2. They paste `IG_APP_SECRET` (Meta → App settings → Basic → App secret → Show) and `IG_ACCESS_TOKEN` (from Step 3), then save.
3. They copy `ADMIN_PASSWORD` into their password manager, and keep `WEBHOOK_VERIFY_TOKEN` for the next step.
4. Upload: `npm run cf:secrets`. It refuses empty or short values, and it prints names only.
5. Check `curl -s BOT/health` returns `"ok":true`.

## Step 5 · Webhooks, app settings, publish (Guide steps 6 and 7)

- **Webhooks:** callback URL `BOT/webhook`, verify token = their `WEBHOOK_VERIFY_TOKEN`. Subscribe **comments**, **messages** and **messaging_postbacks** only.
- To confirm, run `npx wrangler tail` while they click **Test** next to *comments*. You should see `POST /webhook` with status 200. A 401 means `IG_APP_SECRET` is wrong.
- **App settings → Basic:** privacy URL `BOT/privacy`, data deletion instructions URL `BOT/data-deletion`, category **Messaging**, and an icon without a white background (`docs/assets/app-icon.png` works). Then **Publish**. Skip App Review.
- After this, they can delete `.secrets.env`. The values live in Cloudflare.

On its first scheduled run (within 5 minutes), the bot reads the account and subscribes it to webhooks. The logs show `connected to Instagram` and `subscribed the Instagram account to webhooks`.

## Step 6 · Test, then go live (Guide step 8)

1. The person opens `BOT/admin/automations` (user `admin`, their `ADMIN_PASSWORD`), puts their own link in the example **GUIDE** automation, switches it **On** and saves.
2. From their second account they comment **GUIDE** on one of their posts. Check with `npx wrangler tail`, or ask them to look at `BOT/admin` → Recent sends: a `private_reply` and a `public_reply` should appear, logged only because of dry run.
3. With their OK: set `"DRY_RUN": "false"` in `wrangler.jsonc`, run `npm run cf:deploy`, and check `BOT/health` shows `"dryRun":false`.
4. They comment again with a **new** comment from the second account, check **Message requests**, and tap the button. Both DMs should arrive.
5. If they used GitHub, commit `wrangler.jsonc` (it contains no secrets) and push.

## Step 7 · Hand-over

Tell the person:

- **Dashboard:** `BOT/admin/automations`. Create one automation per reel: keyword, public replies, first DM with one button, link message. Changes apply immediately, with no deploy.
- **Activity log:** `BOT/admin`.
- Followers can type **STOP** to opt out, or **HUMAN** to pause automation for 24 hours.

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| "Bot is not configured yet" / `/health` 503 | Secrets not uploaded: run Step 4 again |
| Meta **Verify and save** fails | The verify token in Meta differs from `WEBHOOK_VERIFY_TOKEN`, or the secrets aren't uploaded yet |
| Webhook POSTs return **401** | `IG_APP_SECRET` is not the **Meta app secret** (App settings → Basic). Unified login signs webhooks with it |
| Log: `could not read the Instagram account` | Token wrong, expired, or generated without sharing the Instagram account. Generate it again (Guide step 4.7) and upload with `npm run cf:secrets` |
| Log: `could not subscribe the account to webhooks` | Same token issue, or the app lacks `instagram_manage_messages` / `instagram_manage_comments` |
| Test comment does nothing | Comment from the same account (ignored), automation switched off, keyword not a whole word, app not published, or another tool already replied (one private reply per comment) |
| Dashboard: keyword "used by both" | Two active automations share a keyword: change one or switch it off |
| DM not visible | It's in **Message requests** on the second account |

Useful commands: `npx wrangler tail` (live logs) · `npm run check-flows` · `npm test` · `npm run cf:deploy` · `npx wrangler secret list` (names only).
