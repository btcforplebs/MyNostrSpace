// Count, search and stranger-named relays stay out of the app's feeds and publishing (src/lib/relays/asidePool.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import NDK, { NDKEvent, NDKPrivateKeySigner } from '@nostr-dev-kit/ndk';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { askAside, asidePool } from '../src/lib/relays/asidePool.ts';
import { fetchEventsSettled } from '../src/lib/relays/fetchSettled.ts';
import { countOn, onFirstUp } from '../src/lib/requests/count.ts';
import { findAddress } from '../src/lib/requests/findEvent.ts';
import { fakeRelay } from './support/fakeRelay.ts';

const sk = generateSecretKey();
const pubkey = getPublicKey(sk);

test('a relay asked for a count, a search or a linked post gets no feed read and no published note', async () => {
  const post = finalizeEvent(
    { kind: 30023, created_at: 1700000000, tags: [['d', 'x']], content: 'linked' },
    sk
  );
  const own = await fakeRelay();
  const aside = await fakeRelay([post]);
  const index = await fakeRelay();
  const ndk = new NDK({
    explicitRelayUrls: [own.url],
    outboxRelayUrls: [index.url],
    signer: NDKPrivateKeySigner.generate(),
  });
  try {
    await ndk.connect(2000);
    assert.equal(await countOn(ndk, [own.url, aside.url], { kinds: [30023] }), 1);
    const search = askAside(ndk, [aside.url]);
    assert.ok(search);
    assert.equal((await fetchEventsSettled(ndk, { kinds: [30023] }, search)).size, 1);
    const address = { kind: 30023, pubkey, identifier: 'x', relays: [aside.url] };
    assert.equal((await findAddress(ndk, address, (urls) => urls))?.content, 'linked');
    assert.equal(onFirstUp(ndk, [aside.url, own.url]).pool, asidePool(ndk));

    // Still connected to it, on the aside pool only.
    assert.deepEqual(
      [...ndk.pool.relays.values()].map((r) => r.url),
      [`${own.url}/`]
    );
    const before = aside.received.length;
    assert.equal(asidePool(ndk).connectedRelays().length, 1);
    await ndk.fetchEvents({ kinds: [1], limit: 5 });
    const note = new NDKEvent(ndk, { kind: 1, content: 'hi' } as never);
    await note.publish();
    assert.ok(own.received.some((m) => m[0] === 'EVENT'));
    assert.deepEqual(
      aside.received.slice(before).filter((m) => m[0] !== 'CLOSE'),
      []
    );
  } finally {
    for (const pool of [ndk.pool, ndk.outboxPool, asidePool(ndk)])
      for (const r of pool?.relays.values() ?? []) r.disconnect();
    await Promise.all([own, aside, index].map((r) => r.close()));
  }
});

test('a relay on a request budget is not asked behind the budget', () => {
  assert.equal(askAside(new NDK({ enableOutboxModel: false }), ['wss://relay.damus.io']), null);
});

test('every search screen asks on the aside pool', () => {
  for (const f of ['Search/SearchPage', 'Shared/MentionInput', 'Profile/Top8Editor']) {
    const code = readFileSync(join(import.meta.dirname, `../src/components/${f}.tsx`), 'utf8');
    assert.match(code, /askAside\(ndk, APP_RELAYS\.SEARCH\)/);
    assert.doesNotMatch(code, /fromRelayUrls\(APP_RELAYS\.SEARCH/);
  }
});
