// Refuses to upload a secrets file with empty or missing values. Prints names only, never values.

import { readFileSync } from 'node:fs';

const path = process.argv[2] ?? '.secrets.env';
const required = ['WEBHOOK_VERIFY_TOKEN', 'ADMIN_PASSWORD', 'IG_APP_SECRET', 'IG_ACCESS_TOKEN'];
const values = new Map<string, string>();
for (const line of readFileSync(path, 'utf8').split('\n')) {
  const m = /^\s*([A-Z_]+)\s*=\s*(.*)\s*$/.exec(line);
  if (m) values.set(m[1]!, m[2]!.replace(/^["']|["']$/g, ''));
}
const empty = required.filter((k) => !values.get(k));
if (empty.length) {
  console.error(`${path}: fill in ${empty.join(', ')} first.`);
  process.exit(1);
}
const short = required.filter((k) => k !== 'IG_APP_SECRET' && k !== 'IG_ACCESS_TOKEN' && values.get(k)!.length < 12);
if (short.length) {
  console.error(`${path}: ${short.join(', ')} should be at least 12 characters.`);
  process.exit(1);
}
console.log(`${path}: all ${required.length} secrets present, uploading.`);
