// Creates .secrets.env from .secrets.env.example (if missing) and fills WEBHOOK_VERIFY_TOKEN and
// ADMIN_PASSWORD with random values when they are empty. Prints names only, never values, so an
// AI agent can run it without seeing the secrets. The person then opens the file to fill in the rest.

import { randomBytes } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const path = '.secrets.env';
if (!existsSync(path)) copyFileSync('.secrets.env.example', path);
let text = readFileSync(path, 'utf8');
const filled: string[] = [];
for (const key of ['WEBHOOK_VERIFY_TOKEN', 'ADMIN_PASSWORD']) {
  const re = new RegExp(`^${key}=\\s*$`, 'm');
  if (re.test(text)) {
    text = text.replace(re, `${key}=${randomBytes(18).toString('base64url')}`);
    filled.push(key);
  }
}
writeFileSync(path, text);
chmodSync(path, 0o600); // only the owner can read it
console.log(`${path} is ready.${filled.length ? ` Generated: ${filled.join(', ')}.` : ''}`);
console.log('Next: open it, paste IG_APP_SECRET and IG_ACCESS_TOKEN after the = signs, save, then run: npm run cf:secrets');
