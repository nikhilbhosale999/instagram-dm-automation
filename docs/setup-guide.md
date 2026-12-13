# Set up your own Instagram comment-to-DM automation

You've seen it on other creators' reels: *"Comment GUIDE and I'll send you the link."* You comment, and a few seconds later a DM arrives with a button. You tap it and get the link.

This guide shows you how to set up exactly that **for your own Instagram account**, step by step, without writing any code. You'll own the whole setup and pay **no monthly subscription**.

> 🤖 **Using an AI agent** (Claude, Codex, Cursor…)? Give it this repository's link and say *"Set up this Instagram DM bot for me"*. It follows [AGENTS.md](../AGENTS.md) and walks you through the same steps.

---

## What you'll have at the end

When someone comments your keyword (for example **GUIDE**) on your reel:

1. They get a **public reply** under their comment, like "Sent you a DM 📩".
2. They get a **private message (DM)** with a button: **"Send me the guide"**.
3. When they tap it, they get a **second DM with your link**.

```mermaid
flowchart LR
    A["💬 Follower comments<br/><b>GUIDE</b> on your reel"] --> B["📩 Public reply:<br/>'Sent you a DM'"]
    A --> C["✉️ DM with a button:<br/>'Send me the guide'"]
    C -->|they tap it| D["🔗 DM with your link"]
```

You manage all of this from your own **dashboard**, a private web page where you add keywords, write the messages and set the buttons. Changes work instantly.

### Is this allowed by Instagram? Will my account get banned?

Yes, it's allowed. The setup uses **Instagram's official API**: the same approved method that tools like ManyChat use. It doesn't use your password, and it doesn't use any tricks. Meta gives you the access yourself, through your own developer app.

The bot also follows Instagram's messaging rules for you. It sends only one private reply per comment and limits how many messages it sends per hour. It also lets people type **STOP** to opt out or **HUMAN** to reach you directly.

### What does it cost?

**Nothing.** Instagram's API is free, and the bot runs on Cloudflare's free plan, which allows 100,000 requests a day. That's far more than most accounts need.

---

## How the pieces fit together

There are only four pieces. You'll set each one up once.

```mermaid
flowchart LR
    IG["📱 <b>Your Instagram account</b><br/>(professional)"]
    META["🔑 <b>Your Meta app</b><br/>gives the bot permission<br/>to read comments and send DMs"]
    BOT["🤖 <b>Your bot</b><br/>runs free on Cloudflare<br/>and sends the replies"]
    DASH["🖥️ <b>Your dashboard</b><br/>where you set keywords,<br/>messages and buttons"]
    IG <-->|comments and DMs| META
    META <-->|notifies the bot,<br/>sends its replies| BOT
    DASH -->|your automations| BOT
```

| Piece | What it does | Where it lives |
|---|---|---|
| Instagram account | Where people comment and receive DMs | Instagram |
| Meta app | Your permission slip: it lets *your* bot use *your* account | developers.facebook.com |
| Bot | Reads the comment, picks the right automation, sends the messages | Your free Cloudflare account |
| Dashboard | Where you create and change automations | A private page on your bot |

---

## Before you start (prerequisites)

Have these ready. Each one has its own short guide.

| You need | Why | Guide |
|---|---|---|
| ✅ An Instagram **professional account** (Business or Creator), set to public | Instagram only allows automation on professional accounts | Instagram app → Settings → *Account type and tools* → *Switch to professional account* |
| ✅ A **Facebook account** | You log in to Meta's developer website with it | Use your existing one |
| ✅ A free **Cloudflare** account, connected to Claude | Your bot lives here, for free | Sign up free at cloudflare.com |
| ✅ A free **GitHub** account, connected to Claude | Keeps your own copy of the bot's code | Sign up free at github.com |
| ✅ **Claude** (the AI assistant) on your computer | Does the technical steps for you: you just copy and paste prompts | Or another AI coding agent (Codex, Cursor, Antigravity…) |
| ✅ A **second Instagram account** | To test the automation as a "follower" | Any personal account |
| ✅ A **computer** | Some steps are easier on a computer than a phone | Mac or Windows |

> 💡 **What is Claude doing here?** Wherever this guide says *"Prompt to give Claude"*, you copy that text into Claude, and it does the technical work: copying the code, putting your bot online and saving your settings. You never need to type code yourself.

---

## The setup at a glance

```mermaid
flowchart TD
    S1["<b>Step 1</b> · Prepare your Instagram account<br/>⏱️ 5 min"] --> S2
    S2["<b>Step 2</b> · Put your bot online with Claude<br/>⏱️ 10 min"] --> S3
    S3["<b>Step 3</b> · Create your Meta app<br/>⏱️ 10 min"] --> S4
    S4["<b>Step 4</b> · Connect your Instagram account<br/>⏱️ 15 min"] --> S5
    S5["<b>Step 5</b> · Save your secret keys<br/>⏱️ 5 min"] --> S6
    S6["<b>Step 6</b> · Connect Instagram to your bot (webhooks)<br/>⏱️ 5 min"] --> S7
    S7["<b>Step 7</b> · Finish and publish your Meta app<br/>⏱️ 5 min"] --> S8
    S8["<b>Step 8</b> · Test safely, then go live<br/>⏱️ 10 min"] --> S9
    S9["<b>Step 9</b> · Create your automations in the dashboard<br/>⏱️ 5 min each"]
```

> ⚠️ **Meta changes its screens often.** If a button has moved or has a slightly different name, look for the same words nearby. The order of the steps stays the same.

---

## Step 1 · Prepare your Instagram account

**1.1 Make sure your account is professional and public.**
If you see "Professional dashboard" on your profile, you're set. If not: Instagram app → profile → ☰ menu → **Settings and activity** → **Account type and tools** → **Switch to professional account**, then choose Creator or Business.

**1.2 Allow apps to access your messages.**
In the Instagram app:

1. Go to your profile → tap the **☰ menu** (top right) → **Settings and activity**.
2. Tap **Messages and story replies** → **Message controls**.
3. Under **Connected tools**, turn on **Allow access to messages**.

> 💡 Can't find it? Instagram moves this menu now and then. Use the search bar at the top of **Settings and activity** and search for "connected tools".

**1.3 Turn off any other automation for the same keywords.**
If you use Meta Business Suite automations, ManyChat or similar tools, turn off any automation that replies to the keywords you'll use here. If two tools answer the same comment, people get two DMs, and Instagram may block one of them.

---

## Step 2 · Put your bot online with Claude

Your bot needs a home on the internet, which is your free Cloudflare account. Its address will look like this:

```
https://instagram-dm-bot.YOUR-SUBDOMAIN.workers.dev
```

**2.1 Choose your Cloudflare subdomain first (important).**
The `YOUR-SUBDOMAIN` part is chosen once for your whole Cloudflare account. **Followers and Meta can see this address**, so pick something neutral, like your brand name, rather than your personal name or email.

1. Log in to **dash.cloudflare.com**.
2. Open **Workers & Pages** in the left menu.
3. On the right, find **Subdomain**. Click **Change**, type your choice (for example `yourbrand-automations`), and confirm.

> ⚠️ If you already have other Workers on this Cloudflare account, their `.workers.dev` addresses change too. Websites on their own domain, like `yourbrand.com`, are not affected.

**2.2 Ask Claude to set up the bot.**

**Prompt to give Claude:**

```text
Set up my Instagram DM bot:
1. Copy the bot's code from https://github.com/nikhilbhosale999/instagram-dm-automation into a new private GitHub repository in my account called "instagram-dm-bot".
2. Install it and deploy it to my Cloudflare account as a Worker called "instagram-dm-bot", in dry run mode (DRY_RUN = "true"), with its workers.dev address turned on.
3. Set BUSINESS_NAME to "YOUR BUSINESS NAME" and CONTACT_EMAIL to "YOUR CONTACT EMAIL" (these appear on the bot's privacy page).
4. When it's done, give me the bot's web address and check that its /privacy page opens.
Never ask me to paste passwords, tokens or secret keys into this chat.
```

Replace `YOUR BUSINESS NAME` and `YOUR CONTACT EMAIL` before sending.

**2.3 Write down your bot's address.** Claude will reply with something like:

```
https://instagram-dm-bot.yourbrand-automations.workers.dev
```

You'll use it several times. From here on, this guide calls it **YOUR-BOT-ADDRESS**.

✅ **Check:** open `YOUR-BOT-ADDRESS/privacy` in your browser. You should see a privacy policy page with your business name.

> 💡 **What is "dry run"?** In dry run, the bot reads comments and decides what it *would* send, but sends nothing. It's a safe way to test. You'll switch it off in Step 8.

---

## Step 3 · Create your Meta app

The Meta app is your "permission slip". It lets your bot work with your Instagram account. It's free, and only you use it.

**3.1 Open Meta for Developers.**
Go to **developers.facebook.com** and log in with Facebook. If it's your first time, click **Get started** and follow the short registration: accept the terms and verify your phone or email.

**3.2 Create the app.** Click **My Apps** → **Create app**, then:

| Screen | What to do |
|---|---|
| **App details** | **App name:** something like `DM Automations`. ⚠️ Don't use the words *Instagram, Insta, IG, Facebook, FB, Meta* or *WhatsApp*: Meta rejects them. **Contact email:** an email you check (Meta sends important notices there). Click **Next**. |
| **Use cases** | On the left, click **Business messaging**. Tick **Manage messaging & content on Instagram**, and nothing else. Click **Next**. |
| **Business** | Choose your business portfolio. If you don't have one and Meta offers to create one, let it (it's free). Click **Next**. |
| **Requirements** | It should say *"No requirements identified."* Click **Next**. |
| **Overview** | Click **Go to dashboard**. |


> 💡 **"No requirements identified"** is good news. Because the app is only for **your own** account, you don't need Meta's App Review or business verification.

---

## Step 4 · Connect your Instagram account

**4.1 Open the Instagram setup.**
In your app's dashboard, go to **Use cases** → **Manage messaging & content on Instagram** → **Customize**.

**4.2 Check the permissions.**
On **Permissions and features**, scroll down and make sure these three are **added**. If one shows an **Add** button, click it.

- `instagram_basic`
- `instagram_manage_messages`
- `instagram_manage_comments`

Leave everything else as it is.

**4.3 Open "API setup with Unified login".** It's in the left menu of the same page. It has four numbered sections; you need the first three.

**4.4 Section 1 · Configure your app.**

1. Click **Create new configuration** → **Create from template**.
   The template includes ads permissions. That's fine: you won't share any ad account, so they can't touch your ads.
2. Under **Register a new redirect URL**, paste `YOUR-BOT-ADDRESS/` (with the `/` at the end) and click **Save**.
3. Ignore the **Login URL** that appears. You don't need it.

**4.5 Make your Instagram account a tester.**
In **Section 2 · Generate access tokens**, click **Add account**. In **Add people to your app**:

1. Choose **Instagram Tester** (the last option, with the Instagram logo).
2. Type your Instagram **username** and click **Add**.

**4.6 Accept the invitation on Instagram (use a computer).**

1. Go to **instagram.com** and log in to the account you just added.
2. Open **Settings** → **Website permissions** → **Apps and websites**.
3. Click the **Tester invitations** tab and **Accept** the invitation from your app.

> 💡 No invitation yet? Wait a minute and reload the page. Make sure you're logged in to the same Instagram account you invited.

**4.7 Generate your access token.**
Back in the Meta dashboard, **refresh the page**. Your account now appears under Section 2. Then:

1. Click **Generate token**.
2. A login window opens. Click **Continue with Instagram** and log in with the account the bot will run on.
3. When asked what to share, choose **your Instagram account only**. If it asks about **ad accounts**, choose none or skip.
4. Confirm the permissions.
5. Your **access token** appears, a long piece of text. **Copy it now: Meta shows it only once.** Keep this window open; you'll paste the token in Step 5.

> ⚠️ **Treat the token like a password.** It never expires. Don't send it in chat, email or screenshots. You'll paste it only into your private secrets file in Step 5.

---

## Step 5 · Save your secret keys

Your bot needs four secret values. You type them into a private file on your computer, then Claude uploads them to Cloudflare, where they're stored encrypted. Claude never needs to see them.

| Secret | What it is | Where you get it |
|---|---|---|
| `IG_ACCESS_TOKEN` | Lets the bot act for your Instagram account | The token from Step 4.7 |
| `IG_APP_SECRET` | Proves that messages really come from Meta | Meta dashboard → **App settings** → **Basic** → **App secret** → **Show** |
| `WEBHOOK_VERIFY_TOKEN` | A password you make up. Meta uses it once in Step 6 | Make one up: at least 12 random letters and numbers |
| `ADMIN_PASSWORD` | The password for your dashboard | Make one up: at least 12 characters. Save it in your password manager |

**5.1 Prompt to give Claude:**

```text
Run "npm run secrets:init" for my Instagram DM bot and open the .secrets.env file so I can fill it in. Don't read or show me the values.
```

This creates the file and already fills in **WEBHOOK_VERIFY_TOKEN** and **ADMIN_PASSWORD** with strong random values.

**5.2 Fill in the file.** Paste **IG_APP_SECRET** and **IG_ACCESS_TOKEN** right after their `=` signs, with no spaces and no quotes. Copy **ADMIN_PASSWORD** into your password manager. The file looks like this:

```
WEBHOOK_VERIFY_TOKEN=your-made-up-verify-token
ADMIN_PASSWORD=your-dashboard-password
IG_APP_SECRET=the-app-secret-from-meta
IG_ACCESS_TOKEN=the-long-token-from-step-4
```

Save the file.

**5.3 Prompt to give Claude:**

```text
Upload the secrets from my bot's secrets file to Cloudflare, then check that the bot's /health page says it's configured. After that, delete the secrets file.
```

✅ **Check:** `YOUR-BOT-ADDRESS/health` shows `"ok":true`.

> 💡 Keep your **WEBHOOK_VERIFY_TOKEN** handy for the next step, and your **ADMIN_PASSWORD** for the dashboard.

---

## Step 6 · Connect Instagram to your bot (webhooks)

A **webhook** is how Meta tells your bot *"someone just commented"*. Back on **API setup with Unified login**, open **Section 3 · Configure webhooks**:

1. **Callback URL:** `YOUR-BOT-ADDRESS/webhook`
2. **Verify token:** your `WEBHOOK_VERIFY_TOKEN` from Step 5.
3. Click **Verify and save**. It should succeed.
4. In the list of fields below, switch these three to **Subscribed**:
   - **comments**: someone commented
   - **messages**: someone sent you a DM
   - **messaging_postbacks**: someone tapped a button

   Leave all the others off.

✅ **Check:** click **Test** next to **comments** → **Send to server**. Meta should show *"Successfully tested the comments webhook field"*.

**Skip Section 4 · Complete App Review.** Meta itself notes you can skip it if you only build for your own Instagram business.

---

## Step 7 · Finish and publish your Meta app

**7.1 Fill in the basic details.** Go to **App settings** → **Basic**:

| Field | What to enter |
|---|---|
| **Privacy policy URL** | `YOUR-BOT-ADDRESS/privacy` |
| **User data deletion** | Choose **Data deletion instructions URL**, then enter `YOUR-BOT-ADDRESS/data-deletion` |
| **Category** | **Messaging** |
| **App icon** | A square image (1024 × 1024 works well), such as your logo. ⚠️ It **must not have a white background**: Meta rejects those. Use a coloured or transparent background, or this ready-made one: [app-icon.png](assets/app-icon.png). |

Leave the other fields empty (App domains, Namespace, Terms of Service, Data Protection Officer). Click **Save changes**.

**7.2 Publish.** Click **Publish** in the left menu (it says "Unpublished") and follow the steps. Your app is now live.

---

## Step 8 · Test safely, then go live

Your bot is still in **dry run**: it reads comments and logs what it *would* send, but sends nothing.

**8.1 Dry-run test.**

1. On your computer, open `YOUR-BOT-ADDRESS/admin/automations` and log in with username **admin** and your **ADMIN_PASSWORD**. Open the example automation (keyword **GUIDE**), replace the example link with your own, tick **On**, and click **Save**. Step 9 explains every field.
2. From your **second** Instagram account, comment **GUIDE** on one of your posts.
3. Open `YOUR-BOT-ADDRESS/admin` (same login).
4. Under **Recent sends**, you should see a **private_reply** and a **public_reply** for that comment, both marked as sent. In dry run, "sent" only means logged.

**8.2 Go live. Prompt to give Claude:**

```text
Turn off dry run for my Instagram DM bot (DRY_RUN = "false") and deploy it. Then check that /health shows "dryRun": false.
```

**8.3 Real test.**

1. From your second account, write a **new** comment with the keyword. Don't reuse the old one.
2. Within a few seconds you should get the public reply and the DM. **Check Message requests** if it isn't in your main inbox.
3. Tap the button. The DM with the link should arrive.

✅ **Check:** the admin page shows the sends with real message IDs instead of `dry-1`, and **Failed, last 24h** shows **0**.

🎉 **Your automation is live.**

---

## Step 9 · Create your automations in the dashboard

Open **`YOUR-BOT-ADDRESS/admin/automations`** and log in with the same username and password. You'll see an example automation (keyword **GUIDE**), switched **off**. Edit it with your own link and switch it on, or click **+ New automation**.

The form has five parts, and the **preview** on the right shows the conversation exactly as your follower will see it.

```mermaid
flowchart TD
    T["<b>1 · Trigger</b><br/>keyword, comments and/or DMs,<br/>which posts"] --> P["<b>2 · Public reply</b><br/>'Sent you a DM 📩'"]
    P --> O["<b>3 · Private message</b><br/>first DM + one button"]
    O -->|follower taps| L["<b>4 · The links</b><br/>message + 1–3 link buttons"]
    L -.->|optional, later| F["<b>5 · Follow-up</b><br/>one more message"]
```

### 1 · Trigger

- **Name:** only you see it, for example "Profile fix reel".
- **Keywords:** the word people comment, for example `BIO`. Add several by separating them with commas. Upper or lower case doesn't matter.
- **Start when someone…** comments the keyword, sends it as a DM, or both. Both is recommended.
- **Match:** keep **Whole word**. "bio please" and "BIO 🙏" count, but "biology" doesn't.
- **On which posts:** **Any post or reel**, or **Only the posts I pick**, which shows your recent posts so you can tick the right reel.

### 2 · Public reply

Write **3 or more** short variations, one per line. The bot picks one at random each time, so the replies don't look like spam. Examples:

```
Sent you a DM 📩
Check your inbox 🙌
Just sent it to your DMs ✨
```

### 3 · Private message

Choose **Ask them to tap a button first** (recommended). Write a short friendly message and a button label, for example **Send me the guide**.

> 💡 **Why the extra tap?** Instagram only lets you send the first DM until the person replies. The tap counts as a reply, so it unlocks the link message, their first name and an optional follow-up.

### 4 · The links

Write the message that comes with your link, and add **1 to 3 link buttons**. Each has a label of up to 20 characters and a link starting with `https://`.

### 5 · Follow-up (optional)

Send one more message, between 15 minutes and 20 hours later. For example, a tip or a question about whether the guide helped.

### Personalise your messages

You can use these in any message:

| Type this | Your follower sees |
|---|---|
| `{first_name\|there}` | Their first name, or "there" if it isn't known yet |
| `{username\|there}` | Their Instagram username |
| `{name}` | Their full name |

Their name is only known **after they tap the button**, so use `{username|there}` in the first message and `{first_name|there}` in the link message.

Click **Save**. The automation works immediately, with no waiting and nothing to deploy.

> ⚠️ **One keyword, one automation.** If you try to use a keyword that another automation already uses, the dashboard tells you and doesn't save.

### Our recommendations for buttons

| | Recommendation |
|---|---|
| **First DM** | Always **one** button, with a clear action: "Send me the guide", "Get the link" |
| **Link message** | **One** button gets the most clicks. Use 2–3 only for genuinely different choices, like "Free guide" and "Paid course" |
| **Labels** | Short, starting with a verb, up to 20 characters: "Get the guide", "Read the fix", "Book a call" |
| **Follow-up** | At most one, and only if it adds value |

---

## Everyday use

- **New reel?** Open the dashboard, click **+ New automation**, pick the keyword and link, and save. It takes about 2 minutes.
- **Mention the keyword clearly** in your reel and caption: *"Comment GUIDE and I'll DM you the link."*
- **See what's happening:** `YOUR-BOT-ADDRESS/admin` shows recent comments and messages, anything that failed, and people who asked for a human.
- **Pause an automation:** switch it **off** in the dashboard instead of deleting it.

### What your followers can type

| They type | What happens |
|---|---|
| **STOP** | They get no more automated messages from you |
| **START** | Automated messages are turned back on for them |
| **HUMAN** | Automation pauses for 24 hours so you can reply yourself. They appear under *"Asked for a person"* on your admin page |

You can change these words and replies in the dashboard under **Opt-out and "talk to a person" settings**.

### Instagram's rules (the bot handles these for you)

| Rule | What it means for you |
|---|---|
| One private reply per comment | Each comment gets one automatic DM |
| Comments older than 7 days can't get a private reply | Your bot posts the optional "DM us" fallback reply instead |
| 24-hour window | Link messages and follow-ups are sent only within 24 hours of the person's tap |
| Hourly limit | The bot sends at most 200 messages an hour by default, well below Instagram's limit |
| Once per day | Each person gets the same automation at most once a day, even if they comment several times |

---

## Troubleshooting

| Problem | What to check |
|---|---|
| **Nothing happens when I comment** | Did you comment from a **different** account? (Your own comments are ignored.) Is the automation switched **on**? Does the comment contain the keyword as a whole word? Is the Meta app **published** (Step 7.2)? |
| **The DM doesn't show up** | Look in **Message requests** on the second account. |
| **People get two DMs** | Another tool (Meta Business Suite, ManyChat…) is also answering that keyword. Turn it off there. |
| **"Verify and save" fails in Step 6** | The verify token must match **exactly**. Check `YOUR-BOT-ADDRESS/health` shows `"ok":true` (Step 5). |
| **Meta rejects the app icon** | Use an image without a white background. |
| **Meta rejects the app name** | Remove words like Instagram, IG, Meta or Facebook from it. |
| **The dashboard says a keyword is "used by both"** | Another automation already uses that keyword. Change one of them, or switch the other one off. |
| **The admin page shows failures** | Ask Claude: *"Check the live logs of my Instagram DM bot and tell me why messages are failing."* |

---

## Quick glossary

| Word | Plain meaning |
|---|---|
| **Professional account** | An Instagram Business or Creator account. Required for automation |
| **Meta app** | Your free permission slip from Meta that lets your bot use your account |
| **Access token** | A long secret key that lets the bot act for your Instagram account |
| **App secret** | A secret that proves messages really come from Meta |
| **Webhook** | Meta's way of telling your bot "something just happened" |
| **Dry run** | Test mode: the bot decides what to send but sends nothing |
| **Cloudflare Worker** | The free online home where your bot runs |
| **Dashboard** | Your private page for creating and changing automations |

---

## Need help?

If you get stuck, ask your AI agent to *"read docs/setup-guide.md and AGENTS.md and help me with step N"*, or [open an issue](https://github.com/nikhilbhosale999/instagram-dm-automation/issues) with what you see (never include tokens or passwords).
