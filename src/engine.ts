// Turns incoming webhook events (and polled comments) into queued jobs. Sending happens later, in the worker.

import type { Db } from './db.ts';
import type { FlowSet } from './flows.ts';
import { parsePayload } from './flows.ts';
import type { Logger } from './log.ts';

export const PRIORITY = { dm: 10, privateReply: 5, publicReply: 1 } as const;
export const DAY = 86_400_000;

export interface StepJob {
  flowId: string;
  stepId: string;
  via: 'private_reply' | 'dm';
  igsid: string;
  commentId?: string;
  /** When the comment was made; a private reply is allowed for 7 days after it. */
  commentAt?: number;
}
export interface PublicReplyJob { commentId: string; text: string; flowId?: string }
export interface TextJob { igsid: string; text: string }

export interface IncomingComment {
  id: string;
  text: string;
  fromId?: string;
  fromUsername?: string;
  mediaId?: string;
  createdAt: number;
  source: 'webhook' | 'poll';
}

export interface EngineDeps {
  db: Db;
  flows: () => FlowSet;
  ownUserId: () => string;
  now: () => number;
  log: Logger;
}

/** Meta sends some times in seconds and some in milliseconds. */
function toMs(t: unknown, fallback: number): number {
  const n = typeof t === 'number' ? t : Number(t);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return n < 1e12 ? n * 1000 : n;
}

function pick<T>(items: T[]): T | undefined {
  return items[Math.floor(Math.random() * items.length)];
}

export class Engine {
  private readonly d: EngineDeps;

  constructor(deps: EngineDeps) {
    this.d = deps;
  }

  /** Accepts a webhook body with object "instagram". Unknown fields are ignored. */
  handleWebhook(body: unknown): void {
    const b = body as { object?: string; entry?: unknown[] };
    if (b?.object !== 'instagram' || !Array.isArray(b.entry)) {
      this.d.log('warn', 'ignored webhook with unexpected shape', { object: b?.object });
      return;
    }
    for (const raw of b.entry) {
      const entry = raw as { time?: number; changes?: unknown[]; messaging?: unknown[] };
      for (const ch of entry.changes ?? []) {
        const change = ch as { field?: string; value?: Record<string, any> };
        if (change.field === 'comments' || change.field === 'live_comments') {
          const v = change.value ?? {};
          if (!v.id) continue;
          this.handleComment({
            id: String(v.id),
            text: String(v.text ?? ''),
            fromId: v.from?.id ? String(v.from.id) : undefined,
            fromUsername: v.from?.username,
            mediaId: v.media?.id ? String(v.media.id) : undefined,
            createdAt: toMs(v.timestamp ?? entry.time, this.d.now()),
            source: 'webhook',
          });
        }
      }
      for (const m of entry.messaging ?? []) this.handleMessaging(m as Record<string, any>);
    }
  }

  handleComment(c: IncomingComment): void {
    const { db, log } = this.d;
    const now = this.d.now();
    if (!db.recordEvent(`comment:${c.id}`, 'comment', c, now)) return; // already handled (webhook + poll overlap)
    if (!c.fromId) return log('warn', 'comment without sender ignored', { commentId: c.id });
    if (c.fromId === this.d.ownUserId()) return; // our own comment or reply

    const flow = this.d.flows().matchComment(c.text, c.mediaId);
    if (!flow) return;

    const contact = db.upsertContact(c.fromId, { username: c.fromUsername }, now);
    if (contact.opted_out) return log('info', 'opted-out commenter skipped', { flow: flow.id, igsid: c.fromId });
    if (!db.claimDailyTrigger(c.fromId, flow.id, now))
      return log('info', 'already sent this flow today', { flow: flow.id, igsid: c.fromId, commentId: c.id });

    if (now - c.createdAt >= 7 * DAY) {
      // Too old for a private reply: Meta allows them for 7 days only.
      if (flow.fallbackPublicReply) this.enqueuePublicReply(c.id, flow.fallbackPublicReply, flow.id, now);
      return;
    }

    const job: StepJob = { flowId: flow.id, stepId: flow.start, via: 'private_reply', igsid: c.fromId, commentId: c.id, commentAt: c.createdAt };
    db.enqueue('step', job, { runAt: now, priority: PRIORITY.privateReply }, now);
    const reply = pick(flow.publicReplies ?? []);
    if (reply) this.enqueuePublicReply(c.id, reply, flow.id, now);
    log('info', 'flow started from comment', { flow: flow.id, igsid: c.fromId, commentId: c.id, source: c.source });
  }

  private enqueuePublicReply(commentId: string, text: string, flowId: string, now: number): void {
    const job: PublicReplyJob = { commentId, text, flowId };
    this.d.db.enqueue('public_reply', job, { runAt: now, priority: PRIORITY.publicReply }, now);
  }

  private handleMessaging(m: Record<string, any>): void {
    const { db, log } = this.d;
    const now = this.d.now();
    const senderId = m.sender?.id ? String(m.sender.id) : undefined;
    if (!senderId || senderId === this.d.ownUserId()) return;
    if (m.message?.is_echo) return; // copies of messages we sent

    const mid: string | undefined = m.message?.mid ?? m.postback?.mid ?? m.reaction?.mid;
    if (mid && !db.recordEvent(`mid:${mid}:${m.postback ? 'pb' : m.reaction ? 'rx' : 'msg'}`, 'message', m, now)) return;
    if (!m.message && !m.postback && !m.reaction) return; // read receipts, seen events, etc.

    // Any message, button tap or reaction from the person opens a new 24-hour window.
    const at = toMs(m.timestamp, now);
    const contact = db.upsertContact(senderId, { userActionAt: Math.min(at, now) }, now);

    const payload: string | undefined = m.message?.quick_reply?.payload ?? m.postback?.payload;
    const target = parsePayload(payload);
    if (target) {
      if (!this.d.flows().get(target.flowId)?.steps[target.stepId])
        return log('warn', 'button tap for unknown flow step', { payload });
      const job: StepJob = { flowId: target.flowId, stepId: target.stepId, via: 'dm', igsid: senderId };
      db.enqueue('step', job, { runAt: now, priority: PRIORITY.dm }, now);
      return log('info', 'button tapped', { igsid: senderId, payload });
    }

    const text: string = m.message?.text ?? '';
    if (!text) return;
    const flows = this.d.flows();

    if (flows.isStop(text)) {
      db.setContactFlags(senderId, { optedOut: true }, now);
      this.enqueueText(senderId, flows.file.stopReply ?? 'Done. You will not get automated messages from us anymore. Send START to turn them back on.', now);
      return log('info', 'contact opted out', { igsid: senderId });
    }
    if (contact.opted_out) {
      if (text.trim().toLowerCase() === 'start') {
        db.setContactFlags(senderId, { optedOut: false }, now);
        this.enqueueText(senderId, 'You are back in. Comment or send a keyword any time.', now);
      }
      return;
    }
    if (flows.isHuman(text)) {
      db.setContactFlags(senderId, { pausedUntil: now + DAY }, now);
      this.enqueueText(senderId, flows.file.humanReply ?? 'Got it. A person from our team will reply here soon.', now);
      return log('warn', 'contact asked for a human', { igsid: senderId });
    }
    if (contact.paused_until > now) return; // a person is handling this chat

    const flow = flows.matchDm(text);
    if (!flow) return;
    if (!db.claimDailyTrigger(senderId, flow.id, now))
      return log('info', 'already sent this flow today', { flow: flow.id, igsid: senderId });
    const job: StepJob = { flowId: flow.id, stepId: flow.start, via: 'dm', igsid: senderId };
    db.enqueue('step', job, { runAt: now, priority: PRIORITY.dm }, now);
    log('info', 'flow started from DM', { flow: flow.id, igsid: senderId });
  }

  private enqueueText(igsid: string, text: string, now: number): void {
    const job: TextJob = { igsid, text };
    this.d.db.enqueue('text', job, { runAt: now, priority: PRIORITY.dm }, now);
  }
}
