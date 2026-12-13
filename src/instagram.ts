// Graph API client for both Instagram API setups, plus a dry-run stand-in that sends nothing.
// - unified:   Instagram API with Unified login, graph.facebook.com, endpoints on the account ID (no /me).
// - instagram: Instagram API with Instagram login, graph.instagram.com, /me endpoints, ig_refresh_token.

import type { Logger } from './log.ts';

/** The `message` object of a Send API call. */
export type OutMessage =
  | { text: string; quick_replies?: { content_type: 'text'; title: string; payload: string }[] }
  | { attachment: { type: 'template'; payload: Record<string, unknown> } };

/** A post or reel, for picking where an automation runs. */
export interface MediaItem { id: string; caption?: string; type?: string; permalink?: string; thumbnail?: string; timestamp?: string }

export interface IgComment { id: string; text: string; timestamp: number; fromId?: string; fromUsername?: string }

export interface IgClient {
  sendMessage(igsid: string, message: OutMessage): Promise<string>;
  sendPrivateReply(commentId: string, message: OutMessage): Promise<string>;
  replyToComment(commentId: string, text: string): Promise<string>;
  getProfile(igsid: string): Promise<{ name?: string; username?: string }>;
  getMe(): Promise<{ userId: string; username: string }>;
  refreshToken(): Promise<{ accessToken: string; expiresInSeconds: number }>;
  /** Unified login only: subscribes the account to this app's webhooks (Instagram login does this in the dashboard). */
  subscribeWebhooks(fields: string[]): Promise<void>;
  listRecentMedia(limit: number): Promise<{ id: string }[]>;
  listComments(mediaId: string): Promise<IgComment[]>;
}

export class GraphError extends Error {
  readonly status: number;
  readonly code: number | undefined;
  readonly subcode: number | undefined;

  constructor(status: number, body: { error?: { message?: string; code?: number; error_subcode?: number } } | undefined) {
    super(`Graph API ${status}: ${body?.error?.message ?? 'unknown error'} (code ${body?.error?.code ?? '?'}${body?.error?.error_subcode ? `/${body.error.error_subcode}` : ''})`);
    this.status = status;
    this.code = body?.error?.code;
    this.subcode = body?.error?.error_subcode;
  }

  /** Temporary problems worth retrying: server errors and rate limits. */
  get retryable(): boolean {
    if (this.status >= 500 || this.status === 429) return true;
    return [1, 2, 4, 17, 32, 341, 613, 80002, 80006].includes(this.code ?? -1);
  }
}

export class GraphClient implements IgClient {
  private readonly base: string;
  private readonly version: string;
  private readonly getToken: () => string;
  private readonly getUserId: () => string;
  readonly mode: 'unified' | 'instagram';

  constructor(opts: { baseUrl: string; version: string; getToken: () => string; getUserId: () => string; mode?: 'unified' | 'instagram' }) {
    this.mode = opts.mode ?? 'instagram';
    this.base = opts.baseUrl.replace(/\/$/, '');
    this.version = opts.version;
    this.getToken = opts.getToken;
    this.getUserId = opts.getUserId;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.base}/${this.version}/${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.getToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => undefined)) as T & { error?: { message?: string; code?: number } };
    if (!res.ok || json?.error) throw new GraphError(res.status, json);
    return json;
  }

  /** The account's own node: its ID, or /me on Instagram login before the ID is known. Unified login has no /me for the account. */
  private self(): string {
    const id = this.getUserId();
    if (id) return encodeURIComponent(id);
    if (this.mode === 'unified') throw new Error('Instagram account ID is not known yet (Unified login has no /me for it)');
    return 'me';
  }

  private messagesPath(): string {
    return `${this.self()}/messages`;
  }

  async sendMessage(igsid: string, message: OutMessage): Promise<string> {
    const r = await this.call<{ message_id?: string }>('POST', this.messagesPath(), { recipient: { id: igsid }, message });
    return r.message_id ?? '';
  }

  async sendPrivateReply(commentId: string, message: OutMessage): Promise<string> {
    const r = await this.call<{ message_id?: string }>('POST', this.messagesPath(), { recipient: { comment_id: commentId }, message });
    return r.message_id ?? '';
  }

  async replyToComment(commentId: string, text: string): Promise<string> {
    const r = await this.call<{ id?: string }>('POST', `${encodeURIComponent(commentId)}/replies`, { message: text });
    return r.id ?? '';
  }

  async getProfile(igsid: string): Promise<{ name?: string; username?: string }> {
    return this.call('GET', `${encodeURIComponent(igsid)}?fields=name,username`);
  }

  async getMe(): Promise<{ userId: string; username: string }> {
    if (this.mode === 'unified') {
      const a = await this.call<{ data?: { id: string; username?: string }[] }>('GET', 'me/assigned_instagram_accounts?fields=id,username');
      const first = a.data?.[0];
      if (!first) throw new Error('The token has no Instagram account assigned: generate it again and share the account during login');
      return { userId: String(first.id), username: first.username ?? '' };
    }
    const r = await this.call<{ user_id?: string; id?: string; username: string }>('GET', 'me?fields=user_id,username');
    return { userId: String(r.user_id ?? r.id), username: r.username };
  }

  async refreshToken(): Promise<{ accessToken: string; expiresInSeconds: number }> {
    if (this.mode === 'unified') throw new Error('Unified login tokens are not refreshed with ig_refresh_token');
    // This endpoint takes the token as a query parameter and has no API version in its path.
    const url = `${this.base}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(this.getToken())}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    const json = (await res.json().catch(() => undefined)) as { access_token?: string; expires_in?: number; error?: { message?: string; code?: number } };
    if (!res.ok || !json?.access_token) throw new GraphError(res.status, json);
    return { accessToken: json.access_token, expiresInSeconds: json.expires_in ?? 0 };
  }

  async listRecentMedia(limit: number): Promise<{ id: string }[]> {
    const r = await this.call<{ data: { id: string }[] }>('GET', `${this.self()}/media?fields=id,timestamp&limit=${limit}`);
    return r.data ?? [];
  }

  async listMediaDetails(limit: number): Promise<MediaItem[]> {
    const r = await this.call<{ data?: { id: string; caption?: string; media_type?: string; media_product_type?: string; permalink?: string; thumbnail_url?: string; media_url?: string; timestamp?: string }[] }>(
      'GET',
      `${this.self()}/media?fields=id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp&limit=${limit}`,
    );
    return (r.data ?? []).map((m) => ({
      id: m.id,
      caption: m.caption,
      type: m.media_product_type === 'REELS' ? 'Reel' : m.media_type === 'CAROUSEL_ALBUM' ? 'Carousel' : m.media_type === 'VIDEO' ? 'Video' : 'Post',
      permalink: m.permalink,
      thumbnail: m.thumbnail_url ?? (m.media_type === 'IMAGE' || m.media_type === 'CAROUSEL_ALBUM' ? m.media_url : undefined),
      timestamp: m.timestamp,
    }));
  }

  async subscribeWebhooks(fields: string[]): Promise<void> {
    await this.call('POST', `${this.self()}/subscribed_apps?subscribed_fields=${encodeURIComponent(fields.join(','))}`);
  }

  async listComments(mediaId: string): Promise<IgComment[]> {
    const r = await this.call<{ data: { id: string; text?: string; timestamp: string; from?: { id: string; username?: string }; username?: string }[] }>(
      'GET',
      `${encodeURIComponent(mediaId)}/comments?fields=id,text,timestamp,from,username&limit=50`,
    );
    return (r.data ?? []).map((c) => ({
      id: c.id,
      text: c.text ?? '',
      timestamp: Date.parse(c.timestamp),
      fromId: c.from?.id,
      fromUsername: c.from?.username ?? c.username,
    }));
  }
}

/** Logs what would be sent; never calls Instagram. Used when DRY_RUN=true and in tests. */
export class DryRunClient implements IgClient {
  readonly sent: { kind: string; target: string; body: unknown }[] = [];
  private n = 0;
  private readonly log: Logger;
  profiles: Record<string, { name?: string; username?: string }> = {};

  constructor(log: Logger) {
    this.log = log;
  }

  private record(kind: string, target: string, body: unknown): string {
    this.sent.push({ kind, target, body });
    this.log('info', `DRY RUN would send ${kind}`, { target, body });
    return `dry-${++this.n}`;
  }

  async sendMessage(igsid: string, message: OutMessage) { return this.record('dm', igsid, message); }
  async sendPrivateReply(commentId: string, message: OutMessage) { return this.record('private_reply', commentId, message); }
  async replyToComment(commentId: string, text: string) { return this.record('public_reply', commentId, { text }); }
  async getProfile(igsid: string) { return this.profiles[igsid] ?? {}; }
  async getMe() { return { userId: 'dry-run-account', username: 'dry_run' }; }
  async refreshToken(): Promise<{ accessToken: string; expiresInSeconds: number }> { throw new Error('Token refresh is skipped in dry run'); }
  async listRecentMedia() { return []; }
  async subscribeWebhooks() {}
  async listComments() { return []; }
}
