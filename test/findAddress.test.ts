// "Article Not Found" on a direct link (src/lib/requests/findEvent.ts): null only once every relay answered or failed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import NDK, { NDKRelaySet } from '@nostr-dev-kit/ndk';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import {
  findAddress,
  findByPerson,
  newestFrom,
  strangerRelays,
} from '../src/lib/requests/findEvent.ts';
import { findNote } from '../src/lib/requests/findNote.ts';
import { fakeRelay, type FakeRelay } from './support/fakeRelay.ts';

const sk = generateSecretKey();
const pubkey = getPublicKey(sk);
const article = (content: string, created_at = 1700000000) =>
  finalizeEvent({ kind: 30023, created_at, tags: [['d', 'post']], content }, sk);
const ADDRESS = { kind: 30023, pubkey, identifier: 'post', relays: [] as string[] };
/** The test relays are on 127.0.0.1, which the real rule refuses. */
const local = (urls: string[]) => urls;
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
    assert.equal((await findAddress(ndk, ADDRESS, local))?.content, 'here');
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
    assert.equal((await findAddress(ndk, ADDRESS, local))?.content, 'away');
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
      assert.equal(await findAddress(ndk, ADDRESS, local), null);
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
    assert.equal((await findAddress(ndk, ADDRESS, local))?.content, 'new');
  });
});

test('relays strangers name: blocked, dead, private and loopback addresses are never dialled', async () => {
  for (const bad of [
    'wss://relay.ditto.pub',
    'wss://nos.lol',
    'wss://antiprimal.net',
    'wss://abc.onion',
    'ws://localhost:80',
    'ws://localhost.:80',
    'ws://127.0.0.1:80',
    'ws://127.1',
    'ws://2130706433',
    'ws://[::1]:80',
    'ws://[fd00::1]',
    'ws://192.168.1.4',
    'ws://10.0.0.1',
    'ws://172.16.0.1',
    'ws://100.64.0.1',
    'ws://169.254.169.254',
    'wss://printer.local',
    'https://relay.primal.net',
    'garbage',
  ])
    assert.deepEqual(strangerRelays([bad]), [], bad);
  assert.deepEqual(strangerRelays(['wss://relay.primal.net/']), ['wss://relay.primal.net/']);

  const hint = await fakeRelay([article('private')]);
  const relays = [await fakeRelay()];
  await fresh(relays, await fakeRelay(), async (ndk) => {
    assert.equal(await findAddress(ndk, { ...ADDRESS, relays: [hint.url] }), null);
    assert.equal(hint.received.length, 0);
  });
  await hint.close();
});

test('the blog page shows the article before the author profile lands, and drops a stale answer', () => {
  const page = readFileSync(
    join(import.meta.dirname, '../src/components/Blog/BlogPage.tsx'),
    'utf8'
  );
  assert.ok(page.indexOf('setLoading(false)') < page.indexOf('fetchProfile()'));
  // Leaving the page (or opening another article) ends the lookup; findAddress hands nothing over after that.
  assert.match(page, /return \(\) => page\.abort\(\);/);
  assert.match(page, /signal: page\.signal/);
});

const follows = (n: number, created_at = 1700000000) =>
  finalizeEvent(
    {
      kind: 3,
      created_at,
      tags: Array.from({ length: n }, (_, i) => ['p', String(i).padStart(64, '0')]),
      content: '',
    },
    sk
  );
const CONTACTS = { kinds: [3], authors: [pubkey] };

test('a contact list on the slowest relay is found, not read as "no friends"', async () => {
  const relays = [
    await fakeRelay(),
    await fakeRelay(),
    await fakeRelay(),
    await fakeRelay([follows(7)], 'normal', 900),
  ];
  await fresh(relays, await fakeRelay(), async (ndk) => {
    const seen: number[] = [];
    const page = new AbortController();
    const found = await findByPerson(ndk, CONTACTS, pubkey, {
      allowed: local,
      signal: page.signal,
      onEvent: (e) => seen.push(e.tags.length),
    });
    page.abort();
    assert.equal(found?.tags.length, 7);
    assert.deepEqual(seen, [7]);
  });
});

test('nothing found keeps listening for a late answer until the page is left', async () => {
  const relay = await fakeRelay([], 'silent');
  await fresh([relay], await fakeRelay(), async (ndk) => {
    const set = NDKRelaySet.fromRelayUrls([relay.url], ndk);
    const seen: number[] = [];
    const page = new AbortController();
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const found = await newestFrom(ndk, CONTACTS, set, {
      maxWait: 1200,
      signal: page.signal,
      onEvent: (e) => seen.push(e.tags.length),
    });
    assert.equal(found, null);
    const req = relay.received.find((m) => m[0] === 'REQ')!;
    relay.push(['EVENT', req[1], follows(3)]);
    await wait(150);
    assert.deepEqual(seen, [3]);
    page.abort();
    relay.push(['EVENT', req[1], follows(4, 1700000001)]);
    await wait(150);
    assert.deepEqual(seen, [3]);
  });
});

test('a followed event (a live stream) still changes after the first copy was found', async () => {
  const quick = [await fakeRelay([follows(1)]), await fakeRelay([follows(1)])];
  const slow = await fakeRelay([follows(2, 1700000001)], 'normal', 700);
  await fresh([...quick, slow], await fakeRelay(), async (ndk) => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    for (const follow of [false, true]) {
      const seen: number[] = [];
      const page = new AbortController();
      const urls = [...quick, slow].map((r) => r.url);
      await newestFrom(ndk, CONTACTS, NDKRelaySet.fromRelayUrls(urls, ndk), {
        signal: page.signal,
        follow,
        onEvent: (e) => seen.push(e.tags.length),
      });
      if (!follow) assert.deepEqual(seen, [1]); // the slow relay is still connecting
      await wait(1000);
      assert.equal(seen.at(-1), follow ? 2 : 1);
      page.abort();
    }
  });
});

test("the mention box and the Follow button don't fetch a contact list with the page", () => {
  const src = (p: string) =>
    readFileSync(join(import.meta.dirname, '../src/components', p), 'utf8');
  assert.match(src('Shared/MentionInput.tsx'), /useFriends\(used \? user\?\.pubkey : undefined\)/);
  assert.match(src('Profile/ContactBox.tsx'), /useFriends\(\)/);
});

const quoted = finalizeEvent({ kind: 1, created_at: 1700000000, tags: [], content: 'quoted' }, sk);

test("a quoted note only on the link's relay, or only on its author's, is found", async () => {
  const away = await fakeRelay([quoted]);
  const list = finalizeEvent(
    { kind: 10002, created_at: 1700000000, tags: [['r', away.url]], content: '' },
    sk
  );
  await fresh([await fakeRelay(), await fakeRelay()], await fakeRelay([list]), async (ndk) => {
    const hinted = await findNote(ndk, quoted.id, undefined, { hints: [away.url], allowed: local });
    assert.equal(hinted?.content, 'quoted');
    assert.equal((await findNote(ndk, quoted.id, pubkey, { allowed: local }))?.content, 'quoted');
    // Nothing to go on: not found, not a hang. A hint on a private address is never asked.
    const asked = () => away.received.filter((m) => m[0] === 'REQ').length;
    const before = asked();
    assert.equal(await findNote(ndk, 'f'.repeat(64)), null);
    assert.equal(await findNote(ndk, 'f'.repeat(64), undefined, { hints: [away.url] }), null);
    assert.equal(asked(), before);
  });
  await away.close();
});

test('an article edited since: the newer copy still arrives from a slow relay or only the author’s own', async () => {
  for (const where of ['slow', 'own'] as const) {
    const old = article('old');
    const edited = article('edited', 1700000500);
    const away = await fakeRelay(where === 'own' ? [edited] : []);
    const list = finalizeEvent(
      { kind: 10002, created_at: 1700000000, tags: [['r', away.url]], content: '' },
      sk
    );
    const relays = [
      await fakeRelay([old]),
      await fakeRelay([old]),
      await fakeRelay([old]),
      await fakeRelay(where === 'slow' ? [edited] : [old], 'normal', where === 'slow' ? 2500 : 0),
    ];
    await fresh(relays, await fakeRelay([list]), async (ndk) => {
      const page = new AbortController();
      const seen: string[] = [];
      const first = await findAddress(ndk, ADDRESS, local, {
        onEvent: (e) => seen.push(e.content),
        signal: page.signal,
        follow: true,
        everywhere: true,
      });
      assert.equal(first?.content, 'old'); // shown at once, not after the slowest relay
      for (let i = 0; i < 80 && !seen.includes('edited'); i++)
        await new Promise((r) => setTimeout(r, 50));
      assert.ok(seen.includes('edited'), where);
      page.abort();
    });
    await away.close();
  }
});
