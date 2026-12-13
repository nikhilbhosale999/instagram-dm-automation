import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compact, FlowSet, matches, parseDuration, parsePayload, payloadFor, render, validateFlows, type FlowsFile } from '../src/flows.ts';
import { sign, verifySignature } from '../src/signature.ts';
import { FLOWS } from './helpers.ts';

test('keyword matching ignores case, spaces, punctuation and emoji', () => {
  assert.equal(compact('Many Chat! 🔥'), 'manychat');
  assert.ok(matches('Send me the GUIDE please 🙏', ['guide'], 'contains'));
  assert.ok(matches('many chat', ['manychat'], 'contains'));
  assert.ok(!matches('guided tour', ['guide'], 'exact'));
  assert.ok(matches('Guide!', ['guide'], 'exact'));
  assert.ok(!matches('🔥🔥', ['guide'], 'contains'));
  // whole-word matching
  for (const yes of ['BIO', 'bio please', 'Bio! 🙏', '#bio', 'fix my BIO.', 'bio🔥']) assert.ok(matches(yes, ['bio'], 'word'), yes);
  for (const no of ['biology', 'antibiotics', 'my biography', '🔥🔥', '']) assert.ok(!matches(no, ['bio'], 'word'), no);
  assert.ok(matches('can you send the profile fix?', ['profile fix'], 'word'));
  assert.ok(!matches('guidelines please', ['guide'], 'word'));
});

test('templates fill names with fallbacks', () => {
  assert.equal(render('Hi {first_name|there}!', { name: 'Sam Rivera' }), 'Hi Sam!');
  assert.equal(render('Hi {first_name|there}!', {}), 'Hi there!');
  assert.equal(render('{name} / @{username}', { name: 'A B', username: 'ab' }), 'A B / @ab');
  assert.equal(render('Hey {username}', {}), 'Hey ');
});

test('durations and payloads', () => {
  assert.equal(parseDuration('40m'), 2_400_000);
  assert.equal(parseDuration('2h'), 7_200_000);
  assert.throws(() => parseDuration('soon'));
  assert.deepEqual(parsePayload(payloadFor('guide', 'deliver')), { flowId: 'guide', stepId: 'deliver' });
  assert.equal(parsePayload('something else'), undefined);
});

test('validation catches broken flows', () => {
  const bad: FlowsFile = {
    flows: [
      {
        id: 'x',
        triggers: { commentKeywords: ['x'] },
        start: 'missing',
        steps: {
          a: {
            text: 'hi',
            buttons: [
              { title: 'This title is far too long', next: 'nowhere' },
              { title: 'b', url: 'http://insecure.example' },
              { title: 'c', url: 'https://ok.example' },
              { title: 'd', url: 'https://ok.example' },
            ],
            then: { after: '25h', next: 'a' },
          },
        },
      },
    ],
  };
  const errors = validateFlows(bad).join('\n');
  assert.match(errors, /start step "missing" not found/);
  assert.match(errors, /at most 3 buttons/);
  assert.match(errors, /over 20 characters/);
  assert.match(errors, /missing step "nowhere"/);
  assert.match(errors, /must start with https/);
  assert.match(errors, /under 24h/);
  assert.throws(() => new FlowSet(bad));
});

test('the sample flows.json and the test flows are valid', () => {
  assert.deepEqual(validateFlows(JSON.parse(readFileSync('flows.json', 'utf8'))), []);
  assert.deepEqual(validateFlows(FLOWS), []);
});

test('webhook signatures', () => {
  const body = Buffer.from('{"a":1}');
  const sig = sign(body, 'secret');
  assert.ok(verifySignature(body, sig, 'secret'));
  assert.ok(!verifySignature(body, sig, 'other'));
  assert.ok(!verifySignature(Buffer.from('{"a":2}'), sig, 'secret'));
  assert.ok(!verifySignature(body, undefined, 'secret'));
  assert.ok(!verifySignature(body, 'sha256=abc', 'secret'));
});
