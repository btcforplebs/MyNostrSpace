// Quoted notes (src/lib/requests/findNote.ts): many at once stay a few requests, and none says "not found" early.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import NDK from '@nostr-dev-kit/ndk';
import { asidePool, mayAskAside } from '../src/lib/relays/asidePool.ts';
import { MAX_STRANGER_RELAYS } from '../src/lib/relays/strangerQueue.ts';
import { findNote } from '../src/lib/requests/findNote.ts';
import { fakeRelay, type FakeRelay } from './support/fakeRelay.ts';

const local = (urls: string[]) => urls;
const missing = (n: number) =>
  Array.from({ length: n }, (_, i) => (i + 16).toString(16).padStart(64, 'e'));
const person = () => {
  const sk = generateSecretKey();
  return {
    pubkey: getPublicKey(sk),
    sign: (kind: number, tags: string[][], content = '') =>
      finalizeEvent({ kind, created_at: 1700000000, tags, content }, sk),
  };
};
const reqs = (r: FakeRelay) => r.received.filter((m) => m[0] === 'REQ');

async function app(own: FakeRelay[], index: FakeRelay, run: (ndk: NDK) => Promise<void>) {
  const ndk = new NDK({
    explicitRelayUrls: own.map((r) => r.url),
    outboxRelayUrls: [index.url],
  });
  await ndk.connect(2000);
  try {
    await run(ndk);
  } finally {
    for (const pool of [ndk.pool, ndk.outboxPool, asidePool(ndk)])
      for (const r of pool?.relays.values() ?? []) r.disconnect();
    await Promise.all([...own, index].map((r) => r.close()));
  }
}

test('60 missing quotes by 60 people are two requests per relay and one for their relay lists', async () => {
  const [own, index] = [await fakeRelay(), await fakeRelay()];
  await app([own], index, async (ndk) => {
    const found = await Promise.all(
      missing(60).map((id) => findNote(ndk, id, person().pubkey, { allowed: local }))
    );
    assert.ok(found.every((e) => e === null));
    assert.equal(reqs(own).length, 2);
    const lists = reqs(index).filter((m) => (m[2] as { kinds?: number[] }).kinds?.includes(10002));
    assert.equal(lists.length, 1);
    assert.equal((lists[0][2] as { authors: string[] }).authors.length, 60);
  });
});

test('quotes on relays strangers name wait their turn: the last one is found, not given up on', async () => {
  const ann = person();
  const note = ann.sign(1, [], 'the last quote');
  // Relays that take the connection and never answer.
  const silent = await Promise.all(Array.from({ length: 24 }, () => fakeRelay([], 'silent')));
  const home = await fakeRelay([note]);
  await app([await fakeRelay()], await fakeRelay(), async (ndk) => {
    let peak = 0;
    const watch = setInterval(() => (peak = Math.max(peak, asidePool(ndk).relays.size)), 20);
    const early = new AbortController();
    const hostile = missing(8).map((id, i) =>
      findNote(ndk, id, undefined, {
        hints: silent.slice(i * 3, i * 3 + 3).map((r) => r.url),
        allowed: local,
        signal: early.signal,
      })
    );
    const last = findNote(ndk, note.id, undefined, { hints: [home.url], allowed: local });
    let answered = false;
    void last.then(() => (answered = true));
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(answered, false); // its turn hasn't come: still loading
    assert.equal((await last)?.content, 'the last quote');
    early.abort(); // the page is left: nothing goes on waiting
    await Promise.all(hostile);
    clearInterval(watch);
    assert.ok(peak <= MAX_STRANGER_RELAYS, `${peak} open`);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(asidePool(ndk).relays.size, 0); // closed after use, not 30 s later
  });
  await Promise.all([...silent, home].map((r) => r.close()));
});

test("the newest of an author's relay lists is used, and damus is never asked aside", async () => {
  const ann = person();
  const note = ann.sign(1, [], 'at home');
  const home = await fakeRelay([note]);
  const index = await fakeRelay([ann.sign(10002, [['r', home.url]])]);
  await app([await fakeRelay()], index, async (ndk) => {
    assert.equal(
      (await findNote(ndk, note.id, ann.pubkey, { allowed: local }))?.content,
      'at home'
    );
  });
  await home.close();
  assert.equal(mayAskAside('wss://relay.damus.io/'), false);
  assert.equal(mayAskAside('wss://relay.example/'), true);
});
