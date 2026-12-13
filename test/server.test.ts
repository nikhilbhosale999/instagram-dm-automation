import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest, type AppDeps } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { silentLog } from '../src/log.ts';
import { renderAdmin } from '../src/pages.ts';
import { sign } from '../src/signature.ts';
import { commentHook, makeBot } from './helpers.ts';
import { loadFlows, saveFlows } from '../src/flowstore.ts';
import type { FlowsFile } from '../src/flows.ts';

const cfg = {
  appSecret: 'app-secret',
  verifyToken: 'verify-me',
  adminUser: 'admin',
  adminPassword: 'pw',
  dryRun: true,
  maxSendsPerHour: 200,
  businessName: 'Test Co',
  contactEmail: 'hello@example.com',
} as Config;

const BASE = 'https://bot.example.com';

test('webhook verification, signature check, admin login and public pages', async () => {
  const bot = makeBot();
  const deps: AppDeps = {
    cfg,
    log: silentLog,
    handleWebhook: async (body) => bot.engine.handleWebhook(body),
    adminHtml: async () => renderAdmin(bot.db, cfg, bot.clock.t),
    automations: { get: async () => bot.flows.file, save: async () => ({ errors: [] }), media: async () => [] },
  };
  const call = (path: string, init?: RequestInit) => handleRequest(new Request(BASE + path, init), deps);

  let r = await call('/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345');
  assert.equal(r.status, 200);
  assert.equal(await r.text(), '12345');
  r = await call('/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1');
  assert.equal(r.status, 403);

  const body = JSON.stringify(commentHook({ id: 'c1', text: 'guide', fromId: 'u1' }));
  r = await call('/webhook', { method: 'POST', body, headers: { 'X-Hub-Signature-256': sign(body, 'wrong-secret') } });
  assert.equal(r.status, 401);
  r = await call('/webhook', { method: 'POST', body, headers: { 'X-Hub-Signature-256': sign(body, 'app-secret') } });
  assert.equal(r.status, 200);
  assert.equal(bot.db.get<{ n: number }>('select count(*) as n from jobs')!.n, 2); // private reply + public reply

  r = await call('/admin');
  assert.equal(r.status, 401);
  r = await call('/admin', { headers: { Authorization: 'Basic ' + Buffer.from('admin:nope').toString('base64') } });
  assert.equal(r.status, 401);
  r = await call('/admin', { headers: { Authorization: 'Basic ' + Buffer.from('admin:pw').toString('base64') } });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Waiting in queue<b>2<\/b>/);

  r = await call('/privacy');
  assert.match(await r.text(), /Test Co/);
  r = await call('/data-deletion');
  assert.equal(r.status, 200);
  r = await call('/webhook', { method: 'POST', body: 'x'.repeat(1024 * 1024 + 1), headers: { 'X-Hub-Signature-256': 'sha256=0' } });
  assert.equal(r.status, 413);
});

const AUTH = { Authorization: 'Basic ' + Buffer.from('admin:pw').toString('base64') };

test('automations dashboard: login, header check, validation, and saved flows take effect', async () => {
  const bot = makeBot();
  let flows = bot.flows;
  const deps: AppDeps = {
    cfg,
    log: silentLog,
    handleWebhook: async (body) => bot.engine.handleWebhook(body),
    adminHtml: async () => '',
    automations: {
      get: async () => flows.file,
      save: async (file) => {
        const r = saveFlows(bot.db, file, bot.clock.t);
        if (r.flows) flows = r.flows;
        return { errors: r.errors };
      },
      media: async () => [{ id: 'm1', caption: 'a reel', type: 'Reel' }],
    },
  };
  const call = (path: string, init?: RequestInit) => handleRequest(new Request(BASE + path, init), deps);
  const api = { ...AUTH, 'X-Requested-With': 'dashboard' };

  assert.equal((await call('/admin/automations')).status, 401);
  let r = await call('/admin/automations', { headers: AUTH });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<script>/);
  assert.equal((await call('/admin/api/flows', { headers: AUTH })).status, 403, 'API needs the dashboard header');
  r = await call('/admin/api/flows', { headers: api });
  assert.deepEqual(await r.json(), flows.file);
  r = await call('/admin/api/media', { headers: api });
  assert.equal(((await r.json()) as unknown[]).length, 1);

  // A broken automation is refused and nothing changes.
  const bad = structuredClone(flows.file) as FlowsFile;
  bad.flows.push({ id: 'dup', triggers: { commentKeywords: ['guide'] }, start: 'a', steps: { a: { text: 'hi', buttons: [{ title: 'x', url: 'http://insecure' }] } } });
  r = await call('/admin/api/flows', { method: 'PUT', headers: api, body: JSON.stringify(bad) });
  assert.equal(r.status, 400);
  const errs = ((await r.json()) as { errors: string[] }).errors.join(' | ');
  assert.match(errs, /used by both/);
  assert.match(errs, /https/);

  // A valid new automation is stored and starts on the next comment.
  const good = structuredClone(flows.file) as FlowsFile;
  good.flows.push({ id: 'bio', name: 'Bio', triggers: { commentKeywords: ['bio'], match: 'word' }, start: 'a', steps: { a: { text: 'Here it is', buttons: [{ title: 'Read', url: 'https://example.com/bio' }] } } });
  r = await call('/admin/api/flows', { method: 'PUT', headers: api, body: JSON.stringify(good) });
  assert.equal(r.status, 200);
  assert.equal(flows.matchComment('BIO please', undefined)?.id, 'bio');
  assert.ok(bot.db.getKv('flows')?.includes('"bio"'));
});

test('flow store: flows.json seeds the database; later file changes apply by id and keep dashboard-only flows', () => {
  const bot = makeBot();
  const base = structuredClone(bot.flows.file) as FlowsFile;
  const log = silentLog;
  const first = loadFlows(bot.db, base, 0, log);
  assert.deepEqual(first.file, base);

  // Dashboard adds a flow.
  const edited = structuredClone(base);
  edited.flows.push({ id: 'dash', triggers: { commentKeywords: ['dashonly'] }, start: 'a', steps: { a: { text: 'hi' } } });
  assert.deepEqual(saveFlows(bot.db, edited, 1).errors, []);
  assert.ok(loadFlows(bot.db, base, 2, log).get('dash'), 'same flows.json: dashboard edits kept');

  // A deploy adds a flow to flows.json.
  const newFile = structuredClone(base);
  newFile.flows.push({ id: 'filenew', triggers: { commentKeywords: ['fromfile'] }, start: 'a', steps: { a: { text: 'yo' } } });
  const after = loadFlows(bot.db, newFile, 3, log);
  assert.ok(after.get('dash'), 'dashboard flow kept');
  assert.ok(after.get('filenew'), 'file flow added');
});
