// Home's status box (src/lib/content/statusPost.ts): one click, one note, and a failure is reported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import NDK, { NDKEvent, NDKPrivateKeySigner } from '@nostr-dev-kit/ndk';
import { StatusPoster, postFailure } from '../src/lib/content/statusPost.ts';
import { fakeRelay } from './support/fakeRelay.ts';

const sent = (relay: { received: unknown[][] }) =>
  relay.received.filter((m) => m[0] === 'EVENT').map((m) => m[1] as NDKEvent);

test('two clicks publish one note; the next one goes out after it', async () => {
  const relay = await fakeRelay();
  const ndk = new NDK({
    explicitRelayUrls: [relay.url],
    signer: NDKPrivateKeySigner.generate(),
  });
  await ndk.connect(2000);
  try {
    const poster = new StatusPoster();
    const two = [poster.post(ndk, 'hello', 'Happy'), poster.post(ndk, 'hello', 'Happy')];
    assert.deepEqual(await Promise.all(two), [true, false]);
    assert.equal(sent(relay).length, 1);
    assert.equal(sent(relay)[0].content, 'Mood: Happy\n\nhello');
    assert.deepEqual(sent(relay)[0].tags, [
      ['mood', 'Happy'],
      ['client', 'MyNostrSpace'],
    ]);
    assert.equal(await poster.post(ndk, 'hello', 'None'), true);
    assert.equal(sent(relay).length, 2);
  } finally {
    for (const r of ndk.pool.relays.values()) r.disconnect();
    await relay.close();
  }
});

test('a failure is thrown, and the retry sends the very same note', async (t) => {
  const ndk = new NDK({ explicitRelayUrls: [], signer: NDKPrivateKeySigner.generate() });
  const ids: string[] = [];
  let fail = true;
  t.mock.method(NDKEvent.prototype, 'publish', async function (this: NDKEvent) {
    ids.push(this.id);
    if (fail) throw new Error('Not enough relays received the event');
    return new Set();
  });
  const poster = new StatusPoster();
  await assert.rejects(poster.post(ndk, 'hi', 'None'), /Not enough relays/);
  await assert.rejects(poster.post(ndk, 'something else', 'None'));
  await assert.rejects(poster.post(ndk, 'hi', 'None'));
  fail = false;
  assert.equal(await poster.post(ndk, 'hi', 'None'), true);
  assert.equal(ids[2], ids[3]);
  assert.notEqual(ids[1], ids[2]);
});

test('every relay refusing is reported as that, a signer saying no in its own words', async () => {
  const relay = await fakeRelay();
  const ndk = new NDK({ explicitRelayUrls: [relay.url], signer: NDKPrivateKeySigner.generate() });
  await ndk.connect(2000);
  await relay.close();
  try {
    const error = await new StatusPoster().post(ndk, 'hi', 'None').catch((e) => e);
    assert.match(postFailure(error), /no relay accepted it/);
    assert.match(postFailure(new Error('User rejected')), /User rejected/);
  } finally {
    for (const r of ndk.pool.relays.values()) r.disconnect();
  }
});

test('Home shows the failure and turns Post off while sending', () => {
  const page = readFileSync(
    join(import.meta.dirname, '../src/components/Home/HomePage.tsx'),
    'utf8'
  );
  assert.match(page, /role="alert"/);
  assert.match(page, /disabled=\{posting\}/);
});
