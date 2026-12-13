// Checks flows.json and prints a summary. Run before deploying: npm run check-flows

import { readFileSync } from 'node:fs';
import { isLink, validateFlows, type FlowsFile } from '../src/flows.ts';

const path = process.env.FLOWS_PATH || 'flows.json';
const file = JSON.parse(readFileSync(path, 'utf8')) as FlowsFile;
const errors = validateFlows(file);
if (errors.length) {
  console.error(`${path} has problems:\n- ${errors.join('\n- ')}`);
  process.exit(1);
}
for (const f of file.flows) {
  console.log(`\n${f.id}${f.enabled === false ? ' (off)' : ''}`);
  console.log(`  comments: ${(f.triggers.commentKeywords ?? []).join(', ') || '-'}   DMs: ${(f.triggers.dmKeywords ?? []).join(', ') || '-'}`);
  for (const [sid, s] of Object.entries(f.steps)) {
    const buttons = [...(s.quickReplies ?? []), ...(s.buttons ?? [])].map((b) => (isLink(b) ? `[${b.title} → link]` : `[${b.title} → ${b.next}]`));
    const then = s.then ? `  then after ${s.then.after} → ${s.then.next}` : '';
    console.log(`  ${sid === f.start ? '*' : ' '} ${sid}: ${buttons.join(' ')}${then}`);
  }
}
console.log(`\n${path} is valid.`);
