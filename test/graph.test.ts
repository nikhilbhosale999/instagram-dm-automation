// Checks the URLs the Graph client calls in each login mode, with fetch replaced by a recorder.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { GraphClient } from '../src/instagram.ts';

const realFetch = globalThis.fetch;
let calls: { method: string; url: string; body?: unknown }[] = [];

function mockFetch(reply: (url: string) => unknown) {
  calls = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json(reply(url));
  }) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

function client(mode: 'unified' | 'instagram', userId = '') {
  let id = userId;
  const c = new GraphClient({
    baseUrl: mode === 'unified' ? 'https://graph.facebook.com' : 'https://graph.instagram.com',
    version: 'v24.0',
    getToken: () => 'tok',
    getUserId: () => id,
    mode,
  });
  return { c, setId: (v: string) => (id = v) };
}

test('unified: finds the account through assigned_instagram_accounts, then uses its ID everywhere', async () => {
  mockFetch((url) => (url.includes('assigned_instagram_accounts') ? { data: [{ id: '1784', username: 'ourshop' }] } : { message_id: 'm1', data: [], success: true }));
  const { c, setId } = client('unified');

  await assert.rejects(c.sendMessage('u1', { text: 'hi' }), /account ID is not known/);
  const me = await c.getMe();
  assert.deepEqual(me, { userId: '1784', username: 'ourshop' });
  setId(me.userId);

  await c.sendPrivateReply('c9', { text: 'hello' });
  await c.listRecentMedia(5);
  await c.subscribeWebhooks(['comments', 'messages', 'messaging_postbacks']);
  assert.deepEqual(
    calls.map((x) => `${x.method} ${x.url}`),
    [
      'GET https://graph.facebook.com/v24.0/me/assigned_instagram_accounts?fields=id,username',
      'POST https://graph.facebook.com/v24.0/1784/messages',
      'GET https://graph.facebook.com/v24.0/1784/media?fields=id,timestamp&limit=5',
      'POST https://graph.facebook.com/v24.0/1784/subscribed_apps?subscribed_fields=comments%2Cmessages%2Cmessaging_postbacks',
    ],
  );
  assert.deepEqual(calls[1]!.body, { recipient: { comment_id: 'c9' }, message: { text: 'hello' } });
  await assert.rejects(c.refreshToken(), /not refreshed/);
});

test('instagram login: keeps the /me endpoints on graph.instagram.com', async () => {
  mockFetch(() => ({ user_id: '55', username: 'ourshop', data: [] }));
  const { c } = client('instagram');
  assert.deepEqual(await c.getMe(), { userId: '55', username: 'ourshop' });
  await c.listRecentMedia(3);
  assert.deepEqual(calls.map((x) => x.url), [
    'https://graph.instagram.com/v24.0/me?fields=user_id,username',
    'https://graph.instagram.com/v24.0/me/media?fields=id,timestamp&limit=3',
  ]);
});
