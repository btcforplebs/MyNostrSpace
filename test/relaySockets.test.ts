// The list read (Phase 0, src/utils/listRead.ts) over real sockets, against in-process fake relays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import { askRelay, readOwnList } from '../src/utils/listRead.ts';
import { listRefusal } from '../src/utils/listSafety.ts';
import { fakeRelay } from './support/fakeRelay.ts';

const sk = generateSecretKey();
const ME = getPublicKey(sk);
const pk = (i: number) => i.toString(16).padStart(64, '0');
const sign = (kind: number, tags: string[][], created_at: number) =>
  finalizeEvent({ kind, tags, content: '', created_at }, sk) as Event;
const AT = Math.floor(Date.now() / 1000);

test('askRelay: a real EOSE is an answer; silence is not; a closed port did not connect', async () => {
  const list = sign(3, [['p', pk(1)]], AT - 10);
  const ok = await fakeRelay([list]);
  const silent = await fakeRelay([list], 'silent');
  try {
    const a = await askRelay(ok.url, { kinds: [3], authors: [ME] }, 2000);
    assert.equal(a.answered, true);
    assert.equal(a.connected, true);
    assert.deepEqual(
      a.events.map((e) => e.id),
      [list.id]
    );
    const s = await askRelay(silent.url, { kinds: [3], authors: [ME] }, 300);
    assert.equal(s.answered, false); // its events came, but no EOSE: not an answer
    assert.equal(s.connected, true);
    const deadUrl = ok.url;
    await ok.close();
    const d = await askRelay(deadUrl, { kinds: [3], authors: [ME] }, 1000);
    assert.equal(d.answered, false);
    assert.equal(d.connected, false);
  } finally {
    await silent.close();
  }
});

test('readOwnList over sockets: own relays from the 10002, a slow one counted as unanswered', async () => {
  const follows = sign(
    3,
    Array.from({ length: 30 }, (_, i) => ['p', pk(i + 1)]),
    AT - 100
  );
  const a = await fakeRelay([follows]);
  const b = await fakeRelay([follows]);
  const c = await fakeRelay([follows], 'silent');
  const lookup = await fakeRelay([]);
  try {
    lookup.events.push(
      sign(
        10002,
        [
          ['r', a.url],
          ['r', b.url],
          ['r', c.url],
        ],
        AT - 1000
      )
    );
    const { read, writeRelays } = await readOwnList(ME, 3, { lookup: [lookup.url] });
    assert.equal(read.asked, 3);
    assert.equal(read.answered, 2);
    assert.equal(read.base?.id, follows.id);
    assert.deepEqual(writeRelays.sort(), [a.url, b.url, c.url].sort());
    assert.equal(listRefusal({ kind: 3, read, tags: [...follows.tags, ['p', pk(99)]] }), null);
    assert.equal(listRefusal({ kind: 3, read, tags: [['p', pk(99)]] })?.code, 'shrink');
  } finally {
    await Promise.all([a, b, c, lookup].map((r) => r.close()));
  }
});

test('the fake relay itself: matching, auth-required, COUNT', async () => {
  const e = sign(1, [], AT);
  const r = await fakeRelay([e], 'auth');
  try {
    const got = await askRelay(r.url, { kinds: [1] }, 1000);
    assert.equal(got.answered, false); // CLOSED auth-required is not an answer
    assert.deepEqual(r.received[0][0], 'REQ');
  } finally {
    await r.close();
  }
});
