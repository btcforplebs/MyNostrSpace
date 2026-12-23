// Outbox lookups ask for kind 10002 only (src/lib/requests/outboxLookups.ts + outboxLite.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import NDK, { calculateRelaySetFromEvent, NDKEvent, type NDKFilter } from '@nostr-dev-kit/ndk';
import {
  newestRelayLists,
  relaysOf,
  OUTBOX_LOOKUP_KINDS,
} from '../src/lib/requests/outboxLookups.ts';
import { isBlockedRelay } from '../src/utils/relay.ts';
import { attachOutboxLite } from '../src/lib/requests/outboxLite.ts';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

test('NIP-65 markers: none = both, read / write = that one', () => {
  assert.deepEqual(
    relaysOf({
      pubkey: A,
      kind: 10002,
      tags: [
        ['r', 'wss://both/'],
        ['r', 'wss://r', 'read'],
        ['r', 'wss://w', 'write'],
        ['p', 'x'],
      ],
    }),
    { read: ['wss://both', 'wss://r'], write: ['wss://both', 'wss://w'] }
  );
});

test('newest 10002 per author wins; a kind 3 is never used', () => {
  const m = newestRelayLists([
    { pubkey: A, kind: 10002, created_at: 1, tags: [['r', 'wss://old']] },
    { pubkey: A, kind: 10002, created_at: 2, tags: [['r', 'wss://new']] },
    {
      pubkey: B,
      kind: 3,
      created_at: 9,
      tags: [],
      content: '{"wss://k3":{"read":true,"write":true}}',
    } as never,
  ]);
  assert.deepEqual(m.get(A), { read: ['wss://new'], write: ['wss://new'] });
  assert.equal(m.has(B), false);
  assert.deepEqual(OUTBOX_LOOKUP_KINDS, [10002]);
});

test("NDK's tracker asks for 10002 only and still routes an author's events to their write relays", async () => {
  const ndk = new NDK({
    explicitRelayUrls: ['wss://explicit.example'],
    outboxRelayUrls: ['wss://index.example'],
  });
  const asked: NDKFilter[] = [];
  const handlers: Record<string, (e?: unknown) => void> = {};
  // A fake subscription answering from a fake index relay; nothing connects.
  (ndk as unknown as { subscribe: unknown }).subscribe = (filter: NDKFilter) => {
    asked.push(filter);
    return {
      on: (ev: string, f: (e?: unknown) => void) => void (handlers[ev] = f),
      start: () => {
        handlers.event?.({
          pubkey: A,
          kind: 10002,
          created_at: 5,
          tags: [
            ['r', 'wss://a-write.example', 'write'],
            ['r', 'wss://a-read.example', 'read'],
          ],
        });
        handlers.eose?.();
      },
      stop: () => {},
    };
  };
  assert.equal(attachOutboxLite(ndk), true);
  const tracker = (
    ndk as unknown as {
      outboxTracker: {
        trackUsers: (x: string[]) => Promise<unknown>;
        data: { get: (k: string) => { writeRelays: Set<string>; readRelays: Set<string> } };
      };
    }
  ).outboxTracker;
  await tracker.trackUsers([A, A]);
  assert.deepEqual(
    asked.map((f) => f.kinds),
    [[10002]]
  );
  assert.deepEqual(asked[0].authors, [A]);
  assert.deepEqual([...tracker.data.get(A).writeRelays], ['wss://a-write.example']);
  assert.deepEqual([...tracker.data.get(A).readRelays], ['wss://a-read.example']);
  await tracker.trackUsers([A]); // known: no second lookup
  assert.equal(asked.length, 1);
  const set = await calculateRelaySetFromEvent(
    ndk,
    new NDKEvent(ndk, { kind: 1, pubkey: A, content: '', tags: [], created_at: 1 } as never)
  );
  assert.ok([...set.relays].some((r) => r.url === 'wss://a-write.example/'));
});

test("a blocked host on someone else's relay list is left out; the user's own list is kept as it is", async () => {
  const ndk = new NDK({ explicitRelayUrls: [], outboxRelayUrls: ['wss://index.example'] });
  const DITTO = 'wss://relay.ditto.pub';
  (ndk as unknown as { subscribe: unknown }).subscribe = (filter: NDKFilter) => {
    const handlers: Record<string, (e?: unknown) => void> = {};
    return {
      on: (ev: string, f: (e?: unknown) => void) => void (handlers[ev] = f),
      start: () => {
        for (const pubkey of filter.authors!)
          handlers.event({
            pubkey,
            kind: 10002,
            created_at: 5,
            tags: [
              ['r', DITTO],
              ['r', 'wss://ok.example'],
            ],
          });
        handlers.eose();
      },
      stop: () => {},
    };
  };
  attachOutboxLite(ndk);
  const { trackUsers, data } = ndk.outboxTracker as unknown as {
    trackUsers: (x: string[]) => Promise<unknown>;
    data: Map<string, { writeRelays: Set<string>; readRelays: Set<string> }>;
  };
  const lists = (pk: string) => [[...data.get(pk)!.writeRelays], [...data.get(pk)!.readRelays]];
  const without = [['wss://ok.example'], ['wss://ok.example']];
  const whole = [
    [DITTO, 'wss://ok.example'],
    [DITTO, 'wss://ok.example'],
  ];
  await trackUsers([A, B]);
  assert.deepEqual(lists(A), without);
  // Looked up before the account was known (a returning visitor): whole again once it is.
  ndk.activeUser = ndk.getUser({ pubkey: A });
  assert.deepEqual(lists(A), whole);
  assert.deepEqual(lists(B), without);
  // Known already when it is looked up.
  data.delete(A);
  await trackUsers([A]);
  assert.deepEqual(lists(A), whole);
});

test('a blocked host is known by any spelling that opens the same relay', () => {
  for (const url of [
    'wss://relay.ditto.pub',
    'wss://relay.ditto\u3002pub',
    'wss://RELAY.DITTO.PUB/x',
    'wss://relay.%64itto.pub',
    'ws://127.1',
    'wss://\uff52elay.ditto.pub',
  ])
    assert.equal(isBlockedRelay(url), true, url);
  for (const url of ['wss://relay.example', 'wss://ditto.example', 'not a url'])
    assert.equal(isBlockedRelay(url), false, url);
});
