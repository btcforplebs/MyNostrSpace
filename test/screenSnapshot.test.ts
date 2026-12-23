// Screen snapshots for instant repaint (src/lib/requests/screenSnapshot.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_BYTES,
  MAX_EVENTS,
  MAX_SCREENS,
  TOTAL_BYTES,
  mayKeep,
  readItems,
  readSnapshot,
  snapKey,
  writeItems,
  writeSnapshot,
  type RawEvent,
} from '../src/lib/requests/screenSnapshot.ts';
import { accountKeys, forgetAccount } from '../src/lib/account/session.ts';

class Mem {
  m = new Map<string, string>();
  quota = Infinity;
  get length() {
    return this.m.size;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    const used = [...this.m].reduce((n, [kk, vv]) => n + (kk === k ? 0 : vv.length), 0);
    if (used + v.length > this.quota) throw new Error('QuotaExceededError');
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

const ev = (i: number, pubkey = 'a'.repeat(64), content = 'hi'): RawEvent => ({
  id: i.toString(16).padStart(64, '0'),
  pubkey,
  created_at: 1_700_000_000 + i,
  kind: 1,
  tags: [],
  content,
  sig: 'f'.repeat(128),
});

test('a written snapshot reads back in order, with only its authors’ bylines', () => {
  const s = new Mem();
  const key = snapKey('photos');
  const b = 'b'.repeat(64);
  assert.ok(
    writeSnapshot(s, key, [ev(2), ev(1, b)], {
      ['a'.repeat(64)]: { name: 'Alice', picture: 'https://x/a.png' },
      [b]: { name: 'Bob' },
      ['c'.repeat(64)]: { name: 'not shown' },
    })
  );
  const got = readSnapshot(s, key)!;
  assert.deepEqual(
    got.events.map((e) => e.id),
    [ev(2).id, ev(1).id]
  );
  assert.deepEqual(Object.keys(got.profiles).sort(), ['a'.repeat(64), b]);
  assert.equal(got.profiles['a'.repeat(64)].name, 'Alice');
});

test('nothing, bad JSON and malformed events read as no snapshot / are dropped', () => {
  const s = new Mem();
  assert.equal(readSnapshot(s, 'nope'), null);
  s.setItem('bad', '{not json');
  assert.equal(readSnapshot(s, 'bad'), null);
  s.setItem('mixed', JSON.stringify({ at: 1, events: [ev(1), { id: 3 }, null], profiles: {} }));
  assert.deepEqual(
    readSnapshot(s, 'mixed')!.events.map((e) => e.id),
    [ev(1).id]
  );
});

test('bounded: at most MAX_EVENTS events and MAX_BYTES per snapshot', () => {
  const s = new Mem();
  const many = Array.from({ length: MAX_EVENTS + 40 }, (_, i) => ev(i));
  writeSnapshot(s, 'k', many);
  assert.equal(readSnapshot(s, 'k')!.events.length, MAX_EVENTS);
  const big = Array.from({ length: 50 }, (_, i) => ev(i, 'a'.repeat(64), 'x'.repeat(10_000)));
  assert.ok(writeSnapshot(s, 'big', big));
  assert.ok(s.getItem('big')!.length <= MAX_BYTES);
  assert.ok(readSnapshot(s, 'big')!.events.length < 50);
  assert.equal(readSnapshot(s, 'big')!.events[0].id, big[0].id); // trimmed from the end, newest kept
});

test('at most MAX_SCREENS snapshots: the oldest written goes first', () => {
  const s = new Mem();
  for (let i = 0; i < MAX_SCREENS + 3; i++) writeSnapshot(s, snapKey(`s${i}`), [ev(i)]);
  assert.equal(readSnapshot(s, snapKey('s0')), null);
  assert.equal(readSnapshot(s, snapKey('s2')), null);
  assert.ok(readSnapshot(s, snapKey('s3')));
  assert.ok(readSnapshot(s, snapKey(`s${MAX_SCREENS + 2}`)));
});

test('a full storage evicts older snapshots instead of throwing', () => {
  const s = new Mem();
  writeSnapshot(s, snapKey('old1'), [ev(1, 'a'.repeat(64), 'x'.repeat(3000))]);
  writeSnapshot(s, snapKey('old2'), [ev(2, 'a'.repeat(64), 'x'.repeat(3000))]);
  s.quota = s.getItem(snapKey('old2'))!.length + 4000;
  assert.ok(writeSnapshot(s, snapKey('new'), [ev(3, 'a'.repeat(64), 'x'.repeat(3000))]));
  assert.ok(readSnapshot(s, snapKey('new')));
  assert.equal(readSnapshot(s, snapKey('old1')), null);
});

test('sign-out removes every snapshot: the account’s and the public screens browsed meanwhile', () => {
  const s = new Mem();
  const pk = 'd'.repeat(64);
  writeSnapshot(s, snapKey('home-feed', pk), [ev(1)]);
  writeSnapshot(s, snapKey('photos'), [ev(2)]);
  assert.ok(accountKeys(pk, s).includes(snapKey('home-feed', pk)));
  writeSnapshot(s, snapKey('thread:abc'), [ev(3)]);
  s.setItem('unrelated', 'kept');
  forgetAccount(pk, s);
  assert.equal(readSnapshot(s, snapKey('home-feed', pk)), null);
  assert.equal(readSnapshot(s, snapKey('photos')), null);
  assert.equal(readSnapshot(s, snapKey('thread:abc')), null);
  assert.equal(s.getItem('unrelated'), 'kept');
});

test('all snapshots together stay within TOTAL_BYTES: the oldest go first', () => {
  const s = new Mem();
  const fat = (i: number) => [ev(i, 'a'.repeat(64), 'x'.repeat(MAX_BYTES - 2000))];
  for (let i = 0; i < MAX_SCREENS; i++) assert.ok(writeSnapshot(s, snapKey(`f${i}`), fat(i)));
  let total = 0;
  for (const [k, v] of s.m) if (k.startsWith('mns-snap:')) total += v.length;
  assert.ok(total <= TOTAL_BYTES, `total ${total}`);
  assert.equal(readSnapshot(s, snapKey('f0')), null); // oldest evicted
  assert.ok(readSnapshot(s, snapKey(`f${MAX_SCREENS - 1}`))); // newest kept
});

test('display items: only ones passing the check come back', () => {
  const s = new Mem();
  const ok = (v: unknown): v is { url: string } =>
    typeof (v as { url?: unknown })?.url === 'string' &&
    (v as { url: string }).url.startsWith('https://');
  writeItems(s, 'items', [{ url: 'https://a' }, { url: 'javascript:alert(1)' }, { nope: 1 }]);
  assert.deepEqual(readItems(s, 'items', ok), [{ url: 'https://a' }]);
  s.setItem('junk', 'nope');
  assert.deepEqual(readItems(s, 'junk', ok), []);
});

test('a write still waiting at sign-out is dropped, for the next account too; public screens keep theirs', () => {
  const s = new Mem();
  const me = 'a'.repeat(64);
  const key = snapKey('home-feed', me);
  s.setItem('mynostrspace_pubkey', me);
  assert.equal(mayKeep(s, key), true);
  forgetAccount(me, s);
  assert.equal(mayKeep(s, key), false);
  s.setItem('mynostrspace_pubkey', 'b'.repeat(64));
  assert.equal(mayKeep(s, key), false);
  assert.equal(mayKeep(s, snapKey('blogs')), true);
});
