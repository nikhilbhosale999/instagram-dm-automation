// Sends queued jobs one at a time, respecting our hourly cap, Meta's 24-hour window and the 7-day private-reply limit.

import type { Db, Job } from './db.ts';
import type { Flow, FlowSet, Step, TemplateVars } from './flows.ts';
import { isLink, parseDuration, payloadFor, render, usesName } from './flows.ts';
import type { IgClient, OutMessage } from './instagram.ts';
import { GraphError } from './instagram.ts';
import type { Logger } from './log.ts';
import type { PublicReplyJob, StepJob, TextJob } from './engine.ts';
import { DAY, PRIORITY } from './engine.ts';

const WINDOW_MS = DAY - 5 * 60_000; // 24-hour window, minus a 5-minute safety margin
const PRIVATE_REPLY_MS = 7 * DAY - 10 * 60_000; // 7 days, minus a 10-minute margin
const MAX_ATTEMPTS = 5;

export interface WorkerDeps {
  db: Db;
  flows: () => FlowSet;
  ig: IgClient;
  maxSendsPerHour: number;
  now: () => number;
  log: Logger;
}

type Outcome = { status: 'done' | 'skipped'; note?: string };

class Skip extends Error {}

export function buildMessage(flow: Flow, step: Step, vars: TemplateVars): OutMessage {
  const text = render(step.text, vars);
  if (step.quickReplies?.length) {
    return {
      text,
      quick_replies: step.quickReplies.map((q) => ({ content_type: 'text' as const, title: render(q.title, vars), payload: payloadFor(flow.id, q.next) })),
    };
  }
  if (step.buttons?.length) {
    const buttons = step.buttons.map((b) =>
      isLink(b) ? { type: 'web_url', url: b.url, title: b.title } : { type: 'postback', title: b.title, payload: payloadFor(flow.id, b.next) },
    );
    if (step.buttonStyle === 'generic') {
      const [first = '', ...rest] = text.split('\n');
      const subtitle = rest.join(' ').trim();
      const element: Record<string, unknown> = { title: first.slice(0, 80), buttons };
      if (subtitle) element.subtitle = subtitle.slice(0, 80);
      return { attachment: { type: 'template', payload: { template_type: 'generic', elements: [element] } } };
    }
    return { attachment: { type: 'template', payload: { template_type: 'button', text, buttons } } };
  }
  return { text };
}

export class Worker {
  private readonly d: WorkerDeps;
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;
  private lastCapLog = 0;

  constructor(deps: WorkerDeps) {
    this.d = deps;
  }

  start(): void {
    this.stopped = false;
    this.schedule(0);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.tick(), ms);
  }

  private async tick(): Promise<void> {
    let delay = 1000;
    try {
      if ((await this.runOnce()) === 'ran') delay = 250; // short pause between sends
    } catch (e) {
      this.d.log('error', 'worker tick failed', { error: String(e) });
    }
    this.schedule(delay);
  }

  /** Runs at most one due job. */
  async runOnce(): Promise<'idle' | 'ran' | 'capped'> {
    const { db, log } = this.d;
    const now = this.d.now();
    const job = db.nextDueJob(now);
    if (!job) return 'idle';

    const sent = db.sentInLastHour(now);
    if (sent >= this.d.maxSendsPerHour) {
      if (now - this.lastCapLog > 5 * 60_000) {
        this.lastCapLog = now;
        log('warn', 'hourly send cap reached; jobs are waiting', { sent, cap: this.d.maxSendsPerHour });
      }
      return 'capped';
    }

    const attempts = job.attempts + 1;
    db.updateJob(job.id, { status: 'running', attempts }, now);
    try {
      const out = await this.process(job);
      db.updateJob(job.id, { status: out.status, error: out.note ?? null }, this.d.now());
    } catch (e) {
      const t = this.d.now();
      const retry = e instanceof GraphError ? e.retryable : !(e instanceof Skip);
      if (retry && attempts < MAX_ATTEMPTS) {
        const wait = Math.min(30_000 * 2 ** (attempts - 1), 30 * 60_000);
        db.updateJob(job.id, { status: 'pending', runAt: t + wait, error: String(e) }, t);
        log('warn', 'send failed, will retry', { jobId: job.id, attempts, retryInMs: wait, error: String(e) });
      } else {
        db.updateJob(job.id, { status: 'failed', error: String(e) }, t);
        log('error', 'send failed for good', { jobId: job.id, kind: job.kind, error: String(e) });
        this.onFailed(job, String(e), t);
      }
    }
    return 'ran';
  }

  private async process(job: Job): Promise<Outcome> {
    switch (job.kind) {
      case 'step':
        return this.processStep(job, JSON.parse(job.payload) as StepJob);
      case 'public_reply': {
        const p = JSON.parse(job.payload) as PublicReplyJob;
        const id = await this.d.ig.replyToComment(p.commentId, p.text);
        this.d.db.recordSend({ jobId: job.id, kind: 'public_reply', target: p.commentId, flowId: p.flowId, status: 'sent', detail: id }, this.d.now());
        return { status: 'done' };
      }
      case 'text': {
        const p = JSON.parse(job.payload) as TextJob;
        const skip = this.windowProblem(p.igsid, { ignorePause: true });
        if (skip) return this.skip(job, 'dm', p.igsid, undefined, undefined, skip);
        const id = await this.d.ig.sendMessage(p.igsid, { text: p.text });
        this.d.db.recordSend({ jobId: job.id, kind: 'dm', target: p.igsid, status: 'sent', detail: id }, this.d.now());
        return { status: 'done' };
      }
      default:
        return { status: 'skipped', note: `unknown job kind ${job.kind}` };
    }
  }

  private async processStep(job: Job, p: StepJob): Promise<Outcome> {
    const { db, ig, log } = this.d;
    const now = this.d.now();
    const flow = this.d.flows().get(p.flowId);
    const step = flow?.steps[p.stepId];
    const target = p.via === 'private_reply' ? p.commentId! : p.igsid;
    if (!flow || !step) return this.skip(job, p.via, target, p.flowId, p.stepId, 'flow or step no longer exists');

    if (p.via === 'private_reply') {
      if (db.hasPrivateReply(target)) return this.skip(job, p.via, target, flow.id, p.stepId, 'comment already answered');
      if (now - (p.commentAt ?? now) >= PRIVATE_REPLY_MS) throw new Skip('comment is older than 7 days');
    } else {
      const problem = this.windowProblem(p.igsid, { ignorePause: false });
      if (problem) return this.skip(job, p.via, target, flow.id, p.stepId, problem);
    }

    let contact = db.getContact(p.igsid);
    const wantsName = usesName(step.text) || step.quickReplies?.some((q) => usesName(q.title));
    // Profile lookups only work after the person has messaged or tapped, so only try on DM steps.
    if (p.via === 'dm' && wantsName && !contact?.name) {
      try {
        const prof = await ig.getProfile(p.igsid);
        contact = db.upsertContact(p.igsid, { name: prof.name, username: prof.username }, now);
      } catch (e) {
        log('warn', 'profile lookup failed; using fallback greeting', { igsid: p.igsid, error: String(e) });
      }
    }

    const message = buildMessage(flow, step, { name: contact?.name, username: contact?.username });
    const id = p.via === 'private_reply' ? await ig.sendPrivateReply(target, message) : await ig.sendMessage(target, message);
    const t = this.d.now();
    db.recordSend({ jobId: job.id, kind: p.via, target, flowId: flow.id, stepId: p.stepId, status: 'sent', detail: id }, t);

    if (step.then) {
      const next: StepJob = { flowId: flow.id, stepId: step.then.next, via: 'dm', igsid: p.igsid };
      db.enqueue('step', next, { runAt: t + parseDuration(step.then.after), priority: PRIORITY.dm }, t);
    }
    return { status: 'done' };
  }

  /** Why a DM cannot be sent now, or undefined when it can. */
  private windowProblem(igsid: string, opts: { ignorePause: boolean }): string | undefined {
    const now = this.d.now();
    const c = this.d.db.getContact(igsid);
    if (!c?.last_user_action_at || now - c.last_user_action_at >= WINDOW_MS) return '24-hour window closed';
    if (c.opted_out && !opts.ignorePause) return 'contact opted out';
    if (c.paused_until > now && !opts.ignorePause) return 'paused for a human reply';
    return undefined;
  }

  private skip(job: Job, kind: string, target: string, flowId: string | undefined, stepId: string | undefined, why: string): Outcome {
    this.d.db.recordSend({ jobId: job.id, kind, target, flowId, stepId, status: 'skipped', detail: why }, this.d.now());
    this.d.log('info', 'send skipped', { jobId: job.id, why });
    return { status: 'skipped', note: why };
  }

  private onFailed(job: Job, error: string, now: number): void {
    const { db } = this.d;
    const p = JSON.parse(job.payload) as Partial<StepJob & PublicReplyJob & TextJob>;
    const kind = job.kind === 'step' ? (p.via ?? 'dm') : job.kind === 'text' ? 'dm' : job.kind;
    const target = (kind === 'private_reply' || kind === 'public_reply' ? p.commentId : p.igsid) ?? '?';
    db.recordSend({ jobId: job.id, kind, target, flowId: p.flowId, stepId: p.stepId, status: 'failed', detail: error }, now);

    // The DM could not reach the commenter: ask them publicly to message us instead.
    if (job.kind === 'step' && p.via === 'private_reply' && p.commentId && p.flowId) {
      const fallback = this.d.flows().get(p.flowId)?.fallbackPublicReply;
      if (fallback) {
        const reply: PublicReplyJob = { commentId: p.commentId, text: fallback, flowId: p.flowId };
        db.enqueue('public_reply', reply, { runAt: now, priority: PRIORITY.publicReply }, now);
      }
    }
  }
}
