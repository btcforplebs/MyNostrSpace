// NIP-17 messages (src/lib/dms/nip17.ts), with throwaway keys only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import * as nip44 from 'nostr-tools/nip44';
import {
  dmRelaysFrom,
  inboxRelaysFrom,
  rumorFor,
  SignerDidNotOpen,
  signerRefused,
  unwrap,
  wrapFor,
  type UserCrypto,
} from '../src/lib/dms/nip17.ts';

function person(): UserCrypto & { sk: Uint8Array } {
  const sk = generateSecretKey();
  const me = getPublicKey(sk);
  return {
    sk,
    me,
    encrypt: async (peer, text) => nip44.encrypt(text, nip44.getConversationKey(sk, peer)),
    decrypt: async (peer, ct) => nip44.decrypt(ct, nip44.getConversationKey(sk, peer)),
    sign: async (t) => finalizeEvent({ ...t, tags: [...t.tags] }, sk),
  };
}
const alice = person();
const bob = person();
const carol = person();

test('a message reaches the other person, and the sender can read their own copy', async () => {
  const rumor = rumorFor(alice.me, bob.me, 'hi bob');
  const forBob = await wrapFor(rumor, alice, bob.me);
  const forAlice = await wrapFor(rumor, alice, alice.me);
  assert.notEqual(forBob.pubkey, alice.me); // relays see a throwaway key
  assert.deepEqual(forBob.tags, [['p', bob.me]]);
  assert.ok(forBob.created_at <= Math.floor(Date.now() / 1000));
  const got = await unwrap(forBob, bob);
  assert.deepEqual(got && { ...got, at: 0 }, {
    id: forBob.id,
    from: alice.me,
    peer: alice.me,
    content: 'hi bob',
    at: 0,
  });
  const mine = await unwrap(forAlice, alice);
  assert.equal(mine?.peer, bob.me);
  assert.equal(mine?.from, alice.me);
  assert.equal(await unwrap(forBob, carol), null); // carol's key can't open it (bad MAC): not hers, no retry
});

test("a seal by one key can't claim another sender", async () => {
  // carol seals a rumor that says it is from alice
  const fake = { ...rumorFor(alice.me, bob.me, 'from "alice"') };
  const wrap = await wrapFor(fake, { ...carol, me: carol.me }, bob.me);
  assert.equal(await unwrap(wrap, bob), null);
});

test("a rumor that doesn't name the reader, a bad seal signature, or not a wrap: not a message", async () => {
  const toCarol = await wrapFor(rumorFor(alice.me, carol.me, 'x'), alice, bob.me); // sealed to bob, names carol
  assert.equal(await unwrap(toCarol, bob), null);
  // a seal whose signature doesn't check out
  const rumor = rumorFor(alice.me, bob.me, 'y');
  const seal = await alice.sign({
    kind: 13,
    created_at: 1,
    tags: [],
    content: await alice.encrypt(bob.me, JSON.stringify(rumor)),
  });
  const badSeal = { ...seal, sig: seal.sig.replace(/^./, (c) => (c === '0' ? '1' : '0')) };
  const sk = generateSecretKey();
  const wrap = finalizeEvent(
    {
      kind: 1059,
      created_at: 1,
      tags: [['p', bob.me]],
      content: nip44.encrypt(JSON.stringify(badSeal), nip44.getConversationKey(sk, bob.me)),
    },
    sk
  );
  assert.equal(await unwrap(wrap, bob), null);
  assert.equal(await unwrap({ ...wrap, kind: 4 } as Event, bob), null);
});

test("a signer that doesn't open it is a retry, not a 'not mine'; a bad MAC is not mine", async () => {
  const wrap = await wrapFor(rumorFor(alice.me, bob.me, 'z'), alice, bob.me);
  for (const msg of [
    'User rejected the request',
    'RPC timeout after 30000ms: nip44_decrypt',
    'Your extension is signed in as another account',
  ])
    await assert.rejects(
      unwrap(wrap, {
        me: bob.me,
        decrypt: async () => {
          throw new Error(msg);
        },
      }),
      SignerDidNotOpen,
      msg
    );
  assert.equal(
    await unwrap(wrap, {
      me: bob.me,
      decrypt: async () => {
        throw new Error('invalid MAC');
      },
    }),
    null
  );
  assert.equal(signerRefused(Object.assign(new Error('x'), { wrongAccount: true })), true);
});

test('a seal with tags (e.g. a client tag) is refused before anything is sent', async () => {
  const tagging = {
    ...alice,
    sign: async (t: Parameters<UserCrypto['sign']>[0]) =>
      finalizeEvent({ ...t, tags: [['client', 'x']] }, alice.sk),
  };
  await assert.rejects(wrapFor(rumorFor(alice.me, bob.me, 'q'), tagging, bob.me), /didn't sign/);
});

test('sending: only to a 10050 inbox (none: not ready for NIP-17); reading falls back', () => {
  assert.deepEqual(inboxRelaysFrom([{ kind: 10002, tags: [['r', 'wss://read']] }]), []);
  assert.deepEqual(
    inboxRelaysFrom([{ kind: 10002, created_at: 9, tags: [['relay', 'wss://not-an-inbox']] }]),
    []
  );
  assert.deepEqual(
    inboxRelaysFrom([
      { kind: 10050, created_at: 1, tags: [['relay', 'wss://old']] },
      { kind: 10050, created_at: 2, tags: [['relay', 'wss://in/']] },
    ]),
    ['wss://in']
  );
});

test('a signer that signs something else is refused before anything is sent', async () => {
  const sneaky = {
    ...alice,
    sign: async (t: Parameters<UserCrypto['sign']>[0]) =>
      finalizeEvent({ ...t, content: 'other' }, alice.sk),
  };
  await assert.rejects(wrapFor(rumorFor(alice.me, bob.me, 'q'), sneaky, bob.me), /didn't sign/);
  const badSig = {
    ...alice,
    sign: async (t: Parameters<UserCrypto['sign']>[0]) => {
      const e = finalizeEvent({ ...t, tags: [...t.tags] }, alice.sk);
      return { ...e, sig: e.sig.replace(/^./, (c) => (c === '0' ? '1' : '0')) };
    },
  };
  await assert.rejects(wrapFor(rumorFor(alice.me, bob.me, 'q'), badSig, bob.me), /didn't sign/);
  const otherKey = { ...alice, sign: carol.sign };
  await assert.rejects(wrapFor(rumorFor(alice.me, bob.me, 'q'), otherKey, bob.me), /didn't sign/);
});

test('DM relays: 10050 first, else 10002 read relays, else the fallback; loopback dropped', () => {
  const fb = ['wss://fallback'];
  assert.deepEqual(
    dmRelaysFrom(
      [
        { kind: 10050, created_at: 1, tags: [['relay', 'wss://old']] },
        {
          kind: 10050,
          created_at: 2,
          tags: [
            ['relay', 'wss://inbox/'],
            ['relay', 'wss://127.0.0.1:7777'],
          ],
        },
        { kind: 10002, created_at: 3, tags: [['r', 'wss://read']] },
      ],
      fb
    ),
    ['wss://inbox']
  );
  assert.deepEqual(
    dmRelaysFrom(
      [
        {
          kind: 10002,
          tags: [
            ['r', 'wss://both'],
            ['r', 'wss://w', 'write'],
            ['r', 'wss://r', 'read'],
          ],
        },
      ],
      fb
    ),
    ['wss://both', 'wss://r']
  );
  assert.deepEqual(dmRelaysFrom([], fb), fb);
});
