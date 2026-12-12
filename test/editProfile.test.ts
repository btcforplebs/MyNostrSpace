// Edit profile saves (utils/addressable.ts + readOwnList with a d tag) and the Top 8 search box
// (lib/profile/peopleSearch.ts). The data-loss cases from the 2026-12-12 audit: a Top 8 or extended details save
// built on a copy that never loaded (slow relay) must be refused, never sent as an empty list/form.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSecretKey, getPublicKey, finalizeEvent } from 'nostr-tools/pure';
import { nip19 } from 'nostr-tools';
import { readOwnList, type AskRelay, type RelayAnswer } from '../src/utils/listRead.ts';
import type { ListEvent } from '../src/utils/listSafety.ts';
import {
  EXTENDED_D,
  EXTENDED_KIND,
  LAYOUT_D,
  LAYOUT_KIND,
  TOP8_D,
  TOP8_KIND,
  addressableRefusal,
  extendedContent,
  layoutRefusal,
  layoutTags,
  moveItem,
  sameData,
  top8People,
  top8Tags,
} from '../src/utils/addressable.ts';
import { classifyQuery, matchByName, nameScore } from '../src/lib/profile/peopleSearch.ts';

const sk = generateSecretKey();
const ME = getPublicKey(sk);
const AT = Math.floor(Date.now() / 1000);
const sign = (kind: number, tags: string[][], created_at: number, content = '') =>
  finalizeEvent({ kind, tags, content, created_at }, sk) as unknown as ListEvent;
const pk = (i: number) => i.toString(16).padStart(64, '0');
const relayList = sign(
  10002,
  [
    ['r', 'wss://a'],
    ['r', 'wss://b'],
  ],
  AT - 5000
);
const lookup = ['wss://lookup'];

function net(
  relays: Record<string, { events?: ListEvent[]; mode?: 'eose' | 'slow' | 'down' }>
): AskRelay {
  return async (url, filter): Promise<RelayAnswer> => {
    const r = relays[url] ?? { mode: 'down' as const };
    const mode = r.mode ?? 'eose';
    if (mode === 'down') return { events: [], answered: false, connected: false };
    const events = (r.events ?? []).filter(
      (e) =>
        filter.kinds.includes(e.kind) &&
        filter.authors.includes(e.pubkey) &&
        (!filter['#d'] || e.tags.some((t) => t[0] === 'd' && filter['#d']!.includes(t[1])))
    );
    return { events, answered: mode === 'eose', connected: true };
  };
}

const top8 = sign(
  TOP8_KIND,
  [
    ['d', TOP8_D],
    ['p', pk(1)],
    ['p', pk(2)],
  ],
  AT - 100
);
// An old NIP-51 list of the same kind with another d tag: never the Top 8's base.
const otherList = sign(
  TOP8_KIND,
  [
    ['d', 'friends'],
    ['p', pk(9)],
  ],
  AT - 10
);

test('readOwnList with d: only that address counts', async () => {
  const ask = net({
    'wss://lookup': { events: [relayList] },
    'wss://a': { events: [top8, otherList] },
    'wss://b': { events: [top8] },
  });
  const { read } = await readOwnList(ME, TOP8_KIND, { ask, lookup, at: AT, d: TOP8_D });
  assert.equal(read.base?.id, top8.id);
  assert.equal(addressableRefusal(TOP8_KIND, read, { id: top8.id }), null);
});

test('a relay that ignores #d still cannot hand over another address', async () => {
  const sloppy: AskRelay = async (url) =>
    url === 'wss://lookup'
      ? { events: [relayList], answered: true, connected: true }
      : { events: [otherList], answered: true, connected: true };
  const { read } = await readOwnList(ME, TOP8_KIND, { ask: sloppy, lookup, at: AT, d: TOP8_D });
  assert.equal(read.base, undefined);
});

test('Top 8 never loaded (slow relay): save refused, not an empty list', async () => {
  const ask = net({
    'wss://lookup': { events: [relayList] },
    'wss://a': { events: [top8] },
    'wss://b': { events: [top8] },
  });
  const { read } = await readOwnList(ME, TOP8_KIND, { ask, lookup, at: AT, d: TOP8_D });
  // The page never finished loading.
  assert.equal(addressableRefusal(TOP8_KIND, read, undefined)?.code, 'notLoaded');
  // NDK said "none" (it timed out) but the relays hold one.
  assert.equal(addressableRefusal(TOP8_KIND, read, null)?.code, 'notLoaded');
});

test('another app saved since the page loaded: refused', async () => {
  const newer = sign(
    TOP8_KIND,
    [
      ['d', TOP8_D],
      ['p', pk(3)],
    ],
    AT - 5
  );
  const ask = net({
    'wss://lookup': { events: [relayList] },
    'wss://a': { events: [top8, newer] },
    'wss://b': { events: [newer] },
  });
  const { read } = await readOwnList(ME, TOP8_KIND, { ask, lookup, at: AT, d: TOP8_D });
  assert.equal(addressableRefusal(TOP8_KIND, read, { id: top8.id })?.code, 'changed');
});

test('a first save needs every own relay to say "none"', async () => {
  const half = net({
    'wss://lookup': { events: [relayList] },
    'wss://a': {},
    'wss://b': { mode: 'slow' },
  });
  let { read } = await readOwnList(ME, EXTENDED_KIND, { ask: half, lookup, at: AT, d: EXTENDED_D });
  assert.ok(addressableRefusal(EXTENDED_KIND, read, null));
  const all = net({ 'wss://lookup': { events: [relayList] }, 'wss://a': {}, 'wss://b': {} });
  ({ read } = await readOwnList(ME, EXTENDED_KIND, { ask: all, lookup, at: AT, d: EXTENDED_D }));
  assert.equal(addressableRefusal(EXTENDED_KIND, read, null), null);
});

test('relays down: refused even with the right copy loaded', async () => {
  const ask = net({ 'wss://lookup': { events: [relayList] } });
  const { read } = await readOwnList(ME, TOP8_KIND, { ask, lookup, at: AT, d: TOP8_D });
  assert.equal(addressableRefusal(TOP8_KIND, read, { id: top8.id })?.code, 'noAnswer');
});

test('top8People: valid keys, each once, at most 8, in order', () => {
  const tags = [
    ['d', 'top8'],
    ['p', pk(2)],
    ['p', 'not-a-key'],
    ['p', pk(1)],
    ['p', pk(2)],
    ...Array.from({ length: 10 }, (_, i) => ['p', pk(i + 10)]),
  ];
  const out = top8People(tags);
  assert.equal(out.length, 8);
  assert.deepEqual(out.slice(0, 2), [pk(2), pk(1)]);
});

test('top8Tags: new order, other tags kept, one d and one client', () => {
  const base = sign(
    TOP8_KIND,
    [
      ['d', TOP8_D],
      ['title', 'My Top 8'],
      ['client', 'X'],
      ['p', pk(1)],
    ],
    AT
  );
  const tags = top8Tags(base, [pk(3), pk(1)]);
  assert.deepEqual(tags, [
    ['d', TOP8_D],
    ['title', 'My Top 8'],
    ['client', 'MyNostrSpace'],
    ['p', pk(3)],
    ['p', pk(1)],
  ]);
  assert.deepEqual(top8Tags(undefined, []), [
    ['d', TOP8_D],
    ['client', 'MyNostrSpace'],
  ]);
});

test('extendedContent keeps keys the form does not know', () => {
  const raw = JSON.stringify({ headline: 'old', heroes: 'Satoshi', city: 'X' });
  const out = JSON.parse(extendedContent(raw, { headline: 'new', city: '' }));
  assert.deepEqual(out, { headline: 'new', heroes: 'Satoshi', city: '' });
  assert.deepEqual(JSON.parse(extendedContent('not json', { a: 1 })), { a: 1 });
});

test('moveItem and sameData', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c']);
  assert.deepEqual(moveItem(['a', 'b', 'c'], 2, -1), ['a', 'c', 'b']);
  const l = ['a', 'b'];
  assert.equal(moveItem(l, 0, -1), l);
  assert.ok(sameData({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1, d: undefined }));
  assert.ok(!sameData(['a', 'b'], ['b', 'a']));
});

test('classifyQuery: keys at once, NIP-05, names', () => {
  const npub = nip19.npubEncode(ME);
  assert.deepEqual(classifyQuery(` ${npub} `), { type: 'pubkey', pubkey: ME });
  assert.deepEqual(classifyQuery(`nostr:${npub}`), { type: 'pubkey', pubkey: ME });
  assert.deepEqual(classifyQuery(nip19.nprofileEncode({ pubkey: ME, relays: [] })), {
    type: 'pubkey',
    pubkey: ME,
  });
  assert.deepEqual(classifyQuery(ME.toUpperCase()), { type: 'pubkey', pubkey: ME });
  assert.deepEqual(classifyQuery('Dave@Example.test'), {
    type: 'nip05',
    address: 'dave@example.test',
  });
  assert.deepEqual(classifyQuery('ali'), { type: 'name', text: 'ali' });
  assert.deepEqual(classifyQuery('npub1broken'), { type: 'name', text: 'npub1broken' });
  assert.deepEqual(classifyQuery('  '), { type: 'empty' });
});

test('name search: display name and name, starts-with first', () => {
  const rows = [
    { pk: 'carol', p: { displayName: 'Carol' } },
    { pk: 'alice', p: { name: 'alice', displayName: 'Alice A' } },
    { pk: 'malia', p: { name: 'Malia' } },
    { pk: 'none', p: null },
    { pk: 'dave', p: { name: 'dave', nip05: 'dave@ali.test' } },
  ];
  const got = matchByName(rows, 'ALI', (r) => r.p).map((r) => r.pk);
  assert.deepEqual(got, ['alice', 'malia', 'dave']);
  assert.equal(nameScore({ displayName: 'Carol' }, 'car'), 3);
  assert.equal(nameScore(undefined, 'x'), 0);
});

// Customize Design (kind 30078 d=mynostrspace_layout): the same late-load case. A save before the saved design
// loaded must be refused, never publish the default template or an empty design over it.
const layout = sign(
  LAYOUT_KIND,
  [
    ['d', LAYOUT_D],
    ['t', 'css'],
    ['client', 'MyNostrSpace'],
  ],
  AT - 100,
  'body { background: black; }'
);

test('page design never loaded: save refused, the saved CSS is the base', async () => {
  const ask = net({
    'wss://lookup': { events: [relayList] },
    'wss://a': { events: [layout, otherList] },
    'wss://b': { events: [layout] },
  });
  const { read } = await readOwnList(ME, LAYOUT_KIND, { ask, lookup, at: AT, d: LAYOUT_D });
  assert.equal(read.base?.id, layout.id);
  assert.equal(addressableRefusal(LAYOUT_KIND, read, undefined)?.code, 'notLoaded');
  assert.match(addressableRefusal(LAYOUT_KIND, read, undefined)!.text, /page design/);
  // NDK answered "none" (timed out) but the relays hold one.
  assert.equal(addressableRefusal(LAYOUT_KIND, read, null)?.code, 'notLoaded');
  assert.equal(addressableRefusal(LAYOUT_KIND, read, { id: layout.id }), null);
});

test('page design: relays down refused, first save needs every own relay', async () => {
  let { read } = await readOwnList(ME, LAYOUT_KIND, {
    ask: net({ 'wss://lookup': { events: [relayList] } }),
    lookup,
    at: AT,
    d: LAYOUT_D,
  });
  assert.equal(addressableRefusal(LAYOUT_KIND, read, { id: layout.id })?.code, 'noAnswer');
  ({ read } = await readOwnList(ME, LAYOUT_KIND, {
    ask: net({
      'wss://lookup': { events: [relayList] },
      'wss://a': {},
      'wss://b': { mode: 'slow' },
    }),
    lookup,
    at: AT,
    d: LAYOUT_D,
  }));
  assert.ok(addressableRefusal(LAYOUT_KIND, read, null));
});

test('page design: blank CSS is never published; tags keep extras, one of each own tag', () => {
  assert.equal(layoutRefusal('  \n\t')?.code, 'empty');
  assert.equal(layoutRefusal('')?.code, 'empty');
  assert.equal(layoutRefusal('body{}'), null);
  const base = sign(
    LAYOUT_KIND,
    [
      ['d', LAYOUT_D],
      ['t', 'css'],
      ['alt', 'old'],
      ['client', 'X'],
      ['theme', 'emo'],
    ],
    AT
  );
  assert.deepEqual(layoutTags(base), [
    ['d', LAYOUT_D],
    ['theme', 'emo'],
    ['t', 'css'],
    ['alt', 'MyNostrSpace Custom Layout'],
    ['client', 'MyNostrSpace'],
  ]);
  assert.deepEqual(layoutTags(undefined)[0], ['d', LAYOUT_D]);
});
