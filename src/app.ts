// HTTP routes as a web-standard (Request → Response) handler, shared by the Cloudflare Worker and the Node server:
// Meta webhook (verify + receive), health check, admin log page, privacy and data-deletion pages.

import { createHash, timingSafeEqual } from 'node:crypto';
import type { Config } from './config.ts';
import type { Logger } from './log.ts';
import { verifySignature } from './signature.ts';
import { renderDataDeletion, renderPrivacy } from './pages.ts';
import { renderAutomations } from './dashboard.ts';
import type { FlowsFile } from './flows.ts';
import type { MediaItem } from './instagram.ts';

export const MAX_BODY = 1024 * 1024;

export interface AppDeps {
  cfg: Config;
  log: Logger;
  /** Stores the webhook's events and queues the replies. */
  handleWebhook(body: unknown): Promise<void>;
  /** The admin log page's HTML. */
  adminHtml(): Promise<string>;
  /** Automations dashboard: read, save (validated), and the account's recent posts. */
  automations: {
    get(): Promise<FlowsFile>;
    save(file: FlowsFile): Promise<{ errors: string[] }>;
    media(): Promise<MediaItem[]>;
  };
}

function text(status: number, body: string, type = 'text/plain; charset=utf-8', extra: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...extra } });
}

function sameSecret(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

function adminAllowed(req: Request, cfg: Config): boolean {
  const h = req.headers.get('authorization') ?? '';
  if (!h.startsWith('Basic ')) return false;
  const decoded = Buffer.from(h.slice(6), 'base64').toString('utf8');
  const i = decoded.indexOf(':');
  if (i < 0) return false;
  const userOk = sameSecret(decoded.slice(0, i), cfg.adminUser);
  const passOk = sameSecret(decoded.slice(i + 1), cfg.adminPassword);
  return userOk && passOk;
}

export async function handleRequest(req: Request, deps: AppDeps): Promise<Response> {
  const { cfg, log } = deps;
  const url = new URL(req.url);
  try {
    if (url.pathname === '/webhook' && req.method === 'GET') {
      // Meta calls this once when the webhook URL is saved in the app dashboard.
      const ok = url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === cfg.verifyToken;
      if (!ok) return text(403, 'forbidden');
      return text(200, url.searchParams.get('hub.challenge') ?? '');
    }

    if (url.pathname === '/webhook' && req.method === 'POST') {
      if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return text(413, 'too large');
      const raw = Buffer.from(await req.arrayBuffer());
      if (raw.length > MAX_BODY) return text(413, 'too large');
      if (!verifySignature(raw, req.headers.get('x-hub-signature-256') ?? undefined, cfg.appSecret)) {
        log('warn', 'webhook with bad signature rejected');
        return text(401, 'bad signature');
      }
      // Save first, answer second: if this throws, Meta retries and duplicates are dropped by event ID.
      await deps.handleWebhook(JSON.parse(raw.toString('utf8')));
      return text(200, 'EVENT_RECEIVED');
    }

    if (url.pathname === '/health') return text(200, JSON.stringify({ ok: true, dryRun: cfg.dryRun }), 'application/json');
    if (url.pathname === '/privacy') return text(200, renderPrivacy(cfg), 'text/html; charset=utf-8');
    if (url.pathname === '/data-deletion') return text(200, renderDataDeletion(cfg), 'text/html; charset=utf-8');

    if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
      if (!adminAllowed(req, cfg)) return text(401, 'login required', 'text/plain', { 'WWW-Authenticate': 'Basic realm="bot admin"' });
      const noStore = { 'Cache-Control': 'no-store' };
      if (url.pathname === '/admin' && req.method === 'GET') return text(200, await deps.adminHtml(), 'text/html; charset=utf-8', noStore);
      if (url.pathname === '/admin/automations' && req.method === 'GET') return text(200, renderAutomations(cfg), 'text/html; charset=utf-8', noStore);
      if (url.pathname.startsWith('/admin/api/')) {
        // Only the dashboard's own scripts send this header; a form on another site cannot (it would need a CORS preflight).
        if (req.headers.get('x-requested-with') !== 'dashboard') return text(403, 'forbidden');
        if (url.pathname === '/admin/api/flows' && req.method === 'GET') return text(200, JSON.stringify(await deps.automations.get()), 'application/json', noStore);
        if (url.pathname === '/admin/api/flows' && req.method === 'PUT') {
          const raw = await req.text();
          if (raw.length > MAX_BODY) return text(413, 'too large');
          let file: FlowsFile;
          try {
            file = JSON.parse(raw) as FlowsFile;
          } catch {
            return text(400, JSON.stringify({ errors: ['not valid JSON'] }), 'application/json');
          }
          const r = await deps.automations.save(file);
          if (!r.errors.length) log('info', 'automations saved from the dashboard', { flows: file.flows.map((f) => f.id) });
          return text(r.errors.length ? 400 : 200, JSON.stringify(r), 'application/json', noStore);
        }
        if (url.pathname === '/admin/api/media' && req.method === 'GET') {
          try {
            return text(200, JSON.stringify(await deps.automations.media()), 'application/json', noStore);
          } catch (e) {
            log('warn', 'could not list posts for the dashboard', { error: String(e) });
            return text(502, JSON.stringify({ error: 'Could not load your posts from Instagram.' }), 'application/json');
          }
        }
      }
      return text(404, 'not found');
    }

    if (url.pathname === '/') return text(200, 'ok');
    return text(404, 'not found');
  } catch (e) {
    log('error', 'request failed', { path: url.pathname, error: String(e) });
    return text(500, 'error');
  }
}
