// The bunker client key is stored sealed (src/lib/signer/keyring.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadClientKey,
  LOST_KEY,
  seal,
  storeClientKey,
  unseal,
  type KeyStore,
} from '../src/lib/signer/keyring.ts';

const mapStore = (): KeyStore => {
  const m = new Map<string, CryptoKey>();
  return {
    get: async (n) => m.get(n),
    add: async (n, k) => {
      if (m.has(n)) throw new Error('exists');
      m.set(n, k);
    },
  };
};
const HEX = 'ab'.repeat(32);

test('seal then unseal gives the key back; the sealed form does not contain it', async () => {
  const ks = mapStore();
  const s = await seal(HEX, ks);
  assert.ok(!JSON.stringify(s).includes(HEX));
  assert.equal(await unseal(s, ks), HEX);
});

test('another browser (another wrapping key), a missing one or a tampered copy cannot open it', async () => {
  const s = await seal(HEX, mapStore());
  await assert.rejects(unseal(s, mapStore()), { message: LOST_KEY }); // no wrapping key at all
  const ks = mapStore();
  await seal('cd'.repeat(32), ks); // this store has its own wrapping key
  await assert.rejects(unseal(s, ks), { message: LOST_KEY });
  const own = mapStore();
  const mine = await seal(HEX, own);
  const ct = atob(mine.ct);
  const flipped = btoa(String.fromCharCode(ct.charCodeAt(0) ^ 1) + ct.slice(1));
  await assert.rejects(unseal({ ...mine, ct: flipped }, own), { message: LOST_KEY });
});

test('a plain key from an earlier version is sealed on first load', async () => {
  const ks = mapStore();
  let saved = '';
  assert.equal(await loadClientKey(HEX, (v) => (saved = v), ks), HEX);
  assert.ok(saved && !saved.includes(HEX));
  assert.equal(await loadClientKey(saved, () => assert.fail('no rewrite'), ks), HEX);
  assert.equal(await loadClientKey(null, () => {}, ks), null);
  await assert.rejects(
    loadClientKey('not json', () => {}, ks),
    { message: LOST_KEY }
  );
});

test('a new key is stored sealed only', async () => {
  const ks = mapStore();
  let saved = '';
  assert.equal(await storeClientKey(HEX, (v) => (saved = v), ks), HEX);
  assert.deepEqual(Object.keys(JSON.parse(saved)).sort(), ['ct', 'iv']);
});

test('a sealed value that is not a key is refused', async () => {
  const ks = mapStore();
  const stored = JSON.stringify(await seal('not-a-key', ks));
  await assert.rejects(
    loadClientKey(stored, () => {}, ks),
    { message: LOST_KEY }
  );
});
