// Replaces NDK's OutboxTracker.trackUsers (NDK 2.18) with one that asks the outbox index relays for kind 10002 only
// (see outboxLookups.ts). Everything else NDK does with the result is kept: the same tracker entries, the same
// relayConnectionFilter pruning (Phase 1's gate), the same "user:relay-list-updated" event, so reads and writes
// still route by the authors' own relays, the logged-in user's included. A blocked host (relay.ditto.pub, ...) on someone
// else's list is left out: NDK opens every relay on these lists in `ndk.pool`, which each feed read and each publish
// then uses. The signed-in user's own list is used as they wrote it.
import type NDK from '@nostr-dev-kit/ndk';
import { NDKRelaySet, NDKSubscriptionCacheUsage, NDKUser } from '@nostr-dev-kit/ndk';
import { isBlockedRelay } from '../../utils/relay.ts';
import { newestRelayLists, OUTBOX_LOOKUP_KINDS, type RelayEventLike } from './outboxLookups.ts';

/** Authors per lookup REQ (NDK's own slice size). */
const SLICE = 400;
const LOOKUP_WAIT_MS = 4000;

interface OutboxItemLike {
  readRelays: Set<string>;
  writeRelays: Set<string>;
}
interface TrackerLike {
  data: {
    has(k: string): boolean;
    get(k: string): OutboxItemLike | undefined;
    set(k: string, v: OutboxItemLike): void;
  };
  track(item: string, type?: string): OutboxItemLike;
  trackUsers: (items: Array<NDKUser | string>, skipCache?: boolean) => Promise<unknown>;
  emit(event: string, ...args: unknown[]): boolean;
}

export function attachOutboxLite(ndk: NDK): boolean {
  const tracker = (ndk as unknown as { outboxTracker?: TrackerLike }).outboxTracker;
  const outboxPool = (ndk as unknown as { outboxPool?: NDK['pool'] }).outboxPool;
  if (!tracker || !outboxPool) return false;
  // NDK doesn't export OutboxItem; track() with a plain key builds one without looking anything up.
  const Item = tracker.track('__mynostrspace_probe__', 'user').constructor as new (
    type: string
  ) => OutboxItemLike;

  const isMe = (pk: string) => pk === ndk.activeUser?.pubkey;
  /** Lists a blocked host was left out of, whole: one of them may turn out to be the user's own. */
  const whole = new Map<string, OutboxItemLike>();
  ndk.on('activeUser:change', () => {
    const pk = ndk.activeUser?.pubkey;
    const mine = pk ? whole.get(pk) : undefined;
    if (!pk || !mine) return;
    whole.delete(pk);
    tracker.data.set(pk, mine);
    tracker.emit('user:relay-list-updated', pk, mine);
  });

  tracker.trackUsers = async (items) => {
    const pubkeys = [
      ...new Set(
        items
          .map((i) => (i instanceof NDKUser ? i.pubkey : i))
          .filter((pk) => !tracker.data.has(pk))
      ),
    ];
    if (!pubkeys.length) return [];
    for (const pk of pubkeys) tracker.data.set(pk, new Item('user'));
    const relaySet = new NDKRelaySet(new Set(outboxPool.relays.values()), ndk);
    const work: Promise<void>[] = [];
    for (let i = 0; i < pubkeys.length; i += SLICE) {
      const slice = pubkeys.slice(i, i + SLICE);
      work.push(
        new Promise<void>((resolve) => {
          const got: RelayEventLike[] = [];
          const sub = ndk.subscribe(
            { kinds: OUTBOX_LOOKUP_KINDS, authors: slice },
            {
              closeOnEose: true,
              pool: outboxPool,
              relaySet,
              groupable: true,
              subId: 'mns-relay-list-fetch',
              cacheUsage: NDKSubscriptionCacheUsage.CACHE_FIRST,
            },
            false
          );
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            sub.stop();
            for (const [pk, relays] of newestRelayLists(got)) {
              const allowed = (u: string) =>
                !ndk.relayConnectionFilter || ndk.relayConnectionFilter(u);
              const itemOf = (use: (u: string) => boolean) => {
                const item = new Item('user');
                item.readRelays = new Set(relays.read.filter(use));
                item.writeRelays = new Set(relays.write.filter(use));
                return item;
              };
              const others = (u: string) => allowed(u) && !isBlockedRelay(u);
              const blocked = [...relays.read, ...relays.write].some(isBlockedRelay);
              if (blocked && !isMe(pk)) whole.set(pk, itemOf(allowed));
              const item = itemOf(isMe(pk) ? allowed : others);
              tracker.data.set(pk, item);
              tracker.emit('user:relay-list-updated', pk, item);
            }
            resolve();
          };
          const timer = setTimeout(finish, LOOKUP_WAIT_MS);
          sub.on('event', (e) => got.push(e));
          sub.on('eose', finish);
          sub.start();
        })
      );
    }
    return Promise.all(work);
  };
  return true;
}
