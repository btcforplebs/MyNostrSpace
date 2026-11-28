// readOwnList (utils/listRead.ts) against fake relays: which answers count, and signature checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSecretKey, getPublicKey, finalizeEvent } from 'nostr-tools/pure';
import { readOwnList, type AskRelay, type RelayAnswer } from '../src/utils/listRead.ts';
import { INDEX_RELAY, MAX_SKEW, listRefusal, type ListEvent } from '../src/utils/listSafety.ts';

const sk = generateSecretKey();
const ME = getPublicKey(sk);
const AT = Math.floor(Date.now() / 1000);
const sign = (kind: number, tags: string[][], created_at: number, content = '') =>
  finalizeEvent({ kind, tags, content, created_at }, sk) as unknown as ListEvent;
const pk = (i: number) => i.toString(16).padStart(64, '0');
const people = (n: number) => Array.from({ length: n }, (_, i) => ['p', pk(i + 1)]);

const relayList = sign(
  10002,
  [
    ['r', 'wss://a'],
    ['r', 'wss://b', 'write'],
    ['r', 'wss://c', 'read'],
  ],
  AT - 5000
);

/** A fake network: per URL, the events it holds and how it answers. */
function net(
  relays: Record<string, { events?: ListEvent[]; mode?: 'eose' | 'slow' | 'down' }>
): AskRelay {
  return async (url, filter): Promise<RelayAnswer> => {
    const r = relays[url] ?? { mode: 'down' as const };
    const mode = r.mode ?? 'eose';
    if (mode === 'down') return { events: [], answered: false, connected: false };
    const events = (r.events ?? []).filter(
      (e) => filter.kinds.includes(e.kind) && filter.authors.includes(e.pubkey)
    );
    return { events, answered: mode === 'eose', connected: true };
  };
}
const lookup = ['wss://lookup'];

test('own relays come from the kind 10002; only their EOSE counts', async () => {
  const list = sign(3, people(20), AT - 100);
  const ask = net({
    'wss://lookup': { events: [relayList] },
    'wss://a': { events: [list, relayList] },
    'wss://b': { events: [list] },
    'wss://c': { mode: 'slow' },
    [INDEX_RELAY]: { events: [relayList] },
  });
  const { read, writeRelays } = await readOwnList(ME, 3, { ask, lookup, at: AT });
  assert.equal(read.asked, 3);
  assert.equal(read.answered, 2);
  assert.equal(read.reached, 3);
  assert.equal(read.heard, 4); // own a+b, the app relay, purplepag.es
  assert.equal(read.indexAnswered, true);
  assert.equal(read.base?.id, list.id);
  assert.deepEqual(writeRelays, ['wss://a', 'wss://b']);
});

test('the newest copy wins, from whichever own relay holds it', async () => {
  const old = sign(10000, people(3), AT - 500);
  const fresh = sign(10000, people(4), AT - 50);
  const ask = net({
    'wss://lookup': { events: [relayList] },
    'wss://a': { events: [old] },
    'wss://b': { events: [fresh] },
    'wss://c': { events: [old] },
  });
  const { read } = await readOwnList(ME, 10000, { ask, lookup, at: AT });
  assert.equal(read.base?.id, fresh.id);
  assert.equal(read.seen.length, 3);
});

test('a relay that is down drops out of reached; a slow one does not', async () => {
  const ask = net({
    'wss://lookup': { events: [relayList] },
    'wss://a': { events: [sign(3, people(2), AT - 9)] },
    'wss://b': { mode: 'down' },
    'wss://c': { mode: 'slow' },
  });
  const { read } = await readOwnList(ME, 3, { ask, lookup, at: AT });
  assert.equal(read.reached, 2);
  assert.equal(read.answered, 1);
});

test('no relay list found: own relays unknown, every write refused', async () => {
  const ask = net({ 'wss://lookup': {}, [INDEX_RELAY]: {} });
  const { read } = await readOwnList(ME, 3, { ask, lookup, at: AT });
  assert.equal(read.asked, 0);
  assert.equal(listRefusal({ kind: 3, read, tags: people(1) })?.code, 'noOwnRelays');
});

test('a forged copy (bad signature) is ignored', async () => {
  const real = sign(3, people(30), AT - 1000);
  const forged = { ...sign(3, people(1), AT - 10), sig: real.sig } as ListEvent;
  const ask = net({
    'wss://lookup': { events: [relayList] },
    'wss://a': { events: [real, forged] },
    'wss://b': { events: [forged] },
    'wss://c': { events: [real] },
  });
  const { read } = await readOwnList(ME, 3, { ask, lookup, at: AT });
  assert.equal(read.base?.id, real.id);
});

test('a copy dated too far ahead is skipped but flagged', async () => {
  const future = sign(3, people(5), AT + MAX_SKEW + 60);
  const ask = net({
    'wss://lookup': { events: [relayList] },
    'wss://a': { events: [future] },
    'wss://b': {},
    'wss://c': {},
  });
  const { read } = await readOwnList(ME, 3, { ask, lookup, at: AT });
  assert.equal(read.base, undefined);
  assert.equal(read.ahead, true);
  assert.equal(listRefusal({ kind: 3, read, tags: people(1) })?.code, 'ahead');
});

test('end to end: a follow-wipe from a relay serving one truncated copy is refused', async () => {
  const real = sign(3, people(150), AT - 3000);
  const truncated = sign(3, people(2), AT - 10);
  const ask = net({
    'wss://lookup': { events: [relayList] },
    'wss://a': { events: [truncated] },
    'wss://b': { events: [real] },
    'wss://c': { events: [real] },
  });
  const { read } = await readOwnList(ME, 3, { ask, lookup, at: AT });
  assert.equal(read.base?.id, truncated.id);
  assert.equal(
    listRefusal({ kind: 3, read, tags: [...truncated.tags, ['p', pk(999)]] })?.code,
    'shrink'
  );
});

test("a list held only on the app's relays is the base, but they never count as own answers", async () => {
  const list = sign(3, people(40), AT - 200);
  const ask = net({
    'wss://lookup': { events: [relayList, list] },
    'wss://a': {},
    'wss://b': {},
    'wss://c': {},
  });
  const { read } = await readOwnList(ME, 3, { ask, lookup, at: AT });
  assert.equal(read.base?.id, list.id);
  assert.equal(read.answered, 3);
  assert.equal(read.asked, 3);
  // a one-entry write on top of it keeps the 40: the edit starts from the found copy, not from nothing
  assert.equal(listRefusal({ kind: 3, read, tags: people(1) })?.code, 'shrink');
});

test('app relays alone never make a list known', async () => {
  const list = sign(3, people(5), AT - 200);
  const ask = net({
    'wss://lookup': { events: [relayList, list] },
    'wss://a': { mode: 'down' },
    'wss://b': { mode: 'down' },
    'wss://c': { mode: 'down' },
  });
  const { read } = await readOwnList(ME, 3, { ask, lookup, at: AT });
  assert.equal(read.answered, 0);
  assert.notEqual(listRefusal({ kind: 3, read, tags: [...list.tags, ['p', pk(77)]] }), null);
});
