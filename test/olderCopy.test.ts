// The shared save rule when the relay holding the newest copy drops and the others only offer an older one (Tron,
// PR 26): nothing is signed, and the page is never given the older copy to save next.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import NDK, { NDKPrivateKeySigner } from '@nostr-dev-kit/ndk';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import {
  addressableRefusal,
  EXTENDED_D,
  EXTENDED_KIND,
  LAYOUT_D,
  LAYOUT_KIND,
  loadedFrom,
  MEDIA_SERVERS_KIND,
  replaces,
  TOP8_D,
  TOP8_KIND,
  type Loaded,
} from '../src/utils/addressable.ts';
import { saveOwnAddressable } from '../src/utils/addressableWrite.ts';
import type { AskRelay } from '../src/utils/listRead.ts';
import type { ListNotSaved, ListRead } from '../src/utils/listSafety.ts';

const sk = generateSecretKey();
const pubkey = getPublicKey(sk);
const NOW = Math.floor(Date.now() / 1000);
const RELAYS = ['wss://one.example', 'wss://two.example', 'wss://three.example'];
const sign = (kind: number, tags: string[][], age: number) =>
  finalizeEvent({ kind, created_at: NOW - age, tags, content: 'x' }, sk);
const relayList = sign(
  10002,
  RELAYS.map((r) => ['r', r]),
  5000
);
const answers =
  (held: (Event | null | 'down')[]): AskRelay =>
  async (url, filter) => {
    if (filter.kinds[0] === 10002) return { events: [relayList], answered: true, connected: true };
    const hit = held[RELAYS.indexOf(url)] ?? null;
    if (hit === 'down') return { events: [], answered: false, connected: false };
    return { events: hit ? [hit] : [], answered: true, connected: true };
  };

for (const [name, kind, d] of [
  ['media servers', MEDIA_SERVERS_KIND, undefined],
  ['Top 8', TOP8_KIND, TOP8_D],
  ['profile details', EXTENDED_KIND, EXTENDED_D],
  ['page design', LAYOUT_KIND, LAYOUT_D],
] as const) {
  const tags = d ? [['d', d]] : [];
  const older = sign(kind, tags, 900);
  const mine = sign(kind, tags, 100);
  const newer = sign(kind, tags, 10);
  /** One save by a page that loaded `loaded`: the refusal, and that nothing was built. */
  const refused = async (loaded: Loaded | undefined, held: (Event | null | 'down')[]) => {
    const ndk = new NDK({ signer: new NDKPrivateKeySigner(sk), explicitRelayUrls: [] });
    ndk.activeUser = ndk.getUser({ pubkey });
    const build = () => assert.fail('built an event');
    return saveOwnAddressable(ndk, { kind, d, loaded, ask: answers(held), build }).then(
      () => assert.fail('saved'),
      (e: ListNotSaved) => e
    );
  };

  test(`${name}: only an older copy is offered, so the save is refused and the page keeps its own`, async () => {
    for (const held of [
      [older, older, 'down'],
      [older, null, 'down'],
      [null, null, 'down'],
      [null, null, null],
    ] as (Event | null | 'down')[][]) {
      const e = await refused(loadedFrom(mine), held);
      assert.ok(['older', 'relays'].includes(e.code), e.code);
      assert.equal(e.latest, undefined);
    }
    const e = await refused(loadedFrom(mine), [older, older, 'down']);
    assert.equal(e.code, 'older');
    assert.match(e.message, /relay is missing/);
  });

  test(`${name}: a copy from too few relays never refills the page; a really newer one does`, async () => {
    for (const loaded of [loadedFrom(mine), null, undefined])
      assert.equal((await refused(loaded, [older, 'down', 'down'])).latest, undefined);
    for (const loaded of [loadedFrom(mine), null, undefined])
      assert.equal((await refused(loaded, [newer, newer, mine])).latest?.id, newer.id);
  });
}

test('copies made in the same second: the lower id is the newer one', () => {
  const at = NOW - 5;
  const copy = (id: string) => ({ id, created_at: at });
  const code = (offered: string, loaded: string) =>
    addressableRefusal(
      TOP8_KIND,
      {
        base: copy(offered) as ListRead['base'],
        seen: [],
        asked: 2,
        reached: 2,
        answered: 2,
        heard: 2,
        indexAnswered: true,
        ahead: false,
      },
      copy(loaded)
    )?.code;
  assert.equal(code('a', 'b'), 'changed');
  assert.equal(code('b', 'a'), 'older');
  assert.equal(code('a', 'a'), undefined);
});

test('a page load keeps the held copy only when it is newer than the one the relays answered with', () => {
  const held = { id: 'b', created_at: NOW };
  assert.equal(replaces(held, { id: 'a', created_at: NOW - 1 }), true);
  assert.equal(replaces(held, { id: 'c', created_at: NOW }), true);
  assert.equal(replaces(held, { id: 'a', created_at: NOW }), false);
  assert.equal(replaces(held, held), false);
  assert.equal(replaces(held, { id: 'c', created_at: NOW + 1 }), false);
});
