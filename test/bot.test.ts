import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GraphError } from '../src/instagram.ts';
import { commentHook, makeBot, messageHook, OWN_ID, START } from './helpers.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;

test('full button flow: comment → button DM → tap → link card → follow-up 40 min later', async () => {
  const bot = makeBot();
  bot.ig.profiles['u1'] = { name: 'Sam Rivera', username: 'sam' };

  bot.engine.handleWebhook(commentHook({ id: 'c1', text: 'GUIDE please', fromId: 'u1', username: 'sam' }));
  assert.equal(await bot.drain(), 2);
  const [opener, publicReply] = bot.ig.sent;
  assert.equal(opener?.kind, 'private_reply'); // runs before the lower-priority public reply
  assert.equal(opener?.target, 'c1');
  assert.deepEqual(opener?.body, {
    attachment: { type: 'template', payload: { template_type: 'button', text: 'Hey sam! Tap below.', buttons: [{ type: 'postback', title: 'Send me the guide', payload: 'flow:guide:deliver' }] } },
  });
  assert.equal(publicReply?.kind, 'public_reply');

  // The follower taps the button.
  bot.clock.t += 2 * MIN;
  bot.engine.handleWebhook(messageHook({ senderId: 'u1', mid: 'm1', postback: 'flow:guide:deliver', time: bot.clock.t }));
  assert.equal(await bot.drain(), 1);
  const card = bot.ig.sent[2];
  assert.equal(card?.kind, 'dm');
  assert.equal(card?.target, 'u1');
  const payload = (card?.body as any).attachment.payload;
  assert.equal(payload.text, 'Hi Sam, here it is'); // name came from the profile lookup
  assert.equal(payload.buttons.length, 2);
  assert.equal(payload.buttons[0].type, 'web_url');

  // Follow-up is not due yet.
  bot.clock.t += 39 * MIN;
  assert.equal(await bot.drain(), 0);
  bot.clock.t += 1 * MIN;
  assert.equal(await bot.drain(), 1);
  assert.deepEqual(bot.ig.sent[3]?.body, { text: 'Sam, did it work?' });
});

test('quick-reply taps work the same as postback buttons', async () => {
  const bot = makeBot();
  bot.engine.handleWebhook(messageHook({ senderId: 'u1', mid: 'm1', text: 'Send me the guide', quickReply: 'flow:guide:deliver' }));
  await bot.drain();
  assert.equal(bot.ig.sent[0]?.kind, 'dm');
  assert.equal((bot.ig.sent[0]?.body as any).attachment.payload.text, 'Hi there, here it is'); // no profile known
});

test('follow-up is skipped when the 24-hour window has closed', async () => {
  const bot = makeBot({
    flows: {
      flows: [
        {
          id: 'g',
          triggers: { dmKeywords: ['guide'] },
          start: 'a',
          steps: { a: { text: 'one', then: { after: '23h', next: 'b' } }, b: { text: 'two' } },
        },
      ],
    },
  });
  bot.engine.handleWebhook(messageHook({ senderId: 'u1', mid: 'm1', text: 'guide' }));
  await bot.drain();
  bot.clock.t += 23 * HOUR + 58 * MIN; // inside 24h but past our 5-minute safety margin
  await bot.drain();
  assert.equal(bot.ig.sent.length, 1);
  const row = bot.db.get(`select status, detail from sends order by id desc limit 1`) as { status: string; detail: string };
  assert.deepEqual({ ...row }, { status: 'skipped', detail: '24-hour window closed' });
});

test('one flow per person per day, duplicates and our own comments are ignored', async () => {
  const bot = makeBot();
  const hook = commentHook({ id: 'c1', text: 'guide', fromId: 'u1' });
  bot.engine.handleWebhook(hook);
  bot.engine.handleWebhook(hook); // Meta retried the same webhook
  bot.engine.handleWebhook(commentHook({ id: 'c2', text: 'guide again', fromId: 'u1' })); // same person, same day
  bot.engine.handleWebhook(commentHook({ id: 'c3', text: 'guide', fromId: OWN_ID })); // our own reply
  bot.engine.handleWebhook(commentHook({ id: 'c4', text: 'nice reel', fromId: 'u2' })); // no keyword
  await bot.drain();
  assert.equal(bot.ig.sent.filter((s) => s.kind === 'private_reply').length, 1);

  bot.clock.t += 24 * HOUR; // next day
  bot.engine.handleWebhook(commentHook({ id: 'c5', text: 'guide', fromId: 'u1', time: bot.clock.t }));
  await bot.drain();
  assert.equal(bot.ig.sent.filter((s) => s.kind === 'private_reply').length, 2);
});

test('comments older than 7 days get only the public fallback reply', async () => {
  const bot = makeBot();
  bot.engine.handleWebhook(commentHook({ id: 'old', text: 'guide', fromId: 'u1', time: START - 8 * 24 * HOUR }));
  await bot.drain();
  assert.deepEqual(bot.ig.sent.map((s) => s.kind), ['public_reply']);
  assert.deepEqual(bot.ig.sent[0]?.body, { text: 'DM us GUIDE and we will send it' });
});

test('STOP opts out; START opts back in', async () => {
  const bot = makeBot();
  bot.engine.handleWebhook(messageHook({ senderId: 'u1', mid: 'm1', text: 'STOP' }));
  bot.engine.handleWebhook(messageHook({ senderId: 'u1', mid: 'm2', text: 'guide' }));
  bot.engine.handleWebhook(commentHook({ id: 'c1', text: 'guide', fromId: 'u1' }));
  await bot.drain();
  assert.equal(bot.ig.sent.length, 1);
  assert.match((bot.ig.sent[0]?.body as { text: string }).text, /won't get automated|will not get automated/);

  bot.engine.handleWebhook(messageHook({ senderId: 'u1', mid: 'm3', text: 'start' }));
  bot.engine.handleWebhook(messageHook({ senderId: 'u1', mid: 'm4', text: 'guide' }));
  await bot.drain();
  assert.equal(bot.ig.sent.length, 3); // "you are back in" + the flow opener
});

test('HUMAN pauses automation for 24 hours', async () => {
  const bot = makeBot();
  bot.engine.handleWebhook(messageHook({ senderId: 'u1', mid: 'm1', text: 'human' }));
  bot.engine.handleWebhook(messageHook({ senderId: 'u1', mid: 'm2', text: 'guide' }));
  await bot.drain();
  assert.equal(bot.ig.sent.length, 1); // only the "someone will reply" message
  const c = bot.db.getContact('u1')!;
  assert.equal(c.paused_until, START + 24 * HOUR);
});

test('echoes of our own messages are ignored', async () => {
  const bot = makeBot();
  bot.engine.handleWebhook(messageHook({ senderId: 'u1', mid: 'm1', text: 'guide', echo: true }));
  await bot.drain();
  assert.equal(bot.ig.sent.length, 0);
});

test('hourly cap holds jobs until the hour rolls over', async () => {
  const bot = makeBot({ maxSendsPerHour: 1 });
  bot.engine.handleWebhook(messageHook({ senderId: 'u1', mid: 'm1', text: 'guide' }));
  bot.engine.handleWebhook(messageHook({ senderId: 'u2', mid: 'm2', text: 'guide' }));
  assert.equal(await bot.worker.runOnce(), 'ran');
  assert.equal(await bot.worker.runOnce(), 'capped');
  bot.clock.t += HOUR + 1;
  // u2's window is still open (opened 1 hour ago), so it goes out now.
  assert.equal(await bot.worker.runOnce(), 'ran');
  assert.equal(bot.ig.sent.length, 2);
});

test('temporary errors retry with backoff; permanent DM errors fall back to a public reply', async () => {
  const bot = makeBot();
  let failures = 1;
  const real = bot.ig.sendPrivateReply.bind(bot.ig);
  bot.ig.sendPrivateReply = async (id, msg) => {
    if (failures-- > 0) throw new GraphError(500, { error: { message: 'temporary', code: 2 } });
    return real(id, msg);
  };
  bot.engine.handleWebhook(commentHook({ id: 'c1', text: 'guide', fromId: 'u1' }));
  await bot.drain(); // private reply fails once, public reply goes out
  assert.deepEqual(bot.ig.sent.map((s) => s.kind), ['public_reply']);
  bot.clock.t += 30_000;
  await bot.drain();
  assert.deepEqual(bot.ig.sent.map((s) => s.kind), ['public_reply', 'private_reply']);

  // A permanent error (e.g. the person blocks messages) triggers the fallback public reply.
  const bot2 = makeBot({ flows: { flows: [{ id: 'g', triggers: { commentKeywords: ['guide'] }, start: 'a', fallbackPublicReply: 'DM us', steps: { a: { text: 'hi' } } }] } });
  bot2.ig.sendPrivateReply = async () => {
    throw new GraphError(400, { error: { message: 'user cannot be messaged', code: 10, error_subcode: 2534022 } });
  };
  bot2.engine.handleWebhook(commentHook({ id: 'c1', text: 'guide', fromId: 'u1' }));
  await bot2.drain();
  assert.deepEqual(bot2.ig.sent.map((s) => [s.kind, s.body]), [['public_reply', { text: 'DM us' }]]);
  const failed = bot2.db.get(`select count(*) n from sends where status = 'failed'`) as { n: number };
  assert.equal(failed.n, 1);
});

test('going live forgets dry-run sends and daily triggers', async () => {
  const { makeBot, commentHook } = await import('./helpers.ts');
  const bot = makeBot();
  const now = () => bot.clock.t;
  bot.engine.handleWebhook(commentHook({ id: 'c-dry', text: 'guide', fromId: 'u-dry' }));
  await bot.drain();
  const { db } = bot;
  assert.equal(db.hasPrivateReply('c-dry'), true, 'dry run recorded a private reply');
  assert.equal(db.claimDailyTrigger('u-dry', 'guide', now()), false, 'trigger was used in dry run');
  assert.equal(db.switchedToLive(true, now()), false);
  assert.equal(db.switchedToLive(false, now()), true);
  db.clearDryRunHistory();
  assert.equal(db.hasPrivateReply('c-dry'), false);
  assert.equal(db.claimDailyTrigger('u-dry', 'guide', now()), true);
  assert.equal(db.switchedToLive(false, now()), false, 'only once');
});
