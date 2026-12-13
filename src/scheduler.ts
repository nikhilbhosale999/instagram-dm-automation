// Background timers: refresh the access token before it expires, and poll recent comments as a backup for missed webhooks.

import { createHash } from 'node:crypto';
import type { Db } from './db.ts';
import type { Engine } from './engine.ts';
import { DAY } from './engine.ts';
import type { IgClient } from './instagram.ts';
import type { Logger } from './log.ts';

export interface SchedulerDeps {
  db: Db;
  ig: IgClient;
  engine: Engine;
  dryRun: boolean;
  /** Unified login tokens are not refreshed or given a 60-day expiry here. */
  refreshTokens?: boolean;
  pollIntervalMinutes: number;
  pollMediaLimit: number;
  now: () => number;
  log: Logger;
}

/**
 * Stores the token from .env in the database the first time we see it (or when it changes),
 * so refreshed tokens survive restarts without editing .env.
 */
export function initToken(db: Db, envToken: string, now: number, refreshable = true): void {
  if (!envToken) return;
  const fp = createHash('sha256').update(envToken).digest('hex').slice(0, 16);
  if (db.getKv('token_fp') === fp) return;
  db.setKv('access_token', envToken, now);
  db.setKv('token_fp', fp, now);
  db.setKv('token_obtained_at', String(now), now);
  // Instagram login long-lived tokens last 60 days; a Unified login token's expiry is set by its configuration.
  db.setKv('token_expires_at', refreshable ? String(now + 60 * DAY) : '', now);
}

export class Scheduler {
  private readonly d: SchedulerDeps;
  private timers: NodeJS.Timeout[] = [];
  private polling = false;

  constructor(deps: SchedulerDeps) {
    this.d = deps;
  }

  start(): void {
    if (this.d.dryRun) return; // nothing to refresh or poll without a real token
    void this.checkToken();
    this.timers.push(setInterval(() => void this.checkToken(), 6 * 3_600_000));
    if (this.d.pollIntervalMinutes > 0) {
      this.timers.push(setInterval(() => void this.pollComments(), this.d.pollIntervalMinutes * 60_000));
    }
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  /** Refreshes weekly. Meta only refreshes tokens that are at least 24 hours old and not yet expired. */
  async checkToken(): Promise<void> {
    const { db, ig, log } = this.d;
    if (this.d.refreshTokens === false) return;
    const now = this.d.now();
    const obtained = Number(db.getKv('token_obtained_at') ?? 0);
    const expires = Number(db.getKv('token_expires_at') ?? 0);
    if (now - obtained >= 7 * DAY) {
      try {
        const r = await ig.refreshToken();
        db.setKv('access_token', r.accessToken, now);
        db.setKv('token_obtained_at', String(now), now);
        db.setKv('token_expires_at', String(now + (r.expiresInSeconds || 60 * 86_400) * 1000), now);
        log('info', 'access token refreshed', { expiresInDays: Math.round((r.expiresInSeconds || 0) / 86_400) });
        return;
      } catch (e) {
        log('error', 'access token refresh failed', { error: String(e) });
      }
    }
    if (expires && expires - now < 7 * DAY) {
      log('error', 'access token expires within 7 days: generate a new one in the Meta app dashboard', { expiresAt: new Date(expires).toISOString() });
    }
  }

  /** Feeds recent comments through the same path as webhooks; already-seen comments are ignored. */
  async pollComments(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    const { db, ig, engine, log } = this.d;
    try {
      const since = Number(db.getKv('poll_since') ?? this.d.now());
      const media = await ig.listRecentMedia(this.d.pollMediaLimit);
      for (const m of media) {
        const comments = await ig.listComments(m.id);
        for (const c of comments) {
          // Never answer comments made before the bot was first switched on.
          if (c.timestamp < since) continue;
          engine.handleComment({ id: c.id, text: c.text, fromId: c.fromId, fromUsername: c.fromUsername, mediaId: m.id, createdAt: c.timestamp, source: 'poll' });
        }
      }
    } catch (e) {
      log('warn', 'comment poll failed', { error: String(e) });
    } finally {
      this.polling = false;
    }
  }
}
