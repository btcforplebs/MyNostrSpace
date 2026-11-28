// Phase 0 list guards (utils/listSafety.ts). Run: npm test (node --test, Node 22.18+ strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SKEW,
  allOwnAnswered,
  dmRelaysOf,
  editedTags,
  followListKnown,
  listRefusal,
  newestOf,
  nextCreatedAt,
  ownMajority,
  readRefusal,
  type ListEvent,
  type ListRead,
} from '../src/utils/listSafety.ts';

const ME = 'a'.repeat(64);
const pk = (i: number) => i.toString(16).padStart(64, '0');
const AT = 1_800_000_000;
const ev = (o: Partial<ListEvent> = {}): ListEvent => ({
  id: 'e1',
  pubkey: ME,
  kind: 3,
  created_at: AT - 100,
  tags: [],
  content: '',
  ...o,
});
const people = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ['p', pk(from + i)]);
const read = (o: Partial<ListRead> = {}): ListRead => ({
  base: undefined,
  seen: [],
  asked: 3,
  reached: 3,
  answered: 3,
  heard: 4,
  indexAnswered: true,
  ahead: false,
  ...o,
});
const withBase = (base: ListEvent, o: Partial<ListRead> = {}) => read({ base, seen: [base], ...o });

test('ownMajority: more than half of own relays and two answers in all', () => {
  assert.equal(ownMajority({ asked: 3, answered: 2, heard: 3 }), true);
  assert.equal(ownMajority({ asked: 4, answered: 2, heard: 3 }), false); // half is not most
  assert.equal(ownMajority({ asked: 1, answered: 1, heard: 1 }), false); // one answer alone never
  assert.equal(ownMajority({ asked: 0, answered: 0, heard: 5 }), false);
});

test('allOwnAnswered: every own relay, none asked is never known', () => {
  assert.equal(allOwnAnswered({ asked: 3, answered: 3 }), true);
  assert.equal(allOwnAnswered({ asked: 3, answered: 2 }), false);
  assert.equal(allOwnAnswered({ asked: 0, answered: 0 }), false);
});

test('followListKnown: dead relays drop out, one-relay account may count purplepag.es', () => {
  const found = { found: true, indexAnswered: false };
  assert.equal(followListKnown({ asked: 4, reached: 3, answered: 2, ...found }), true);
  assert.equal(followListKnown({ asked: 4, reached: 4, answered: 2, ...found }), false);
  assert.equal(
    followListKnown({ asked: 1, reached: 1, answered: 1, found: true, indexAnswered: true }),
    true
  );
  assert.equal(
    followListKnown({ asked: 2, reached: 2, answered: 1, found: true, indexAnswered: true }),
    false
  );
  // no list found: every own relay, dead ones too
  assert.equal(
    followListKnown({ asked: 3, reached: 2, answered: 2, found: false, indexAnswered: true }),
    false
  );
});

test('newestOf: newest wins, ties go to the lower id, copies dated ahead are skipped', () => {
  const a = ev({ id: 'b', created_at: AT - 10 });
  const b = ev({ id: 'a', created_at: AT - 10 });
  const future = ev({ id: 'f', created_at: AT + MAX_SKEW });
  const other = ev({ id: 'o', pubkey: pk(9), created_at: AT });
  assert.equal(newestOf([a, b, future, other, ev({ id: 'old' })], ME, 3, AT)?.id, 'a');
  assert.equal(newestOf([future], ME, 3, AT), undefined);
});

test('readRefusal: refuses without own relays, without answers, on one answer', () => {
  assert.equal(
    readRefusal(10000, read({ asked: 0, reached: 0, answered: 0 }))?.code,
    'noOwnRelays'
  );
  assert.equal(readRefusal(10000, withBase(ev(), { answered: 0, heard: 0 }))?.code, 'noAnswer');
  assert.equal(readRefusal(10000, withBase(ev(), { answered: 1, heard: 1 }))?.code, 'oneAnswer');
  assert.equal(readRefusal(10000, withBase(ev(), { asked: 5, answered: 2 }))?.code, 'relays');
  assert.equal(readRefusal(10000, withBase(ev(), { answered: 2 })), null);
});

test('readRefusal: "no list" needs every own relay', () => {
  assert.equal(readRefusal(10000, read({ answered: 2 }))?.code, 'relays');
  assert.equal(readRefusal(10000, read()), null);
});

test('readRefusal: a copy dated ahead means a list exists', () => {
  assert.equal(readRefusal(3, read({ ahead: true }))?.code, 'ahead');
  // with a found copy too: relays would keep the future one over the new write (Tron, PR 5 review)
  assert.equal(readRefusal(3, withBase(ev(), { ahead: true }))?.code, 'ahead');
});

test('readRefusal: refuses when a newer copy than the loaded one turned up', () => {
  const fresh = ev({ id: 'new' });
  assert.equal(readRefusal(0, withBase(fresh), { id: 'old' })?.code, 'changed');
  assert.equal(readRefusal(0, withBase(fresh), null)?.code, 'changed'); // page loaded none, relays have one
  assert.equal(readRefusal(0, withBase(fresh), { id: 'new' }), null);
  assert.equal(readRefusal(0, withBase(fresh)), null); // not tracked
});

test('listRefusal: never signs an empty list', () => {
  const base = ev({ tags: people(3) });
  assert.equal(listRefusal({ kind: 3, read: withBase(base), tags: [] })?.code, 'empty');
  assert.equal(listRefusal({ kind: 10050, read: read(), tags: [] })?.code, 'empty');
  assert.equal(listRefusal({ kind: 10002, read: read(), tags: [['client', 'x']] })?.code, 'empty');
  // 1 -> 0 is a single removal of the last entry, as Nostr Vault allows
  const one = ev({ tags: people(1) });
  assert.equal(listRefusal({ kind: 3, read: withBase(one), tags: [] }), null);
  // a mute list with only private (encrypted) entries is not empty
  const priv = ev({ kind: 10000, tags: [], content: 'ciphertext' });
  assert.equal(
    listRefusal({ kind: 10000, read: withBase(priv), tags: [], content: 'ciphertext' }),
    null
  );
});

test('listRefusal: refuses dropping most follows', () => {
  const big = ev({ tags: people(100) });
  assert.equal(listRefusal({ kind: 3, read: withBase(big), tags: people(40) })?.code, 'shrink');
  assert.equal(listRefusal({ kind: 3, read: withBase(big), tags: people(101) }), null);
  // a relay serving a truncated copy newer-dated than the real one: the app's count catches it
  const truncated = ev({ tags: people(5) });
  assert.equal(
    listRefusal({ kind: 3, read: withBase(truncated), tags: people(6), appCount: 300 })?.code,
    'shrink'
  );
  // a seen older copy with many entries catches it too
  const older = ev({ id: 'old', created_at: AT - 1000, tags: people(200) });
  const r = read({ base: truncated, seen: [truncated, older] });
  assert.equal(listRefusal({ kind: 10000, read: r, tags: people(6) })?.code, 'shrink');
  // small lists are not size-guarded
  assert.equal(
    listRefusal({ kind: 3, read: withBase(ev({ tags: people(10) })), tags: people(1) }),
    null
  );
});

test('listRefusal: the app shows entries but the relays have no list', () => {
  assert.equal(
    listRefusal({ kind: 3, read: read(), tags: people(1), appCount: 50 })?.code,
    'relays'
  );
  assert.equal(listRefusal({ kind: 3, read: read(), tags: people(1), appCount: 0 }), null); // a first list
});

test('listRefusal: a relay list needs a read and a write relay', () => {
  assert.equal(
    listRefusal({ kind: 10002, read: read(), tags: [['r', 'wss://a', 'read']] })?.code,
    'noWrite'
  );
  assert.equal(
    listRefusal({ kind: 10002, read: read(), tags: [['r', 'wss://a', 'write']] })?.code,
    'noRead'
  );
  assert.equal(listRefusal({ kind: 10002, read: read(), tags: [['r', 'wss://a']] }), null);
});

test('nextCreatedAt: after the old copy even with a slow clock', () => {
  assert.equal(nextCreatedAt(ev({ created_at: AT - 5 }), AT), AT);
  assert.equal(nextCreatedAt(ev({ created_at: AT + 60 }), AT), AT + 61);
  assert.equal(nextCreatedAt(undefined, AT), AT);
});

test('editedTags: keeps every other tag in order', () => {
  const base = ev({
    tags: [
      ['p', pk(1), 'wss://hint', 'alice'],
      ['t', 'x'],
      ['p', pk(2)],
    ],
  });
  assert.deepEqual(editedTags(base, 'p', pk(3), true), [...base.tags, ['p', pk(3)]]);
  assert.deepEqual(editedTags(base, 'p', pk(2), false), [base.tags[0], base.tags[1]]);
  assert.deepEqual(editedTags(undefined, 'p', pk(3), true), [['p', pk(3)]]);
});

test('dmRelaysOf: kind 10050 relays come from relay tags, not JSON content', () => {
  const e = ev({
    kind: 10050,
    tags: [
      ['relay', 'wss://inbox.example/'],
      ['relay', 'wss://inbox.example'],
      ['relay', 'https://no'],
      ['r', 'wss://x'],
    ],
    content: JSON.stringify({ 'wss://json.example': { read: true } }),
  });
  assert.deepEqual(dmRelaysOf(e), ['wss://inbox.example']);
  assert.deepEqual(dmRelaysOf(undefined), []);
});
