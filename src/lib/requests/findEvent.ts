// Finding one event beyond the app's own relays: relay hints from the link, then the author's write relays (outbox).
import {
  getRelayListForUser,
  NDKRelaySet,
  NDKSubscriptionCacheUsage,
  type NDKEvent,
  type NDKFilter,
} from '@nostr-dev-kit/ndk';
import type NDK from '@nostr-dev-kit/ndk';
import type { Address } from '../content/addressLink';

export const relaySetFrom = (urls: string[], ndk: NDK): NDKRelaySet | null => {
  const valid = urls.filter((u) => /^wss?:\/\//.test(u));
  if (valid.length === 0) return null;
  try {
    return NDKRelaySet.fromRelayUrls(valid, ndk);
  } catch {
    return null;
  }
};

// The author's NIP-65 relay list (outbox model), bounded so a slow lookup
// never stalls the page.
export const relayListFor = async (ndk: NDK, pubkey: string) => {
  try {
    return await Promise.race([
      getRelayListForUser(pubkey, ndk),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
    ]);
  } catch {
    return null;
  }
};

// Resolves with the first non-null result, or null once every attempt missed.
export const firstFound = <T>(attempts: Promise<T | null>[]): Promise<T | null> =>
  new Promise((resolve) => {
    let pending = attempts.length;
    if (pending === 0) return resolve(null);
    for (const attempt of attempts) {
      attempt
        .then((value) => {
          if (value) resolve(value);
        })
        .catch(() => {})
        .finally(() => {
          if (--pending === 0) resolve(null);
        });
    }
  });

/**
 * The post at an address (an article, a listing, ...). The app's relays are asked first, as before; only when they
 * don't have it are up to three of the link's relay hints and the author's write relays asked too.
 */
export async function findAddress(ndk: NDK, a: Address): Promise<NDKEvent | null> {
  const filter = { kinds: [a.kind], authors: [a.pubkey], '#d': [a.identifier] } as NDKFilter;
  const own = await ndk.fetchEvent(filter).catch(() => null);
  if (own) return own;
  const on = (urls: string[]) => {
    const relaySet = relaySetFrom(urls, ndk);
    if (!relaySet) return Promise.resolve(null);
    return ndk
      .fetchEvent(filter, { cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY, relaySet })
      .catch(() => null);
  };
  return firstFound([
    on(a.relays.slice(0, 3)),
    relayListFor(ndk, a.pubkey).then((list) => on((list?.writeRelayUrls ?? []).slice(0, 4))),
  ]);
}
