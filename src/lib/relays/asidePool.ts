// Relays asked for one thing only: counts, search, and the addresses a link or an author's relay list names. They live
// in a pool of their own, never in `ndk.pool`: every feed read and every bare publish() goes to whatever relays are
// connected there, so one count used to turn relay.ditto.pub into a feed and publishing relay. A relay here is dropped
// ASIDE_MS after its last use.
import type NDK from '@nostr-dev-kit/ndk';
import { NDKPool, NDKRelaySet, normalizeRelayUrl, type NDKRelay } from '@nostr-dev-kit/ndk';
import { RELAY_CONFIG } from '../../utils/relay.ts';
import { StrangerQueue } from './strangerQueue.ts';

export const ASIDE_MS = 30_000;

const pools = new WeakMap<NDK, NDKPool>();
/** Per app: when each aside relay was last asked by something the reader opened (not by the queue). */
const asked = new WeakMap<NDK, Map<string, number>>();
const queues = new WeakMap<NDK, StrangerQueue>();

export function asidePool(ndk: NDK): NDKPool {
  let pool = pools.get(ndk);
  if (!pool) {
    pool = new NDKPool([], ndk, { name: 'aside' });
    pools.set(ndk, pool);
    void pool.connect(); // empty: it only marks the pool active, so relays added later connect
  }
  return pool;
}

/** Whether `url` is one of the app's own relays, asked through `ndk.pool`. */
export const isOwnRelay = (ndk: NDK, url: string) =>
  (ndk.explicitRelayUrls ?? []).some((u) => normalizeRelayUrl(u) === normalizeRelayUrl(url));

/** The app's one queue for lookups that must not crowd out the rest. A relay it opened is closed right after its last
 *  use, unless something the reader opened asked it too. */
export function strangerQueue(ndk: NDK): StrangerQueue {
  let queue = queues.get(ndk);
  if (!queue) {
    const pool = asidePool(ndk);
    queue = new StrangerQueue({
      open: () => pool.relays.size,
      isOpen: (url) => pool.relays.has(url),
      release: (url) => {
        if (Date.now() - (asked.get(ndk)?.get(url) ?? 0) >= ASIDE_MS) pool.removeRelay(url);
      },
    });
    queues.set(ndk, queue);
  }
  return queue;
}

/** Whether `url` may be asked aside: not a host with a request budget (damus), whose requests only `ndk.pool` counts. */
export const mayAskAside = (url: string) => !(new URL(url).hostname in RELAY_CONFIG.budgets);

/** `url` on the aside pool; null when it may not be asked there. */
function asideRelay(ndk: NDK, url: string, queued = false): NDKRelay | null {
  if (!mayAskAside(url)) return null;
  const pool = asidePool(ndk);
  const relay = pool.getRelay(url, true, true);
  pool.useTemporaryRelay(relay, ASIDE_MS); // in use again: its removal starts over
  if (!queued) {
    if (!asked.has(ndk)) asked.set(ndk, new Map());
    asked.get(ndk)!.set(relay.url, Date.now());
  }
  return relay;
}

/** `url` for one ask: the app's own connection when it is on the app's list, else one set aside; null = don't ask. */
export const relayForAsk = (ndk: NDK, url: string): NDKRelay | null =>
  isOwnRelay(ndk, url) ? ndk.pool.getRelay(url, true) : asideRelay(ndk, url);

/** Subscription options that ask `urls` on the aside pool; null when none of them may be asked there. `queued`: asked
 *  from inside `strangerQueue`. */
export function askAside(
  ndk: NDK,
  urls: string[],
  queued = false
): { relaySet: NDKRelaySet; pool: NDKPool } | null {
  const relays = urls.map((url) => asideRelay(ndk, url, queued)).filter((r) => r !== null);
  if (!relays.length) return null;
  const pool = asidePool(ndk);
  return { relaySet: new NDKRelaySet(new Set(relays), ndk, pool), pool };
}
