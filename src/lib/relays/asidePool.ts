// Relays asked for one thing only: counts, search, and the addresses a link or an author's relay list names. They live
// in a pool of their own, never in `ndk.pool`: every feed read and every bare publish() goes to whatever relays are
// connected there, so one count used to turn relay.ditto.pub into a feed and publishing relay. A relay here is dropped
// ASIDE_MS after its last use.
import type NDK from '@nostr-dev-kit/ndk';
import { NDKPool, NDKRelaySet, normalizeRelayUrl, type NDKRelay } from '@nostr-dev-kit/ndk';
import { RELAY_CONFIG } from '../../utils/relay.ts';

export const ASIDE_MS = 30_000;

const pools = new WeakMap<NDK, NDKPool>();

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

/** `url` on the aside pool; null for a host with a request budget (damus), whose requests only `ndk.pool` counts. */
function asideRelay(ndk: NDK, url: string): NDKRelay | null {
  if (new URL(url).hostname in RELAY_CONFIG.budgets) return null;
  const pool = asidePool(ndk);
  const relay = pool.getRelay(url, true, true);
  pool.useTemporaryRelay(relay, ASIDE_MS); // in use again: its removal starts over
  return relay;
}

/** `url` for one ask: the app's own connection when it is on the app's list, else one set aside; null = don't ask. */
export const relayForAsk = (ndk: NDK, url: string): NDKRelay | null =>
  isOwnRelay(ndk, url) ? ndk.pool.getRelay(url, true) : asideRelay(ndk, url);

/** Subscription options that ask `urls` on the aside pool; null when none of them may be asked there. */
export function askAside(
  ndk: NDK,
  urls: string[]
): { relaySet: NDKRelaySet; pool: NDKPool } | null {
  const relays = urls.map((url) => asideRelay(ndk, url)).filter((r) => r !== null);
  if (!relays.length) return null;
  const pool = asidePool(ndk);
  return { relaySet: new NDKRelaySet(new Set(relays), ndk, pool), pool };
}
