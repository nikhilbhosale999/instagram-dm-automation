// Cloudflare entry point.
// The Worker checks webhook signatures and serves pages; one Durable Object ("main") owns the
// SQLite database, queues replies and sends them from its alarm, so sends never overlap.

import { DurableObject } from 'cloudflare:workers';
import flowsJson from '../flows.json' with { type: 'json' };
import { handleRequest } from './app.ts';
import { loadConfig, type Config } from './config.ts';
import { Db, DoSqlDriver } from './db.ts';
import { Engine } from './engine.ts';
import { FlowSet, type FlowsFile } from './flows.ts';
import { loadFlows, saveFlows } from './flowstore.ts';
import { DryRunClient, GraphClient, type IgClient, type MediaItem } from './instagram.ts';
import { log } from './log.ts';
import { renderAdmin } from './pages.ts';
import { initToken, Scheduler } from './scheduler.ts';
import { Worker as JobRunner } from './worker.ts';

/** Sends per alarm run; keeps each run well inside the free plan's CPU and subrequest limits. */
const JOBS_PER_ALARM = 10;
const CAPPED_RETRY_MS = 60_000;
/** Webhook fields the bot needs: comments for triggers, messages for keywords and STOP, postbacks for button taps. */
const WEBHOOK_FIELDS = ['comments', 'messages', 'messaging_postbacks'];

export class BotDO extends DurableObject<Env> {
  private readonly cfg: Config;
  private readonly db: Db;
  private flows: FlowSet;
  private readonly ig: IgClient;
  /** Real Graph client for account reads and the webhook subscription; used in dry run too (it sends no messages). */
  private readonly graph: GraphClient | undefined;
  private readonly engine: Engine;
  private readonly runner: JobRunner;
  private readonly scheduler: Scheduler;
  private ownUserId = '';

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const now = () => Date.now();
    this.cfg = loadConfig(env as unknown as Record<string, unknown>);
    this.db = new Db(new DoSqlDriver(ctx.storage.sql));
    this.flows = loadFlows(this.db, flowsJson as FlowsFile, now(), log);
    this.graph = this.cfg.accessToken
      ? new GraphClient({
          baseUrl: this.cfg.graphBaseUrl,
          version: this.cfg.graphVersion,
          getToken: () => this.db.getKv('access_token') ?? this.cfg.accessToken,
          getUserId: () => this.ownUserId,
          mode: this.cfg.loginMode,
        })
      : undefined;
    this.ig = this.cfg.dryRun || !this.graph ? new DryRunClient(log) : this.graph;
    this.engine = new Engine({ db: this.db, flows: () => this.flows, ownUserId: () => this.ownUserId, now, log });
    this.runner = new JobRunner({ db: this.db, flows: () => this.flows, ig: this.ig, maxSendsPerHour: this.cfg.maxSendsPerHour, now, log });
    this.scheduler = new Scheduler({
      db: this.db,
      ig: this.ig,
      engine: this.engine,
      dryRun: this.cfg.dryRun,
      refreshTokens: this.cfg.loginMode === 'instagram',
      pollIntervalMinutes: this.cfg.pollIntervalMinutes,
      pollMediaLimit: this.cfg.pollMediaLimit,
      now,
      log,
    });
    void ctx.blockConcurrencyWhile(() => this.init());
  }

  private async init(): Promise<void> {
    const now = Date.now();
    initToken(this.db, this.cfg.accessToken, now, this.cfg.loginMode === 'instagram');
    if (this.db.switchedToLive(this.cfg.dryRun, now)) {
      this.db.clearDryRunHistory();
      log('info', 'dry run switched off: cleared dry-run sends and daily triggers');
    }
    if (!this.db.getKv('poll_since')) this.db.setKv('poll_since', String(now), now);
    this.ownUserId = this.cfg.igUserId || this.db.getKv('ig_user_id') || '';
    if (!this.ownUserId) await this.readAccount();
    await this.ensureSubscribed();
  }

  /** Unified login: the account must be subscribed to the app's webhooks through the API (done once, retried by cron). */
  private async ensureSubscribed(): Promise<void> {
    if (!this.graph || this.cfg.loginMode !== 'unified' || !this.ownUserId) return;
    if (this.db.getKv('webhooks_subscribed') === this.ownUserId) return;
    try {
      await this.graph.subscribeWebhooks(WEBHOOK_FIELDS);
      this.db.setKv('webhooks_subscribed', this.ownUserId, Date.now());
      log('info', 'subscribed the Instagram account to webhooks', { fields: WEBHOOK_FIELDS });
    } catch (e) {
      log('error', 'could not subscribe the account to webhooks', { error: String(e) });
    }
  }

  /** Reads our account with the real token (also in dry run, so the token and webhooks can be tested before going live). */
  private async readAccount(): Promise<void> {
    if (!this.graph) return;
    try {
      const me = await this.graph.getMe();
      if (!this.cfg.igUserId) this.ownUserId = me.userId;
      this.db.setKv('ig_user_id', this.ownUserId, Date.now());
      this.db.setKv('ig_username', me.username, Date.now());
      log('info', 'connected to Instagram', { username: me.username, userId: this.ownUserId, dryRun: this.cfg.dryRun, loginMode: this.cfg.loginMode });
    } catch (e) {
      log('error', 'could not read the Instagram account (check IG_ACCESS_TOKEN)', { error: String(e) });
    }
  }

  /** Called by the Worker for each signed webhook. */
  async handleWebhook(body: unknown): Promise<void> {
    this.engine.handleWebhook(body);
    await this.scheduleAlarm();
  }

  async adminHtml(): Promise<string> {
    return renderAdmin(this.db, this.cfg, Date.now());
  }

  /** Dashboard: the automations as stored. */
  async getAutomations(): Promise<FlowsFile> {
    return this.flows.file;
  }

  /** Dashboard: validates and stores automations; they apply to the next comment. */
  async saveAutomations(file: FlowsFile): Promise<{ errors: string[] }> {
    const r = saveFlows(this.db, file, Date.now());
    if (r.flows) this.flows = r.flows;
    return { errors: r.errors };
  }

  /** Dashboard: recent posts and reels, to limit an automation to some of them. */
  async listMedia(): Promise<MediaItem[]> {
    if (!this.graph) throw new Error('No access token');
    if (!this.ownUserId) await this.readAccount();
    return this.graph.listMediaDetails(30);
  }

  /** Called by the cron trigger: token refresh check, backup comment poll. */
  async cron(): Promise<void> {
    if (!this.ownUserId) await this.readAccount();
    await this.ensureSubscribed();
    if (!this.cfg.dryRun) {
      await this.scheduler.checkToken();
      if (this.cfg.pollIntervalMinutes > 0) await this.scheduler.pollComments();
    }
    await this.scheduleAlarm();
  }

  /** Sends due jobs, then sets the alarm for the next one. */
  override async alarm(): Promise<void> {
    for (let i = 0; i < JOBS_PER_ALARM; i++) {
      const r = await this.runner.runOnce();
      if (r === 'idle') break;
      if (r === 'capped') {
        await this.ctx.storage.setAlarm(Date.now() + CAPPED_RETRY_MS);
        return;
      }
    }
    await this.scheduleAlarm();
  }

  private async scheduleAlarm(): Promise<void> {
    const next = this.db.nextRunAt();
    if (next === undefined) return;
    const at = Math.max(next, Date.now());
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > at) await this.ctx.storage.setAlarm(at);
  }
}

function bot(env: Env) {
  return env.BOT.get(env.BOT.idFromName('main'));
}

export default {
  async fetch(req, env) {
    const vars = env as unknown as Record<string, unknown>;
    let cfg: Config;
    try {
      cfg = loadConfig(vars);
    } catch (e) {
      // Secrets not added yet: the privacy and data-deletion pages (which Meta checks during app setup) still work.
      const path = new URL(req.url).pathname;
      const missing = String((e as Error).message);
      if (path === '/health') return Response.json({ ok: false, configured: false, error: missing }, { status: 503 });
      if (path !== '/privacy' && path !== '/data-deletion' && path !== '/') {
        return new Response('Bot is not configured yet: add the secrets (see README).', { status: 503 });
      }
      cfg = loadConfig(vars, { requireSecrets: false });
    }
    return handleRequest(req, {
      cfg,
      log,
      handleWebhook: (body) => bot(env).handleWebhook(body),
      adminHtml: () => bot(env).adminHtml(),
      automations: {
        get: () => bot(env).getAutomations(),
        save: (file) => bot(env).saveAutomations(file),
        media: () => bot(env).listMedia(),
      },
    });
  },

  async scheduled(_event, env, ctx) {
    try {
      loadConfig(env as unknown as Record<string, unknown>);
    } catch {
      return; // secrets not set yet: nothing to do
    }
    ctx.waitUntil(bot(env).cron());
  },
} satisfies ExportedHandler<Env>;
