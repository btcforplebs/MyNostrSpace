// The message cache's key and seal (src/lib/dms/cacheCipher.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openCacheCipher } from '../src/lib/dms/cacheCipher.ts';

// A stand-in for "encrypted to the user's own key": reversible, and visibly not the plain value.
const self = {
  encrypt: async (t: string) => `enc(${[...t].reverse().join('')})`,
  decrypt: async (c: string) => [...c.slice(4, -1)].reverse().join(''),
};

test('a new key is made and stored only encrypted; the next visit opens the same key', async () => {
  let stored: string | null = null;
  const first = await openCacheCipher(null, (v) => (stored = v), self);
  assert.ok(first?.fresh);
  assert.ok(stored && stored.startsWith('enc('));
  const sealed = await first!.cipher.seal('meet at noon');
  assert.ok(!sealed.includes('meet'));
  const again = await openCacheCipher(stored, () => assert.fail('no new key'), self);
  assert.equal(again?.fresh, false);
  assert.equal(await again!.cipher.open(sealed), 'meet at noon');
});

test('the signer refusing means no cache this visit, and the stored key is kept', async () => {
  let stored: string | null = null;
  await openCacheCipher(null, (v) => (stored = v), self);
  const refuse = {
    encrypt: self.encrypt,
    decrypt: async () => {
      throw new Error('no');
    },
  };
  assert.equal(
    await openCacheCipher(stored, () => assert.fail('must not replace the key'), refuse),
    null
  );
  assert.equal(
    await openCacheCipher(null, () => assert.fail('nothing to store'), {
      ...refuse,
      encrypt: refuse.decrypt,
    }),
    null
  );
  assert.equal(await openCacheCipher('enc(garbage)', () => {}, self), null); // not a key
});

test('a tampered or foreign seal does not open', async () => {
  const a = (await openCacheCipher(null, () => {}, self))!.cipher;
  const b = (await openCacheCipher(null, () => {}, self))!.cipher;
  const s = await a.seal('secret');
  await assert.rejects(b.open(s));
  await assert.rejects(a.open(s.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'))));
  await assert.rejects(a.open('plain text'));
});
