import { useEffect, useMemo, useState } from 'react';
import { NDKEvent, NDKSubscriptionCacheUsage } from '@nostr-dev-kit/ndk';
import { useNostr } from '../context/NostrContext';
import { BLOCKED_PUBKEYS } from '../utils/blockedUsers';
import { editedTags, listEntries, ListNotSaved } from '../utils/listSafety';
import { writeSafeList } from '../utils/safeListWrite';

export const useBlockList = () => {
  const { ndk, user } = useNostr();
  const [blockedByNostr, setBlockedByNostr] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!ndk || !user?.pubkey) return;

    const fetchMuteList = async () => {
      setLoading(true);
      try {
        // Fetch Kind 10000 (Mute List)
        const muteListEvent = await ndk.fetchEvent(
          {
            kinds: [10000],
            authors: [user.pubkey],
          },
          { cacheUsage: NDKSubscriptionCacheUsage.CACHE_FIRST }
        );

        if (muteListEvent) {
          const pubkeys = new Set<string>();
          muteListEvent.tags.forEach((tag) => {
            if (tag[0] === 'p' && tag[1]) {
              pubkeys.add(tag[1]);
            }
          });
          setBlockedByNostr(pubkeys);
        }
      } catch (e) {
        console.error('Error fetching mute list:', e);
      } finally {
        setLoading(false);
      }
    };

    fetchMuteList();

    // Subscribe for live updates, close after initial sync
    const sub = ndk.subscribe(
      { kinds: [10000], authors: [user.pubkey] },
      { cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY, closeOnEose: true }
    );

    sub.on('event', (ev: NDKEvent) => {
      const pubkeys = new Set<string>();
      ev.tags.forEach((tag) => {
        if (tag[0] === 'p' && tag[1]) {
          pubkeys.add(tag[1]);
        }
      });
      setBlockedByNostr(pubkeys);
    });

    return () => sub.stop();
  }, [ndk, user?.pubkey]);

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
