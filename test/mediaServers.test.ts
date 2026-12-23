// Settings' media server list (kind 10063): a list that didn't load is never saved over, and only what the user
// chose is saved. Fake relays on 127.0.0.1, throwaway keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import NDK, { NDKPrivateKeySigner } from '@nostr-dev-kit/ndk';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import {
  MEDIA_SERVERS_KIND,
  mediaServersOf,
  mediaServerTags,
  type Loaded,
} from '../src/utils/addressable.ts';
import { loadOwnAddressable, saveOwnAddressable } from '../src/utils/addressableWrite.ts';
import type { AskRelay } from '../src/utils/listRead.ts';
import { DEFAULT_BLOSSOM_SERVERS, getUserServers } from '../src/services/blossom.ts';
import { fakeRelay } from './support/fakeRelay.ts';

const kind = MEDIA_SERVERS_KIND;
const sk = generateSecretKey();
const pubkey = getPublicKey(sk);
const RELAYS = ['wss://one.example', 'wss://two.example'];
const NOW = Math.floor(Date.now() / 1000);
const sign = (k: number, tags: string[][], age = 100) =>
  finalizeEvent({ kind: k, created_at: NOW - age, tags, content: '' }, sk);
const relayList = sign(
  10002,
  RELAYS.map((r) => ['r', r])
);
const servers = (...urls: string[]) =>
  sign(kind, [['alt', 'mine'], ...urls.map((u) => ['server', u])]);

/** Every relay holds the 10002; `lists` = what each own relay says about 10063 ('down' = no answer). */
const answers =
  (lists: (Event | null | 'down')[]): AskRelay =>
  async (url, filter) => {
    if (filter.kinds[0] === 10002) return { events: [relayList], answered: true, connected: true };
    const hit = lists[RELAYS.indexOf(url)] ?? null;
    if (hit === 'down') return { events: [], answered: false, connected: false };
    return { events: hit ? [hit] : [], answered: true, connected: true };
  };
const signedIn = () => {
  const ndk = new NDK({ signer: new NDKPrivateKeySigner(sk), explicitRelayUrls: [] });
  ndk.activeUser = ndk.getUser({ pubkey });
  return ndk;
};

test('the list counts as loaded only when the own relays answered', async () => {
  const saved = servers('https://a.example');
  const ndk = signedIn();
  const load = (lists: (Event | null | 'down')[]) =>
    loadOwnAddressable(ndk, pubkey, { kind, ask: answers(lists) });

  const ok = await load([saved, saved]);
  assert.deepEqual(ok.loaded, { id: saved.id, created_at: saved.created_at });
  assert.deepEqual(mediaServersOf(ok.event?.tags), ['https://a.example']);
  assert.equal((await load([null, null])).loaded, null); // really none

  // Every relay answered: nothing to warn about.
  assert.equal(ok.missed, undefined);

  for (const lists of [
    ['down', 'down'],
    [null, 'down'],
  ] as const) {
    const r = await load([...lists]);
    assert.equal(r.loaded, undefined); // Save stays off
    assert.match(r.refusal!.text, /media server list/);
  }
});

test('a list loaded while a relay was silent says it may be an older copy, and can still be saved', async () => {
  const saved = servers('https://a.example');
  const own = [...RELAYS, 'wss://three.example'];
  const list = sign(
    10002,
    own.map((r) => ['r', r])
  );
  const { loaded, missed, refusal } = await loadOwnAddressable(signedIn(), pubkey, {
    kind,
    ask: async (url, filter) =>
      url === own[2]
        ? { events: [], answered: false, connected: false }
        : {
            events: [filter.kinds[0] === 10002 ? list : saved],
            answered: true,
            connected: true,
          },
  });
  assert.equal(refusal, undefined);
  assert.equal(loaded?.id, saved.id);
  assert.match(missed!, /Only 2 of your 3 relays answered.*older copy of your media server list/);
});

test('a save on a list that never loaded, or was changed elsewhere, signs nothing', async () => {
  const saved = servers('https://a.example');
  const ndk = signedIn();
  let built = 0;
  const save = (loaded: Loaded | undefined, lists: (Event | null | 'down')[]) =>
    saveOwnAddressable(ndk, {
      kind,
      loaded,
      ask: answers(lists),
      build: () => (built++, { tags: [], content: '' }),
    });
  await assert.rejects(save(undefined, [saved, saved]), { code: 'notLoaded' });
  await assert.rejects(save(null, [saved, saved]), { code: 'notLoaded' });
  await assert.rejects(save({ id: 'f'.repeat(64), created_at: 1 }, [saved, saved]), {
    code: 'changed',
  });
  await assert.rejects(save(saved, ['down', 'down']), { code: 'noAnswer' });
  assert.equal(built, 0);
});

test('a save writes the chosen servers only, no defaults, and keeps the other tags', () => {
  const tags = mediaServerTags(servers('https://a.example', 'https://b.example'), [
    'https://b.example',
    'https://c.example',
    'https://c.example',
  ]);
  assert.deepEqual(tags, [
    ['alt', 'mine'],
    ['server', 'https://b.example'],
    ['server', 'https://c.example'],
  ]);
});

test("the user's own list comes back without the defaults", async () => {
  const relay = await fakeRelay([servers('https://a.example')]);
  const ndk = new NDK({ explicitRelayUrls: [relay.url] });
  await ndk.connect(2000);
  try {
    assert.deepEqual(await getUserServers(ndk, pubkey), ['https://a.example']);
  } finally {
    for (const r of ndk.pool.relays.values()) r.disconnect();
    await relay.close();
  }
});

test('Settings never fills or saves its list from the upload list (which adds the defaults)', () => {
  const page = readFileSync(
    join(import.meta.dirname, '../src/components/Settings/SettingsPage.tsx'),
    'utf8'
  );
  assert.ok(DEFAULT_BLOSSOM_SERVERS.length > 0);
  assert.doesNotMatch(page, /getBlossomServers|DEFAULT_BLOSSOM_SERVERS/);
  // Save, Add (button and box) and Remove are off until the list loaded, and while a save runs.
  assert.match(page, /serversLocked = loadedServers === undefined \|\| isSavingBlossom;/);
  assert.equal(page.match(/disabled=\{serversLocked\}/g)?.length, 4);
});
