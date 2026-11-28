import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { NDKEvent, NDKSubscriptionCacheUsage } from '@nostr-dev-kit/ndk';
import type NDK from '@nostr-dev-kit/ndk';
import { muteStore, type MuteStore } from '../lib/requests/muteStore';
import { useNostr } from '../context/NostrContext';
import { BLOCKED_PUBKEYS } from '../utils/blockedUsers';
import { editedTags, listEntries, ListNotSaved } from '../utils/listSafety';
import { writeSafeList } from '../utils/safeListWrite';

// One mute-list read per account, shared by every useBlockList call (lib/requests/muteStore.ts): the home page alone
// used to fetch and subscribe three times.
const stores = new WeakMap<NDK, MuteStore>();
const pTags = (ev: NDKEvent) =>
  new Set(ev.tags.filter((t) => t[0] === 'p' && t[1]).map((t) => t[1]));
function storeFor(ndk: NDK): MuteStore {
  let store = stores.get(ndk);
  if (!store) {
    store = muteStore({
      start(pubkey, onList) {
        let stopped = false;
        // Fetch Kind 10000 (Mute List)
        ndk
          .fetchEvent(
            { kinds: [10000], authors: [pubkey] },
            { cacheUsage: NDKSubscriptionCacheUsage.CACHE_FIRST }
          )
          .then((ev) => {
            if (ev && !stopped) onList(pTags(ev), ev.created_at ?? 0);
          })
          .catch((e) => console.error('Error fetching mute list:', e));
        // Subscribe for live updates, close after initial sync
        const sub = ndk.subscribe(
          { kinds: [10000], authors: [pubkey] },
          { cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY, closeOnEose: true }
        );
        sub.on('event', (ev: NDKEvent) => onList(pTags(ev), ev.created_at ?? 0));
        return () => {
          stopped = true;
          sub.stop();
        };
      },
    });
    stores.set(ndk, store);
  }
  return store;
}

const NONE: Set<string> = new Set();

export const useBlockList = () => {
  const { ndk, user } = useNostr();
  const pubkey = user?.pubkey;
  const store = ndk ? storeFor(ndk) : null;
  const subscribe = useCallback(
    (listener: () => void) => (store && pubkey ? store.subscribe(pubkey, listener) : () => {}),
    [store, pubkey]
  );
  const blockedByNostr = useSyncExternalStore(subscribe, () =>
    store && pubkey ? store.get(pubkey) : NONE
  );
  const loading = false;
  const setBlockedByNostr = (next: Set<string> | ((prev: Set<string>) => Set<string>)) => {
    if (!store || !pubkey) return;
    const list = typeof next === 'function' ? next(store.get(pubkey)) : next;
    store.set(pubkey, list, Math.floor(Date.now() / 1000));
  };

  const blockUser = async (pubkeyToBlock: string) => {
    if (!ndk || !user?.pubkey) return;
    try {
      // Re-read the mute list from the user's own relays right before signing, by the safe-list rule
      // (utils/listSafety.ts). The edit keeps every tag and the content verbatim (NIP-51 private/encrypted mutes,
      // word/tag mutes from other clients); it is refused when the relays don't answer, or it would be empty or
      // drop most mutes.
      const result = await writeSafeList(ndk, {
        kind: 10000,
        appCount: blockedByNostr.size,
        edit: (base) =>
          base?.tags.some((t) => t[0] === 'p' && t[1] === pubkeyToBlock)
            ? null
            : { tags: editedTags(base, 'p', pubkeyToBlock, true), content: base?.content ?? '' },
      });

      if (result.status === 'unchanged') {
        // Already muted — reflect locally, nothing to publish.
        setBlockedByNostr((prev) => new Set(prev).add(pubkeyToBlock));
        return;
      }

      setBlockedByNostr(new Set(listEntries(10000, result.event.tags)));
      alert('User blocked successfully!');
    } catch (e) {
      console.error('Error blocking user:', e);
      alert(e instanceof ListNotSaved ? e.message : 'Failed to block user.');
    }
  };

  const isBlocked = (pubkey: string): boolean => {
    return BLOCKED_PUBKEYS.has(pubkey) || blockedByNostr.has(pubkey);
  };

  // Memoized so its identity is stable across renders — an unstable Set here
  // restarts every downstream subscription/effect that depends on it.
  const allBlockedPubkeys = useMemo(
    () => new Set([...BLOCKED_PUBKEYS, ...blockedByNostr]),
    [blockedByNostr]
  );

  return { isBlocked, allBlockedPubkeys, blockUser, loading };
};
