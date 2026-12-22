// "Article Not Found" on a direct link (src/lib/requests/findEvent.ts): null only once every relay answered or failed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import NDK, { NDKRelaySet } from '@nostr-dev-kit/ndk';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { findAddress, newestFrom } from '../src/lib/requests/findEvent.ts';
import { fakeRelay, type FakeRelay } from './support/fakeRelay.ts';

const sk = generateSecretKey();
const pubkey = getPublicKey(sk);
const article = (content: string, created_at = 1700000000) =>
  finalizeEvent({ kind: 30023, created_at, tags: [['d', 'post']], content }, sk);
const ADDRESS = { kind: 30023, pubkey, identifier: 'post', relays: [] as string[] };
const FILTER = { kinds: [30023], authors: [pubkey], '#d': ['post'] };

/** An app that has only just started connecting, as on a direct link, and the relays it uses. */
async function fresh(
  relays: FakeRelay[],
  index: FakeRelay,
  run: (ndk: NDK) => Promise<void>,
  extra: string[] = []
) {
  const ndk = new NDK({
    explicitRelayUrls: [...relays.map((r) => r.url), ...extra],
    outboxRelayUrls: [index.url],
  });
  void ndk.connect();
  try {
    await run(ndk);
  } finally {
    for (const pool of [ndk.pool, ndk.outboxPool])
      for (const r of pool?.relays.values() ?? []) r.disconnect();
    await Promise.all([...relays, index].map((r) => r.close()));
  }
}

test('quick relays without the article do not beat the slow one that has it', async () => {
  const relays = [
    await fakeRelay(),
    await fakeRelay(),
    await fakeRelay(),
    await fakeRelay([article('here')], 'normal', 900),
  ];
  await fresh(relays, await fakeRelay(), async (ndk) => {
    assert.equal((await findAddress(ndk, ADDRESS))?.content, 'here');
  });
});

test("the author's write relay is asked while the app's relays are still answering", async () => {
  const away = await fakeRelay([article('away')]);
  const list = finalizeEvent(
    { kind: 10002, created_at: 1700000000, tags: [['r', away.url]], content: '' },
    sk
  );
  const relays = [await fakeRelay(), await fakeRelay(), await fakeRelay([], 'silent')];
  const t0 = Date.now();
  await fresh(relays, await fakeRelay([list], 'normal', 300), async (ndk) => {
    assert.equal((await findAddress(ndk, ADDRESS))?.content, 'away');
    assert.ok(Date.now() - t0 < 4000, 'did not wait out the silent relay');
  });
  await away.close();
});

test('not found is quick once every relay answered or refused, and waits for one that is silent', async () => {
  const gone = await fakeRelay();
  await gone.close();
  await fresh(
    [await fakeRelay(), await fakeRelay([], 'normal', 400)],
    await fakeRelay(),
    async (ndk) => {
      const t0 = Date.now();
      assert.equal(await findAddress(ndk, ADDRESS), null);
      assert.ok(Date.now() - t0 >= 350 && Date.now() - t0 < 4000);
    },
    [gone.url]
  );
  const silent = [await fakeRelay(), await fakeRelay([], 'silent')];
  await fresh(silent, await fakeRelay(), async (ndk) => {
    const relaySet = NDKRelaySet.fromRelayUrls(
      silent.map((r) => r.url),
      ndk
    );
    const t0 = Date.now();
    assert.equal(await newestFrom(ndk, FILTER, relaySet, { maxWait: 1200 }), null);
    assert.ok(Date.now() - t0 >= 1150);
  });
});

test('of two versions the newest is kept, whichever comes last', async () => {
  const relay = await fakeRelay([article('new', 1700000100), article('old')]);
  await fresh([relay], await fakeRelay(), async (ndk) => {
    assert.equal((await findAddress(ndk, ADDRESS))?.content, 'new');
  });
});

test('the blog page shows the article before the author profile lands, and drops a stale answer', () => {
  const page = readFileSync(
    join(import.meta.dirname, '../src/components/Blog/BlogPage.tsx'),
    'utf8'
  );
  assert.ok(page.indexOf('setLoading(false)') < page.indexOf('fetchProfile()'));
  assert.match(page, /if \(cancelled\) return;/);
});
