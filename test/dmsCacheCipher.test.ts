// The message cache's key and seal (src/lib/dms/cacheCipher.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openCacheCipher } from '../src/lib/dms/cacheCipher.ts';

// Stand-ins for "encrypted to the user's own key": reversible, visibly not the plain value, and not each other's.
const scheme = (tag: string) => ({
  encrypt: async (t: string) => `${tag}(${[...t].reverse().join('')})`,
  decrypt: async (c: string) => {
    if (!c.startsWith(`${tag}(`)) throw new Error('invalid MAC');
    return [...c.slice(tag.length + 1, -1)].reverse().join('');
  },
});
const nip44 = scheme('n44');
const nip04 = scheme('n04');

test('a new key is made and stored only encrypted, naming its scheme; the next visit opens the same key', async () => {
  let stored: string | null = null;
  const first = await openCacheCipher(null, (v) => (stored = v), { nip44, nip04 }, 'nip44');
  assert.ok(first?.fresh);
  const rec = JSON.parse(stored!);
  assert.equal(rec.v, 1);
  assert.equal(rec.s, 'nip44');
  assert.ok(rec.k.startsWith('n44('));
  const sealed = await first!.cipher.seal('meet at noon');
  assert.ok(!sealed.includes('meet'));
  const again = await openCacheCipher(
    stored,
    () => assert.fail('no new key'),
    { nip44, nip04 },
    'nip44'
  );
  assert.equal(again?.fresh, false);
  assert.equal(await again!.cipher.open(sealed), 'meet at noon');
});

test('a key sealed with NIP-04 still opens after the signer gains NIP-44 (Tron, PR 11)', async () => {
  let stored: string | null = null;
  const first = await openCacheCipher(null, (v) => (stored = v), { nip04 }, 'nip04');
  const sealed = await first!.cipher.seal('x');
  const later = await openCacheCipher(
    stored,
    () => assert.fail('no new key'),
    { nip44, nip04 },
    'nip44'
  );
  assert.equal(await later!.cipher.open(sealed), 'x');
});

test('the signer refusing means no cache this visit, and the stored key is kept', async () => {
  let stored: string | null = null;
  await openCacheCipher(null, (v) => (stored = v), { nip44 }, 'nip44');
  const refuse = {
    encrypt: nip44.encrypt,
    decrypt: async () => {
      throw new Error('no');
    },
  };
  assert.equal(
    await openCacheCipher(
      stored,
      () => assert.fail('must not replace the key'),
      { nip44: refuse },
      'nip44'
    ),
    null
  );
  assert.equal(
    await openCacheCipher(
      null,
      () => assert.fail('nothing to store'),
      { nip44: { ...refuse, encrypt: refuse.decrypt } },
      'nip44'
    ),
    null
  );
  assert.equal(await openCacheCipher('not json', () => {}, { nip44 }, 'nip44'), null);
  assert.equal(
    await openCacheCipher(
      JSON.stringify({ v: 1, s: 'nip44', k: 'n44(garbage)' }),
      () => {},
      { nip44 },
      'nip44'
    ),
    null
  );
  assert.equal(await openCacheCipher(null, () => assert.fail(), { nip04 }, 'nip44'), null); // no such scheme here
});

test('a tampered or foreign seal does not open', async () => {
  const a = (await openCacheCipher(null, () => {}, { nip44 }, 'nip44'))!.cipher;
  const b = (await openCacheCipher(null, () => {}, { nip44 }, 'nip44'))!.cipher;
  const s = await a.seal('secret');
  await assert.rejects(b.open(s));
  await assert.rejects(a.open(s.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'))));
  await assert.rejects(a.open('plain text'));
});
