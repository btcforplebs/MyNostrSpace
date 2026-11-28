// What the NIP-46 client accepts, and the NIP-07 account check (src/lib/signer/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { checkedPubkey, checkedSignature, isFromSigner } from '../src/lib/signer/nip46Checks.ts';
import {
  ACCOUNT_CHECK_TTL_MS,
  forgetAccountCheck,
  guardExtensionSigner,
  onAccount,
  WRONG_ACCOUNT,
} from '../src/lib/signer/nip07Guard.ts';

const user = generateSecretKey();
const USER = getPublicKey(user);
const other = generateSecretKey();
// finalizeEvent fills in the object it is given, so each signing gets its own copy.
const req = { kind: 1, created_at: 1_800_000_000, tags: [['t', 'x']], content: 'hello' };

test('only the remote signer may answer a request', () => {
  const B = 'b'.repeat(64);
  assert.equal(isFromSigner({ pubkey: B, kind: 24133 }, B), true);
  assert.equal(isFromSigner({ pubkey: 'c'.repeat(64), kind: 24133 }, B), false);
  assert.equal(isFromSigner({ pubkey: B, kind: 1 }, B), false);
  assert.equal(isFromSigner({ pubkey: '', kind: 24133 }, ''), false);
});

test('get_public_key must be a hex key', () => {
  assert.equal(checkedPubkey(USER), USER);
  assert.throws(() => checkedPubkey('npub1xyz'));
  assert.throws(() => checkedPubkey(undefined));
});

test('sign_event: only the event asked for, signed by the user, is accepted', () => {
  const good = finalizeEvent({ ...req, tags: [...req.tags] }, user);
  assert.equal(checkedSignature(req, JSON.stringify(good), USER), good.sig);
  const swapped = finalizeEvent({ ...req, content: 'send all my sats to mallory' }, user);
  assert.throws(() => checkedSignature(req, JSON.stringify(swapped), USER), /different event/);
  const otherKey = finalizeEvent({ ...req, tags: [...req.tags] }, other);
  assert.throws(() => checkedSignature(req, JSON.stringify(otherKey), USER), /different event/);
  assert.throws(
    () => checkedSignature(req, JSON.stringify({ ...good, sig: otherKey.sig }), USER),
    /signature/
  );
  assert.throws(
    () => checkedSignature(req, JSON.stringify({ ...good, tags: [] }), USER),
    /different event/
  );
  assert.throws(() => checkedSignature(req, 'not json', USER), /not a signed event/);
});

class FakeSigner {
  #secret = 'private-field';
  calls: string[] = [];
  get pubkey() {
    return this.#secret && USER;
  }
  async sign() {
    this.calls.push('sign');
    return 'sig';
  }
  async encrypt() {
    this.calls.push('encrypt');
    return 'ct';
  }
  async user() {
    return this.#secret;
  }
}

test('NIP-07: on the signed-in account the call goes through, the account asked once per focus', async () => {
  forgetAccountCheck();
  let asked = 0;
  const ext = { getPublicKey: async () => (asked++, USER) };
  const real = new FakeSigner();
  const s = guardExtensionSigner(real, USER, () => ext);
  assert.equal(await s.sign(), 'sig');
  assert.equal(await s.encrypt(), 'ct');
  assert.equal(asked, 1);
  assert.equal(s.pubkey, USER); // getters and private fields still work through the guard
  assert.equal(await s.user(), 'private-field');
  forgetAccountCheck(); // focus came back
  await s.sign();
  assert.equal(asked, 2);
});

test('NIP-07: on another account nothing is signed, sealed or opened', async () => {
  forgetAccountCheck();
  const real = new FakeSigner();
  const s = guardExtensionSigner(real, USER, () => ({ getPublicKey: async () => 'e'.repeat(64) }));
  await assert.rejects(s.encrypt(), { message: WRONG_ACCOUNT });
  await assert.rejects(s.sign(), { message: WRONG_ACCOUNT });
  assert.deepEqual(real.calls, []);
  forgetAccountCheck();
  const gone = guardExtensionSigner(new FakeSigner(), USER, () => undefined);
  await assert.rejects(gone.sign(), /isn't answering/);
});

test('NIP-07: the account answer is asked again after the TTL, focus event or not', async () => {
  forgetAccountCheck();
  let pk = USER;
  let asked = 0;
  const ext = { getPublicKey: async () => (asked++, pk) };
  assert.equal(await onAccount(ext, USER, 1000), true);
  pk = 'e'.repeat(64); // switched in the extension popup, no focus event
  assert.equal(await onAccount(ext, USER, 1000 + ACCOUNT_CHECK_TTL_MS - 1), true); // cached
  assert.equal(await onAccount(ext, USER, 1000 + ACCOUNT_CHECK_TTL_MS), false); // asked again
  assert.equal(asked, 2);
});
