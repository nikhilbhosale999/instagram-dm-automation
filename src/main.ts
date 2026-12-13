// Node entry point (local runs, or self-hosting on any server). The Cloudflare entry point is cloudflare.ts.

import { readFileSync, watch } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { handleRequest, MAX_BODY } from './app.ts';
import { loadConfig } from './config.ts';
import { Db } from './db.ts';
import { Engine } from './engine.ts';
import type { FlowSet, FlowsFile } from './flows.ts';
import { loadFlows, saveFlows } from './flowstore.ts';
import { DryRunClient, GraphClient, type IgClient } from './instagram.ts';
import { log } from './log.ts';
import { NodeSqlDriver } from './node-sqlite.ts';
import { renderAdmin } from './pages.ts';
import { initToken, Scheduler } from './scheduler.ts';
import { Worker } from './worker.ts';

const cfg = loadConfig(process.env);
const now = () => Date.now();
const driver = new NodeSqlDriver(cfg.dbPath);
const db = new Db(driver);

// Automations live in the database (edited in the dashboard); flows.json changes are applied by flow id.
const readFlowsFile = () => JSON.parse(readFileSync(cfg.flowsPath, 'utf8')) as FlowsFile;
let flows: FlowSet = loadFlows(db, readFlowsFile(), now(), log);
log('info', 'flows loaded', { flows: flows.file.flows.map((f) => f.id) });

// Edit flows.json while the bot runs: a valid change is applied within a second, a broken one is rejected.
let reloadTimer: NodeJS.Timeout | undefined;
watch(cfg.flowsPath, () => {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    try {
      flows = loadFlows(db, readFlowsFile(), now(), log);
    } catch (e) {
      log('error', 'flows.json not reloaded; keeping the previous version', { error: String(e) });
    }
  }, 500);
});

initToken(db, cfg.accessToken, now(), cfg.loginMode === 'instagram');
if (db.switchedToLive(cfg.dryRun, now())) {
  db.clearDryRunHistory();
  log('info', 'dry run switched off: cleared dry-run sends and daily triggers');
}
if (!db.getKv('poll_since')) db.setKv('poll_since', String(now()), now());

let ownUserId = cfg.igUserId || (cfg.dryRun ? '' : db.getKv('ig_user_id')) || '';
const ig: IgClient = cfg.dryRun
  ? new DryRunClient(log)
  : new GraphClient({
      baseUrl: cfg.graphBaseUrl,
      version: cfg.graphVersion,
      getToken: () => db.getKv('access_token') ?? cfg.accessToken,
      getUserId: () => ownUserId,
      mode: cfg.loginMode,
    });

try {
  const me = await ig.getMe();
  if (!cfg.igUserId) ownUserId = me.userId;
  if (!cfg.dryRun) {
    // Remember the real account so a restart during an Instagram outage still knows which comments are ours.
    db.setKv('ig_user_id', ownUserId, now());
    db.setKv('ig_username', me.username, now());
  }
  log('info', 'connected to Instagram', { username: me.username, userId: ownUserId, dryRun: cfg.dryRun, loginMode: cfg.loginMode });
  if (!cfg.dryRun && cfg.loginMode === 'unified' && db.getKv('webhooks_subscribed') !== ownUserId) {
    await ig.subscribeWebhooks(['comments', 'messages', 'messaging_postbacks']);
    db.setKv('webhooks_subscribed', ownUserId, now());
    log('info', 'subscribed the Instagram account to webhooks');
  }
} catch (e) {
  log('error', 'could not read the Instagram account (check IG_ACCESS_TOKEN)', { error: String(e) });
  if (!ownUserId) process.exit(1);
}

const engine = new Engine({ db, flows: () => flows, ownUserId: () => ownUserId, now, log });
const worker = new Worker({ db, flows: () => flows, ig, maxSendsPerHour: cfg.maxSendsPerHour, now, log });
const scheduler = new Scheduler({
  db,
  ig,
  engine,
  dryRun: cfg.dryRun,
  refreshTokens: cfg.loginMode === 'instagram',
  pollIntervalMinutes: cfg.pollIntervalMinutes,
  pollMediaLimit: cfg.pollMediaLimit,
  now,
  log,
});

/** Turns a Node request into a web-standard Request for the shared handler. */
async function toRequest(req: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  let size = 0;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_BODY) throw new Error('body too large');
      chunks.push(c as Buffer);
    }
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  return new Request(`http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`, {
    method: req.method,
    headers,
    body: chunks.length ? Buffer.concat(chunks) : undefined,
  });
}

const server = createServer(async (req, res) => {
  try {
    const response = await handleRequest(await toRequest(req), {
      cfg,
      log,
      handleWebhook: async (body) => engine.handleWebhook(body),
      adminHtml: async () => renderAdmin(db, cfg, now()),
      automations: {
        get: async () => flows.file,
        save: async (file) => {
          const r = saveFlows(db, file, now());
          if (r.flows) flows = r.flows;
          return { errors: r.errors };
        },
        media: async () => {
          if (!(ig instanceof GraphClient)) return [];
          return ig.listMediaDetails(30);
        },
      },
    });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (e) {
    log('warn', 'bad request', { error: String(e) });
    res.writeHead(400).end('bad request');
  }
});

worker.start();
scheduler.start();
server.listen(cfg.port, () => log('info', `listening on port ${cfg.port}`, { dryRun: cfg.dryRun }));

function shutdown(signal: string): void {
  log('info', `shutting down (${signal})`);
  worker.stop();
  scheduler.stop();
  server.close(() => {
    driver.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
