// nostr:naddr links open the post they name (src/lib/content/addressLink.ts, src/lib/requests/findEvent.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import NDK from '@nostr-dev-kit/ndk';
import { naddrEncode, npubEncode } from 'nostr-tools/nip19';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { addressFromNaddr, addressPath, pathSegment } from '../src/lib/content/addressLink.ts';
import { findAddress } from '../src/lib/requests/findEvent.ts';
import { routeFor } from '../seo.js';
import { fakeRelay } from './support/fakeRelay.ts';

const PK = 'a'.repeat(64);
const pathOf = (kind: number, identifier: string) => {
  const naddr = naddrEncode({ kind, pubkey: PK, identifier, relays: ['wss://r.example'] });
  return { naddr, path: addressPath(addressFromNaddr(naddr)!, naddr) };
};

test('an article opens its blog page and a stream its live page, whatever is in the identifier', () => {
  assert.equal(pathOf(30023, 'my-post').path, `/blog/${PK}/my-post`);
  assert.equal(pathOf(30311, 'show').path, `/live/${PK}/show`);
  assert.equal(pathOf(30023, 'a b/c?d#e%').path, `/blog/${PK}/a%20b%2Fc%3Fd%23e%25`);
});

test('any other kind opens its thread page, not the author profile', () => {
  for (const kind of [30402, 34235, 30818]) {
    const { naddr, path } = pathOf(kind, 'x');
    assert.equal(path, `/thread/${naddr}`);
  }
  for (const d of ['', '.', '..']) {
    const { naddr, path } = pathOf(30023, d);
    assert.equal(path, `/thread/${naddr}`);
  }
});

test('the server knows every one of those pages (none is a 404)', () => {
  for (const [kind, d] of [
    [30023, 'a b/c?d'],
    [30311, 'show'],
    [30402, 'x'],
  ] as const)
    assert.notEqual(routeFor(pathOf(kind, d).path).type, 'notfound');
});

test('no identifier can throw: half a surrogate pair, or not text at all', () => {
  assert.equal(pathSegment('\ud800'), '%EF%BF%BD');
  assert.equal(pathSegment('a\udc00/b'), 'a%EF%BF%BD%2Fb');
  assert.equal(pathSegment('🐝'), encodeURIComponent('🐝'));
  for (const v of [undefined, null, 5, {}, { toString: 1 }]) assert.equal(pathSegment(v), '');
  // FeedItem's article card draws a stranger's d tag: it must use the safe one.
  const card = readFileSync(
    join(import.meta.dirname, '../src/components/Shared/FeedItem.tsx'),
    'utf8'
  );
  assert.match(card, /\/blog\/\$\{event\.pubkey\}\/\$\{pathSegment\(/);
  assert.doesNotMatch(card, /encodeURIComponent/);
});

test('what is not an naddr is null', () => {
  for (const s of [undefined, '', 'naddr1garbage', npubEncode(PK)])
    assert.equal(addressFromNaddr(s), null);
  const { naddr } = pathOf(30023, 'x');
  assert.deepEqual(addressFromNaddr(`nostr:${naddr}`)?.relays, ['wss://r.example']);
});

test("a post the app's relays don't have is found on the link's relay; one they have asks nobody else", async () => {
  const sk = generateSecretKey();
  const post = (d: string) =>
    finalizeEvent({ kind: 30402, created_at: 1700000000, tags: [['d', d]], content: d }, sk);
  const own = await fakeRelay([post('here')]);
  const hint = await fakeRelay([post('away')]);
  const ndk = new NDK({ explicitRelayUrls: [own.url] });
  try {
    await ndk.connect(2000);
    const find = (identifier: string) =>
      findAddress(
        ndk,
        { kind: 30402, pubkey: getPublicKey(sk), identifier, relays: [hint.url] },
        (urls) => urls
      );
    assert.equal((await find('here'))?.content, 'here');
    assert.equal(hint.received.length, 0);
    assert.equal((await find('away'))?.content, 'away');
  } finally {
    for (const r of ndk.pool.relays.values()) r.disconnect();
    await own.close();
    await hint.close();
  }
});
