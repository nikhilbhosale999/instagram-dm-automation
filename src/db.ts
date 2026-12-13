// SQLite storage: events, contacts, the job queue and the send log.
// Runs on Cloudflare Durable Object storage (DoSqlDriver) or Node's built-in node:sqlite (see node-sqlite.ts).

/** The few SQL calls the app needs, so the same code runs on both runtimes. */
export interface SqlDriver {
  /** Runs one statement and returns all result rows. */
  all<T>(sql: string, ...args: SqlValue[]): T[];
}
export type SqlValue = string | number | null;

/** Cloudflare Durable Object storage: ctx.storage.sql. */
export interface DoSqlStorage {
  exec(query: string, ...bindings: unknown[]): { toArray(): unknown[] };
}

export class DoSqlDriver implements SqlDriver {
  private readonly sql: DoSqlStorage;
  constructor(sql: DoSqlStorage) {
    this.sql = sql;
  }
  all<T>(query: string, ...args: SqlValue[]): T[] {
    return this.sql.exec(query, ...args).toArray() as T[];
  }
}

const SCHEMA = [
  `create table if not exists events (
    id text primary key,            -- e.g. comment:<id>, mid:<id>
    kind text not null,
    payload text not null,
    received_at integer not null
  )`,
  `create table if not exists contacts (
    igsid text primary key,         -- Instagram-scoped user ID
    username text,
    name text,
    last_user_action_at integer,    -- opens the 24-hour messaging window
    opted_out integer not null default 0,
    paused_until integer not null default 0,  -- automation paused while a human handles the chat
    created_at integer not null,
    updated_at integer not null
  )`,
  `create table if not exists triggers (
    igsid text not null,
    flow_id text not null,
    day text not null,              -- YYYY-MM-DD (UTC): one flow start per person per flow per day
    primary key (igsid, flow_id, day)
  )`,
  `create table if not exists jobs (
    id integer primary key autoincrement,
    kind text not null,             -- step | public_reply | text
    payload text not null,
    priority integer not null default 0,  -- higher runs first
    run_at integer not null,
    attempts integer not null default 0,
    status text not null default 'pending', -- pending | running | done | skipped | failed
    last_error text,
    created_at integer not null,
    updated_at integer not null
  )`,
  `create index if not exists jobs_due on jobs(status, run_at)`,
  `create table if not exists sends (
    id integer primary key autoincrement,
    job_id integer,
    kind text not null,             -- private_reply | dm | public_reply
    target text not null,           -- comment ID or IGSID
    flow_id text,
    step_id text,
    status text not null,           -- sent | failed | skipped
    detail text,
    created_at integer not null
  )`,
  `create index if not exists sends_created on sends(created_at)`,
  `create table if not exists kv (
    k text primary key,
    v text not null,
    updated_at integer not null
  )`,
];

export interface Contact {
  igsid: string;
  username: string | null;
  name: string | null;
  last_user_action_at: number | null;
  opted_out: number;
  paused_until: number;
}

export interface Job {
  id: number;
  kind: string;
  payload: string;
  priority: number;
  run_at: number;
  attempts: number;
  status: string;
  last_error: string | null;
}

export class Db {
  private readonly d: SqlDriver;

  constructor(driver: SqlDriver) {
    this.d = driver;
    for (const stmt of SCHEMA) this.d.all(stmt);
    // A crash mid-send leaves jobs as 'running'; put them back in the queue.
    this.d.all(`update jobs set status = 'pending' where status = 'running'`);
  }

  all<T>(sql: string, ...args: SqlValue[]): T[] {
    return this.d.all<T>(sql, ...args);
  }

  get<T>(sql: string, ...args: SqlValue[]): T | undefined {
    return this.d.all<T>(sql, ...args)[0];
  }

  /** Records an event ID. Returns false when it was already seen (duplicate webhook or poll). */
  recordEvent(id: string, kind: string, payload: unknown, now: number): boolean {
    return this.all('insert or ignore into events (id, kind, payload, received_at) values (?, ?, ?, ?) returning 1', id, kind, JSON.stringify(payload), now).length > 0;
  }

  getContact(igsid: string): Contact | undefined {
    return this.get<Contact>('select * from contacts where igsid = ?', igsid);
  }

  upsertContact(igsid: string, fields: { username?: string; name?: string; userActionAt?: number }, now: number): Contact {
    this.all(
      `insert into contacts (igsid, username, name, last_user_action_at, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?)
       on conflict(igsid) do update set
         username = coalesce(excluded.username, contacts.username),
         name = coalesce(excluded.name, contacts.name),
         last_user_action_at = max(coalesce(contacts.last_user_action_at, 0), coalesce(excluded.last_user_action_at, 0)),
         updated_at = excluded.updated_at`,
      igsid, fields.username ?? null, fields.name ?? null, fields.userActionAt ?? null, now, now,
    );
    return this.getContact(igsid)!;
  }

  setContactFlags(igsid: string, flags: { optedOut?: boolean; pausedUntil?: number }, now: number): void {
    if (flags.optedOut !== undefined) this.all('update contacts set opted_out = ?, updated_at = ? where igsid = ?', flags.optedOut ? 1 : 0, now, igsid);
    if (flags.pausedUntil !== undefined) this.all('update contacts set paused_until = ?, updated_at = ? where igsid = ?', flags.pausedUntil, now, igsid);
  }

  /** Returns false when this person already started this flow today. */
  claimDailyTrigger(igsid: string, flowId: string, now: number): boolean {
    const day = new Date(now).toISOString().slice(0, 10);
    return this.all('insert or ignore into triggers (igsid, flow_id, day) values (?, ?, ?) returning 1', igsid, flowId, day).length > 0;
  }

  /**
   * Called once when the bot goes from dry run to live: forgets dry-run sends and daily triggers,
   * so people who tested during dry run (and their comments) get real messages.
   */
  clearDryRunHistory(): void {
    this.all("delete from sends where detail like 'dry-%'");
    this.all('delete from triggers');
  }

  /** Remembers the current mode; returns true when the previous start was a dry run and this one is live. */
  switchedToLive(dryRun: boolean, now: number): boolean {
    const prev = this.getKv('last_dry_run');
    this.setKv('last_dry_run', String(dryRun), now);
    return prev !== 'false' && !dryRun; // unknown counts as dry run: harmless when there is nothing to clear
  }

  enqueue(kind: string, payload: unknown, opts: { runAt: number; priority: number }, now: number): number {
    const row = this.get<{ id: number }>(
      'insert into jobs (kind, payload, priority, run_at, created_at, updated_at) values (?, ?, ?, ?, ?, ?) returning id',
      kind, JSON.stringify(payload), opts.priority, opts.runAt, now, now,
    );
    return row!.id;
  }

  nextDueJob(now: number): Job | undefined {
    return this.get<Job>(`select * from jobs where status = 'pending' and run_at <= ? order by priority desc, run_at asc, id asc limit 1`, now);
  }

  nextRunAt(): number | undefined {
    return this.get<{ t: number | null }>(`select min(run_at) as t from jobs where status = 'pending'`)?.t ?? undefined;
  }

  updateJob(id: number, fields: { status: string; attempts?: number; runAt?: number; error?: string | null }, now: number): void {
    this.all(
      `update jobs set status = ?, attempts = coalesce(?, attempts), run_at = coalesce(?, run_at), last_error = ?, updated_at = ? where id = ?`,
      fields.status, fields.attempts ?? null, fields.runAt ?? null, fields.error ?? null, now, id,
    );
  }

  recordSend(row: { jobId?: number; kind: string; target: string; flowId?: string; stepId?: string; status: string; detail?: string }, now: number): void {
    this.all(
      'insert into sends (job_id, kind, target, flow_id, step_id, status, detail, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)',
      row.jobId ?? null, row.kind, row.target, row.flowId ?? null, row.stepId ?? null, row.status, row.detail ?? null, now,
    );
  }

  sentInLastHour(now: number): number {
    return this.get<{ n: number }>(`select count(*) as n from sends where status = 'sent' and created_at > ?`, now - 3_600_000)!.n;
  }

  hasPrivateReply(commentId: string): boolean {
    return !!this.get(`select 1 as x from sends where kind = 'private_reply' and target = ? and status = 'sent'`, commentId);
  }

  getKv(k: string): string | undefined {
    return this.get<{ v: string }>('select v from kv where k = ?', k)?.v;
  }

  setKv(k: string, v: string, now: number): void {
    this.all('insert into kv (k, v, updated_at) values (?, ?, ?) on conflict(k) do update set v = excluded.v, updated_at = excluded.updated_at', k, v, now);
  }
}
