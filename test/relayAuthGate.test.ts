// NIP-42 AUTH once per connection, only on auth-required (src/lib/relays/authGate.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authGate } from '../src/lib/relays/authGate.ts';

const R = 'wss://inbox.example';
function setup(o: { sign?: () => Promise<string>; send?: () => Promise<void>; who?: string } = {}) {
  const calls = { sign: 0, send: 0 };
  const g = authGate<string>({
    who: () => o.who ?? 'me',
    sign: async (url, challenge) => {
      calls.sign++;
      return o.sign ? o.sign() : `auth:${url}:${challenge}`;
    },
    send: async () => {
      calls.send++;
      if (o.send) await o.send();
    },
    sleep: async () => {},
    challengeWait: 100,
  });
  return { g, calls };
}

test('a challenge alone signs nothing', async () => {
  const { g, calls } = setup();
  g.challenge(R, 1, 'c1');
  assert.deepEqual(calls, { sign: 0, send: 0 });
});

test('many auth-required on one connection: one signature, shared by all', async () => {
  const { g, calls } = setup();
  g.challenge(R, 1, 'c1');
  g.challenge(R, 1, 'c2'); // a relay handing out a new challenge each time
  const r = await Promise.all([g.authRequired(R, 1), g.authRequired(R, 1), g.authRequired(R, 1)]);
  assert.deepEqual(r, [true, true, true]);
  assert.equal(await g.authRequired(R, 1), true);
  assert.deepEqual(calls, { sign: 1, send: 1 });
});

test('a reconnect is a new connection and AUTHs again', async () => {
  const { g, calls } = setup();
  g.challenge(R, 1, 'c1');
  await g.authRequired(R, 1);
  g.challenge(R, 2, 'c9');
  assert.equal(await g.authRequired(R, 2), true);
  assert.equal(calls.sign, 2);
});

test('declined by the signer: never asked again until forgetDeclined', async () => {
  const { g, calls } = setup({ sign: () => Promise.reject(new Error('user said no')) });
  g.challenge(R, 1, 'c1');
  assert.equal(await g.authRequired(R, 1), false);
  g.challenge(R, 2, 'c2');
  assert.equal(await g.authRequired(R, 2), false); // a reconnect doesn't bring the prompt back
  assert.equal(calls.sign, 1);
  assert.equal(g.declined(R), true);
  g.forgetDeclined();
  assert.equal(await g.authRequired(R, 2), false);
  assert.equal(calls.sign, 2);
});

test('refused by the relay: not signed again on that connection', async () => {
  const { g, calls } = setup({ send: () => Promise.reject(new Error('invalid')) });
  g.challenge(R, 1, 'c1');
  assert.equal(await g.authRequired(R, 1), false);
  assert.equal(await g.authRequired(R, 1), false);
  assert.deepEqual(calls, { sign: 1, send: 1 });
  assert.equal(g.declined(R), false);
});

test('no challenge on this connection, or no account: nothing is signed', async () => {
  const { g, calls } = setup();
  g.challenge(R, 1, 'old');
  assert.equal(await g.authRequired(R, 2), false);
  const anon = setup({ who: '' });
  anon.g.challenge(R, 1, 'c');
  assert.equal(await anon.g.authRequired(R, 1), false);
  assert.equal(calls.sign + anon.calls.sign, 0);
});

test('auth-required before the account is known is remembered and AUTHs once asked again', async () => {
  let who = '';
  const calls = { sign: 0 };
  const g = authGate<string>({
    who: () => who,
    sign: async () => {
      calls.sign++;
      return 'auth';
    },
    send: async () => {},
    sleep: async () => {},
    challengeWait: 100,
  });
  g.challenge(R, 1, 'c1');
  assert.equal(await g.authRequired(R, 1), false); // no signer yet: nothing signed
  assert.equal(calls.sign, 0);
  who = 'me';
  const waiting = g.takeUnsigned();
  assert.deepEqual(waiting, [[R, 1]]);
  assert.deepEqual(g.takeUnsigned(), []); // taken once
  assert.equal(await g.authRequired(...waiting[0]), true);
  assert.equal(calls.sign, 1);
});
