// Automations live in the bot's database so the dashboard can edit them without a deploy.
// flows.json is the starting point: on the first run it is copied in, and when a deploy changes it,
// its flows are applied by id (added or replaced). Flows only edited in the dashboard are kept.

import { createHash } from 'node:crypto';
import type { Db } from './db.ts';
import { FlowSet, validateFlows, type FlowsFile } from './flows.ts';
import type { Logger } from './log.ts';

const KEY = 'flows';
const SEED_KEY = 'flows_seed_hash';

function hash(file: FlowsFile): string {
  return createHash('sha256').update(JSON.stringify(file)).digest('hex').slice(0, 16);
}

/** The automations to run: the stored ones, updated from a changed flows.json. Falls back to flows.json if storage is broken. */
export function loadFlows(db: Db, bundled: FlowsFile, now: number, log: Logger): FlowSet {
  const seed = hash(bundled);
  const raw = db.getKv(KEY);
  if (!raw) {
    db.setKv(KEY, JSON.stringify(bundled), now);
    db.setKv(SEED_KEY, seed, now);
    return new FlowSet(bundled);
  }
  let file: FlowsFile;
  try {
    file = JSON.parse(raw) as FlowsFile;
  } catch (e) {
    log('error', 'stored automations are unreadable; using flows.json', { error: String(e) });
    return new FlowSet(bundled);
  }
  if (db.getKv(SEED_KEY) !== seed) {
    const fromFile = new Map(bundled.flows.map((f) => [f.id, f]));
    const flows = file.flows.map((f) => fromFile.get(f.id) ?? f);
    for (const f of bundled.flows) if (!flows.some((x) => x.id === f.id)) flows.push(f);
    const next: FlowsFile = { ...file, flows };
    const errors = validateFlows(next);
    if (errors.length) log('error', 'flows.json changes not applied: they conflict with dashboard edits', { errors });
    else {
      file = next;
      db.setKv(KEY, JSON.stringify(file), now);
      log('info', 'applied flows.json changes', { flows: bundled.flows.map((f) => f.id) });
    }
    db.setKv(SEED_KEY, seed, now);
  }
  try {
    return new FlowSet(file);
  } catch (e) {
    log('error', 'stored automations are invalid; using flows.json', { error: String(e) });
    return new FlowSet(bundled);
  }
}

/** Validates and stores automations from the dashboard. Returns the problems found (nothing is saved if there are any). */
export function saveFlows(db: Db, file: FlowsFile, now: number): { errors: string[]; flows?: FlowSet } {
  const errors = validateFlows(file);
  if (errors.length) return { errors };
  const flows = new FlowSet(file);
  db.setKv(KEY, JSON.stringify(file), now);
  return { errors: [], flows };
}
