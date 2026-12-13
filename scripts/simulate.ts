// Sends fake, correctly signed Instagram webhooks to a running bot (use with DRY_RUN=true).
//
//   npm run simulate -- comment "guide please"
//   npm run simulate -- tap deliver            (taps a button that leads to step "deliver" of flow "guide")
//   npm run simulate -- dm "guide"
//   options: --user <id>  --username <name>  --flow <flowId>  --url http://localhost:3000/webhook

import { parseArgs } from 'node:util';
import { sign } from '../src/signature.ts';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    user: { type: 'string', default: 'sim-user-1' },
    username: { type: 'string', default: 'sim_follower' },
    flow: { type: 'string', default: 'guide' },
    media: { type: 'string', default: 'sim-media-1' },
    url: { type: 'string', default: `http://localhost:${process.env.PORT ?? 3000}/webhook` },
  },
});

const [cmd, arg] = positionals;
const secret = process.env.IG_APP_SECRET;
if (!secret) throw new Error('IG_APP_SECRET is not set (create .env from .env.example)');
const own = process.env.IG_USER_ID || 'dry-run-account';
const now = Date.now();
const id = `${now}${Math.floor(Math.random() * 1000)}`;

let body: unknown;
if (cmd === 'comment' && arg) {
  body = {
    object: 'instagram',
    entry: [{ id: own, time: Math.floor(now / 1000), changes: [{ field: 'comments', value: { id: `sim-comment-${id}`, text: arg, from: { id: values.user, username: values.username }, media: { id: values.media } } }] }],
  };
} else if (cmd === 'tap' && arg) {
  body = {
    object: 'instagram',
    entry: [{ id: own, time: now, messaging: [{ sender: { id: values.user }, recipient: { id: own }, timestamp: now, postback: { mid: `sim-mid-${id}`, title: 'tap', payload: `flow:${values.flow}:${arg}` } }] }],
  };
} else if (cmd === 'dm' && arg) {
  body = {
    object: 'instagram',
    entry: [{ id: own, time: now, messaging: [{ sender: { id: values.user }, recipient: { id: own }, timestamp: now, message: { mid: `sim-mid-${id}`, text: arg } }] }],
  };
} else {
  console.log('Usage: npm run simulate -- comment "text" | tap <stepId> | dm "text"  [--user id] [--username name] [--flow id]');
  process.exit(1);
}

const raw = JSON.stringify(body);
const res = await fetch(values.url, { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sign(raw, secret) } });
console.log(`${cmd}: HTTP ${res.status} ${await res.text()}`);
