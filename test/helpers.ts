import { Db } from '../src/db.ts';
import { Engine } from '../src/engine.ts';
import { FlowSet, type FlowsFile } from '../src/flows.ts';
import { DryRunClient } from '../src/instagram.ts';
import { silentLog } from '../src/log.ts';
import { NodeSqlDriver } from '../src/node-sqlite.ts';
import { Worker } from '../src/worker.ts';

export const OWN_ID = 'own-account-1';
export const START = Date.parse('2026-12-13T10:00:00Z');

export const FLOWS: FlowsFile = {
  flows: [
    {
      id: 'guide',
      triggers: { commentKeywords: ['guide'], dmKeywords: ['guide'] },
      start: 'opener',
      publicReplies: ['Sent! Check your DMs'],
      fallbackPublicReply: 'DM us GUIDE and we will send it',
      steps: {
        opener: { text: 'Hey {username|there}! Tap below.', buttons: [{ title: 'Send me the guide', next: 'deliver' }] },
        deliver: {
          text: 'Hi {first_name|there}, here it is',
          buttons: [
            { title: 'Get the full guide', url: 'https://example.com/guide' },
            { title: 'Course', url: 'https://example.com/course' },
          ],
          then: { after: '40m', next: 'followup' },
        },
        followup: { text: '{first_name|Hey}, did it work?' },
      },
    },
  ],
};

export function makeBot(opts: { maxSendsPerHour?: number; flows?: FlowsFile } = {}) {
  const clock = { t: START };
  const now = () => clock.t;
  const db = new Db(new NodeSqlDriver(':memory:'));
  const flows = new FlowSet(opts.flows ?? FLOWS);
  const ig = new DryRunClient(silentLog);
  const engine = new Engine({ db, flows: () => flows, ownUserId: () => OWN_ID, now, log: silentLog });
  const worker = new Worker({ db, flows: () => flows, ig, maxSendsPerHour: opts.maxSendsPerHour ?? 200, now, log: silentLog });
  /** Runs every job that is due now. */
  const drain = async () => {
    let n = 0;
    while ((await worker.runOnce()) === 'ran') n++;
    return n;
  };
  return { clock, db, flows, ig, engine, worker, drain };
}

export function commentHook(o: { id: string; text: string; fromId: string; username?: string; mediaId?: string; time?: number }) {
  return {
    object: 'instagram',
    entry: [
      {
        id: OWN_ID,
        time: Math.floor((o.time ?? START) / 1000),
        changes: [{ field: 'comments', value: { id: o.id, text: o.text, from: { id: o.fromId, username: o.username ?? 'someone' }, media: { id: o.mediaId ?? 'media-1' } } }],
      },
    ],
  };
}

export function messageHook(o: { senderId: string; mid: string; text?: string; quickReply?: string; postback?: string; time?: number; echo?: boolean }) {
  const ev: Record<string, unknown> = { sender: { id: o.senderId }, recipient: { id: OWN_ID }, timestamp: o.time ?? START };
  if (o.postback) ev.postback = { mid: o.mid, title: 'tap', payload: o.postback };
  else ev.message = { mid: o.mid, text: o.text, ...(o.quickReply ? { quick_reply: { payload: o.quickReply } } : {}), ...(o.echo ? { is_echo: true } : {}) };
  return { object: 'instagram', entry: [{ id: OWN_ID, time: o.time ?? START, messaging: [ev] }] };
}
