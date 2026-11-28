// Per-account store wiped on sign-out, across tabs (src/lib/account/session.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  accountKey,
  accountKeys,
  forgetAccount,
  onSignedOutElsewhere,
} from '../src/lib/account/session.ts';

const ME = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
function storage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    get length() {
      return m.size;
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    keys: () => [...m.keys()].sort(),
  };
}

test('sign-out removes the session, the signer keys and every key of the account, nothing of anyone else', () => {
  const s = storage({
    mynostrspace_pubkey: ME,
    mynostrspace_semiconnected_bunker: 'bunker://x',
    mynostrspace_local_key: 'nsec',
    mynostrspace_nip46_client_key: 'k',
    mynostrspace_notifications_last_seen: '1',
    [accountKey(ME, 'follows')]: '[]',
    [accountKey(ME, 'anything')]: 'x',
    [`mynostrspace_follows_${ME}`]: '[]',
    [accountKey(OTHER, 'follows')]: '[]',
    mynostrspace_relays: '[]',
    cache_top8_x: '{}',
  });
  assert.deepEqual(
    accountKeys(ME, s).sort(),
    [accountKey(ME, 'anything'), accountKey(ME, 'follows'), `mynostrspace_follows_${ME}`].sort()
  );
  forgetAccount(ME, s);
  assert.deepEqual(
    s.keys(),
    ['cache_top8_x', accountKey(OTHER, 'follows'), 'mynostrspace_relays'].sort()
  );
});

function target() {
  let f: ((e: { key: string | null; newValue: string | null }) => void) | null = null;
  return {
    addEventListener: (_: 'storage', g: typeof f) => void (f = g),
    removeEventListener: () => void (f = null),
    fire: (key: string | null, newValue: string | null) => f?.({ key, newValue }),
    has: () => !!f,
  };
}

test('another tab signing out, or in as someone else, ends this tab once', () => {
  for (const [key, value, gone] of [
    ['mynostrspace_pubkey', null, true], // signed out
    ['mynostrspace_pubkey', OTHER, true], // someone else
    ['mynostrspace_pubkey', ME, false], // same account again
    ['mynostrspace_semiconnected_bunker', 'bunker://x', false], // a bunker session saved
    ['mynostrspace_semiconnected_bunker', null, true], // bunker session removed
    [null, null, true], // storage.clear()
    ['mynostrspace_relays', '[]', false], // unrelated
  ] as const) {
    const t = target();
    let n = 0;
    onSignedOutElsewhere(ME, () => n++, t);
    t.fire(key, value);
    t.fire(key, value);
    assert.equal(n, gone ? 1 : 0, `${key} -> ${value}`);
  }
});

test('unsubscribe stops listening', () => {
  const t = target();
  const off = onSignedOutElsewhere(ME, () => {}, t);
  assert.equal(t.has(), true);
  off();
  assert.equal(t.has(), false);
});
