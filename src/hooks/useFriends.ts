import { useEffect, useState, useCallback, useMemo } from 'react';
import { NDKUser } from '@nostr-dev-kit/ndk';
import { editedTags, listEntries, ListNotSaved } from '../utils/listSafety';
import { writeSafeList } from '../utils/safeListWrite';
import { findByPerson } from '../lib/requests/findEvent';
import { useNostr } from '../context/NostrContext';
import { useBlockList } from './useBlockList';
import { userWithProfile, wantProfiles } from './profileCache';

export const useFriends = (pubkey?: string) => {
  const { ndk } = useNostr();
  const { allBlockedPubkeys } = useBlockList();
  const [friends, setFriends] = useState<string[]>([]); // Now returns pubkeys
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!pubkey || !ndk) return;

    const page = new AbortController();
    const fetchFriends = async () => {
      setLoading(true);
      setFriends([]);
      try {
        let hexPubkey = pubkey;
        if (pubkey.startsWith('npub') || pubkey.startsWith('nprofile')) {
          const tempUser = ndk.getUser({
            [pubkey.startsWith('npub') ? 'npub' : 'nprofile']: pubkey,
          });
          hexPubkey = tempUser.pubkey;
        }

        // The contact list (kind 3). NDK's user.follows() asks once and can end before the relay that has the list
        // answers; this waits for every relay before it is "none", and shows a list that comes even later.
        let shown = -1;
        await findByPerson(ndk, { kinds: [3], authors: [hexPubkey] }, hexPubkey, {
          signal: page.signal,
          onEvent: (event) => {
            if ((event.created_at ?? 0) <= shown) return;
            shown = event.created_at ?? 0;
            setFriends(listEntries(3, event.tags));
            setLoading(false);
          },
        });
      } catch (e) {
        console.error('Error fetching friends', e);
      } finally {
        if (!page.signal.aborted) setLoading(false);
      }
    };

    fetchFriends();
    return () => page.abort();
  }, [ndk, pubkey]);

  const fetchProfiles = useCallback(
    async (pubkeys: string[]): Promise<NDKUser[]> => {
      if (!ndk || pubkeys.length === 0) return [];
      try {
        // One batched kind 0 lookup for all of them (profileCache), not one per user.
        await wantProfiles(ndk, pubkeys);
        // The profiles live in profileCache, not on NDKUser (ndk.getUser makes a new object every call).
        return pubkeys.map((pk) => userWithProfile(ndk, pk));
      } catch (e) {
        console.error('Error fetching profiles', e);
        return [];
      }
    },
    [ndk]
  );

  const followUser = async (targetPubkey: string) => {
    if (!ndk || !ndk.activeUser) {
      alert('Please login to follow users!');
      return;
    }

    try {
      const user = ndk.activeUser;

      // The follow list is re-read from the user's own relays right before signing and only written by the
      // safe-list rule (utils/listSafety.ts): most own relays must answer, the edit is built on the newest copy
      // (relay hints in content and petname tags kept), and a write that is empty or drops most follows is refused.
      const result = await writeSafeList(ndk, {
        kind: 3,
        appCount: pubkey === user.pubkey ? friends.length : 0,
        edit: (base) =>
          base?.tags.some((t) => t[0] === 'p' && t[1] === targetPubkey)
            ? null
            : { tags: editedTags(base, 'p', targetPubkey, true), content: base?.content ?? '' },
      });
      if (result.status === 'unchanged') {
        alert('You are already following this user!');
        return;
      }

      alert('Followed successfully!');
      // The hook fetches based on `pubkey` prop. If that's us, reflect the new list.
      if (pubkey === user.pubkey) {
        setFriends(listEntries(3, result.event.tags));
      }
    } catch (e) {
      console.error('Failed to follow:', e);
      alert(e instanceof ListNotSaved ? e.message : 'Failed to follow user.');
    }
  };

  const filteredFriends = useMemo(() => {
    return friends.filter((pk) => !allBlockedPubkeys.has(pk));
  }, [friends, allBlockedPubkeys]);

  return { friends: filteredFriends, loading, followUser, fetchProfiles };
};
