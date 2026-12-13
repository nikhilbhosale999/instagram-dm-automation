// Flow definitions (flows.json): which comments or DMs start a flow, and the messages and buttons in each step.

import { readFileSync } from 'node:fs';

export interface LinkButton { title: string; url: string }
export interface NextButton { title: string; next: string }
export type Button = LinkButton | NextButton;

export interface Step {
  /** Message text. Supports {first_name}, {name} and {username}, with a fallback: {first_name|there}. */
  text: string;
  /** Tappable chips under the message; the tap shows as the follower's own message. Up to 13. */
  quickReplies?: NextButton[];
  /** Buttons inside the message bubble: links or next-step buttons. Up to 3. */
  buttons?: Button[];
  /** "button" (text up to 640 characters) or "generic" (a card: 80-character title and subtitle). */
  buttonStyle?: 'button' | 'generic';
  /** Send another step later, e.g. { "after": "40m", "next": "followup" }. Only sent inside the 24-hour window. */
  then?: { after: string; next: string };
}

export interface Flow {
  id: string;
  /** Display name in the dashboard. */
  name?: string;
  /** Turn a flow off without deleting it. */
  enabled?: boolean;
  triggers: {
    /** Comment keywords that start this flow. */
    commentKeywords?: string[];
    /** DM keywords that start this flow. */
    dmKeywords?: string[];
    /** word (recommended): the keyword as a whole word or phrase; contains: anywhere, even inside other words; exact: the whole comment. */
    match?: MatchMode;
    /** Only these posts or reels. Empty or missing means all of them. */
    mediaIds?: string[];
  };
  /** First step to send. */
  start: string;
  steps: Record<string, Step>;
  /** Optional public replies under the comment, one picked at random. Vary them so they do not look like spam. */
  publicReplies?: string[];
  /** Public reply when the DM cannot be sent (comment older than 7 days, or DMs blocked). */
  fallbackPublicReply?: string;
}

export interface FlowsFile {
  flows: Flow[];
  /** Words that opt a person out of automated messages. */
  stopKeywords?: string[];
  /** Words that pause automation for 24 hours so a person can reply. */
  humanKeywords?: string[];
  stopReply?: string;
  humanReply?: string;
}

export class FlowSet {
  readonly file: FlowsFile;
  private readonly byId: Map<string, Flow>;

  constructor(file: FlowsFile) {
    const errors = validateFlows(file);
    if (errors.length) throw new Error(`flows.json has problems:\n- ${errors.join('\n- ')}`);
    this.file = file;
    this.byId = new Map(file.flows.map((f) => [f.id, f]));
  }

  static load(path: string): FlowSet {
    return new FlowSet(JSON.parse(readFileSync(path, 'utf8')) as FlowsFile);
  }

  get(id: string): Flow | undefined {
    return this.byId.get(id);
  }

  matchComment(text: string, mediaId: string | undefined): Flow | undefined {
    return this.active().find((f) => {
      const ids = f.triggers.mediaIds ?? [];
      if (ids.length && (!mediaId || !ids.includes(mediaId))) return false;
      return matches(text, f.triggers.commentKeywords ?? [], f.triggers.match ?? 'contains');
    });
  }

  matchDm(text: string): Flow | undefined {
    return this.active().find((f) => matches(text, f.triggers.dmKeywords ?? [], f.triggers.match ?? 'contains'));
  }

  isStop(text: string): boolean {
    return matches(text, this.file.stopKeywords ?? ['stop', 'unsubscribe'], 'exact');
  }

  isHuman(text: string): boolean {
    return matches(text, this.file.humanKeywords ?? ['human', 'agent', 'talk to a person'], 'exact');
  }

  private active(): Flow[] {
    return this.file.flows.filter((f) => f.enabled !== false);
  }
}

/** Lowercase, drop spaces, punctuation and symbols (emoji included), so "Many Chat!" equals "manychat". */
export function compact(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
}

export type MatchMode = 'word' | 'contains' | 'exact';

/** Lowercased words (letters and digits); punctuation, emoji and spaces separate them. */
function words(s: string): string[] {
  return s.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

export function matches(text: string, keywords: string[], mode: MatchMode): boolean {
  if (mode === 'word') {
    const w = words(text);
    return keywords.some((k) => {
      const kw = words(k);
      if (!kw.length) return false;
      for (let i = 0; i + kw.length <= w.length; i++) if (kw.every((x, j) => w[i + j] === x)) return true;
      return false;
    });
  }
  const t = compact(text);
  if (!t) return false;
  return keywords.some((k) => {
    const kk = compact(k);
    return kk !== '' && (mode === 'exact' ? t === kk : t.includes(kk));
  });
}

export interface TemplateVars { name?: string | null; username?: string | null }

/** Fills {first_name}, {name} and {username}; {first_name|there} uses "there" when the value is unknown. */
export function render(text: string, vars: TemplateVars): string {
  return text.replace(/\{(first_name|name|username)(?:\|([^}]*))?\}/g, (_m, key: string, fallback?: string) => {
    let v: string | undefined;
    if (key === 'name') v = vars.name ?? undefined;
    else if (key === 'first_name') v = vars.name?.trim().split(/\s+/)[0];
    else v = vars.username ?? undefined;
    return v && v.trim() ? v : (fallback ?? '');
  });
}

export function usesName(text: string): boolean {
  return /\{(first_name|name)(\|[^}]*)?\}/.test(text);
}

/** Parses "40m", "2h", "90s", "1d" into milliseconds. */
export function parseDuration(s: string): number {
  const m = /^(\d+)\s*(s|m|h|d)$/.exec(s.trim());
  if (!m) throw new Error(`Bad duration "${s}" (use e.g. 90s, 40m, 2h, 1d)`);
  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as 's' | 'm' | 'h' | 'd'];
  return Number(m[1]) * unit;
}

export function isLink(b: Button): b is LinkButton {
  return 'url' in b;
}

export function validateFlows(file: FlowsFile): string[] {
  const errors: string[] = [];
  if (!file || !Array.isArray(file.flows)) return ['top level must be { "flows": [ ... ] }'];
  const ids = new Set<string>();
  // A keyword may start only one active flow, or the first one would silently win.
  const owner = new Map<string, string>();
  for (const f of file.flows) {
    if (f.enabled === false) continue;
    for (const k of [...(f.triggers?.commentKeywords ?? []).map((x) => `comment:${x}`), ...(f.triggers?.dmKeywords ?? []).map((x) => `DM:${x}`)]) {
      const [kind, word] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
      if (!compact(word)) {
        errors.push(`flow "${f.id}": empty ${kind} keyword`);
        continue;
      }
      const key = `${kind}:${compact(word)}`;
      const prev = owner.get(key);
      const scoped = (f.triggers?.mediaIds?.length ?? 0) > 0;
      if (prev && prev !== f.id && !scoped) errors.push(`${kind} keyword "${word}" is used by both "${prev}" and "${f.id}"`);
      if (!scoped) owner.set(key, f.id);
    }
  }
  for (const f of file.flows) {
    const where = `flow "${f.id ?? '?'}"`;
    if (!f.id || !/^[a-z0-9_-]+$/i.test(f.id)) errors.push(`${where}: id must use letters, digits, - or _`);
    if (ids.has(f.id)) errors.push(`${where}: duplicate id`);
    ids.add(f.id);
    if (!f.triggers?.commentKeywords?.length && !f.triggers?.dmKeywords?.length)
      errors.push(`${where}: needs commentKeywords or dmKeywords`);
    if (f.triggers?.match !== undefined && !['word', 'contains', 'exact'].includes(f.triggers.match))
      errors.push(`${where}: match must be "word", "contains" or "exact"`);
    if (!f.steps || !f.steps[f.start]) errors.push(`${where}: start step "${f.start}" not found`);
    for (const [sid, s] of Object.entries(f.steps ?? {})) {
      const at = `${where} step "${sid}"`;
      if (!/^[a-z0-9_-]+$/i.test(sid)) errors.push(`${at}: step id must use letters, digits, - or _`);
      if (!s.text?.trim()) errors.push(`${at}: text is required`);
      if (s.quickReplies && s.buttons) errors.push(`${at}: use quickReplies or buttons, not both`);
      if ((s.quickReplies?.length ?? 0) > 13) errors.push(`${at}: at most 13 quickReplies`);
      if ((s.buttons?.length ?? 0) > 3) errors.push(`${at}: at most 3 buttons`);
      const style = s.buttonStyle ?? 'button';
      if (s.buttons && style === 'button' && s.text.length > 640) errors.push(`${at}: text over 640 characters for a button message`);
      if (!s.buttons && s.text.length > 1000) errors.push(`${at}: text over 1000 characters`);
      for (const b of [...(s.quickReplies ?? []), ...(s.buttons ?? [])]) {
        if (!b.title?.trim()) errors.push(`${at}: a button has no title`);
        else if (b.title.length > 20) errors.push(`${at}: button "${b.title}" is over 20 characters`);
        if (isLink(b)) {
          if (!/^https:\/\//.test(b.url)) errors.push(`${at}: button "${b.title}" url must start with https://`);
        } else if (!f.steps?.[b.next]) errors.push(`${at}: button "${b.title}" points to missing step "${b.next}"`);
      }
      if (s.then) {
        if (!f.steps?.[s.then.next]) errors.push(`${at}: then.next "${s.then.next}" not found`);
        try {
          if (parseDuration(s.then.after) >= 24 * 3_600_000) errors.push(`${at}: then.after must be under 24h (messaging window)`);
        } catch (e) {
          errors.push(`${at}: ${(e as Error).message}`);
        }
      }
    }
  }
  return errors;
}

/** Postback and quick-reply payloads look like "flow:<flowId>:<stepId>". */
export function payloadFor(flowId: string, stepId: string): string {
  return `flow:${flowId}:${stepId}`;
}

export function parsePayload(payload: string | undefined): { flowId: string; stepId: string } | undefined {
  const m = /^flow:([a-z0-9_-]+):([a-z0-9_-]+)$/i.exec(payload ?? '');
  return m ? { flowId: m[1]!, stepId: m[2]! } : undefined;
}
