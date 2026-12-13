// Settings from environment variables: .env for Node, wrangler.jsonc vars and secrets for Cloudflare.

export interface Config {
  port: number;
  /** App secret used to check the X-Hub-Signature-256 header on webhooks (Unified login: the Meta app secret from App settings > Basic). */
  appSecret: string;
  /** Any string we choose; Meta echoes it back when we register the webhook URL. */
  verifyToken: string;
  /**
   * 'unified' (default; new apps): Instagram API with Unified login on graph.facebook.com, business system user token.
   * 'instagram': the older Instagram API with Instagram login on graph.instagram.com (apps created before Meta's switch).
   */
  loginMode: 'unified' | 'instagram';
  /** Access token. Instagram login tokens are stored in the database and refreshed automatically; Unified login tokens are used as given. */
  accessToken: string;
  /** Our Instagram professional account ID. Looked up with /me at startup when empty. */
  igUserId: string;
  graphBaseUrl: string;
  graphVersion: string;
  /** When true, nothing is sent to Instagram; sends are only logged. */
  dryRun: boolean;
  adminUser: string;
  adminPassword: string;
  dbPath: string;
  flowsPath: string;
  /** Our own cap on outgoing messages per rolling hour (Meta allows 750 private replies an hour). */
  maxSendsPerHour: number;
  /** Backup poll for comments that webhooks missed. 0 turns it off. */
  pollIntervalMinutes: number;
  pollMediaLimit: number;
  businessName: string;
  contactEmail: string;
}

export type Env = Record<string, unknown>;

function str(env: Env, name: string, fallback = ''): string {
  const v = env[name];
  return (typeof v === 'string' ? v : fallback).trim();
}

function int(env: Env, name: string, fallback: number): number {
  const raw = env[name] as string | undefined;
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number, got "${raw}"`);
  return n;
}

function bool(env: Env, name: string, fallback: boolean): boolean {
  const raw = env[name] as string | undefined;
  if (raw === undefined || raw.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

/**
 * Reads settings from process.env (Node) or the Worker's env bindings (Cloudflare).
 * With requireSecrets: false, missing secrets are allowed (used to serve the public pages before setup).
 */
export function loadConfig(env: Env, opts: { requireSecrets?: boolean } = {}): Config {
  const loginMode = str(env, 'LOGIN_MODE', 'unified').toLowerCase();
  if (loginMode !== 'unified' && loginMode !== 'instagram') throw new Error(`LOGIN_MODE must be "unified" or "instagram", got "${loginMode}"`);
  const cfg: Config = {
    port: int(env, 'PORT', 3000),
    appSecret: str(env, 'IG_APP_SECRET'),
    verifyToken: str(env, 'WEBHOOK_VERIFY_TOKEN'),
    loginMode,
    accessToken: str(env, 'IG_ACCESS_TOKEN'),
    igUserId: str(env, 'IG_USER_ID'),
    graphBaseUrl: str(env, 'GRAPH_BASE_URL', loginMode === 'unified' ? 'https://graph.facebook.com' : 'https://graph.instagram.com'),
    graphVersion: str(env, 'GRAPH_API_VERSION', 'v24.0'),
    dryRun: bool(env, 'DRY_RUN', true),
    adminUser: str(env, 'ADMIN_USER', 'admin'),
    adminPassword: str(env, 'ADMIN_PASSWORD'),
    dbPath: str(env, 'DB_PATH', 'data/bot.db'),
    flowsPath: str(env, 'FLOWS_PATH', 'flows.json'),
    maxSendsPerHour: int(env, 'MAX_SENDS_PER_HOUR', 200),
    pollIntervalMinutes: int(env, 'POLL_INTERVAL_MINUTES', 5),
    pollMediaLimit: int(env, 'POLL_MEDIA_LIMIT', 10),
    businessName: str(env, 'BUSINESS_NAME', 'Our business'),
    contactEmail: str(env, 'CONTACT_EMAIL'),
  };

  const missing: string[] = [];
  if (!cfg.appSecret) missing.push('IG_APP_SECRET');
  if (!cfg.verifyToken) missing.push('WEBHOOK_VERIFY_TOKEN');
  if (!cfg.adminPassword) missing.push('ADMIN_PASSWORD');
  if (!cfg.dryRun && !cfg.accessToken) missing.push('IG_ACCESS_TOKEN (required when DRY_RUN=false)');
  if (missing.length && opts.requireSecrets !== false) throw new Error(`Missing settings: ${missing.join(', ')}. Locally: copy .env.example to .env. On Cloudflare: wrangler secret put <NAME>.`);
  if (cfg.maxSendsPerHour > 750) throw new Error('MAX_SENDS_PER_HOUR above 750 exceeds Meta\'s private-reply limit.');
  return cfg;
}
