import { useCallback, useEffect, useState } from 'react';
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, type NostrEvent } from '@nostr-dev-kit/ndk';
import {
  EXTENDED_D,
  EXTENDED_KIND,
  extendedContent,
  parseExtended,
  type Loaded,
} from '../utils/addressable';
import { saveOwnAddressable } from '../utils/addressableWrite';
import type { ListEvent } from '../utils/listSafety';
import { useNostr } from '../context/NostrContext';

export interface ExtendedProfileData {
  headline?: string;
  gender?: string;
  city?: string;
  region?: string; // State/Province
  country?: string;
  mainClient?: string;

  bitcoinerSince?: string;
  music?:
    | {
        title: string;
        url: string; // Wavlake or Blossom URL
        link?: string; // External link (e.g. Wavlake track page)
      }[]
    | { title: string; url: string; link?: string }; // Array for playlist, object for legacy/single
  interests?: {
    general?: string;
    music?: string;
    movies?: string;
    television?: string;
    books?: string;
    heroes?: string;
  };
  themeUrl?: string; // Blossom URL for CSS
  /** "Who I'd like to meet" on the profile. */
  meet?: string;
}

/**
 * loading: not answered yet. loaded: answered (`event` null = this account has none). error: the read failed.
 * Only `loaded` may feed a save (EditProfilePage); the save re-reads from the relays anyway (saveExtended).
 */
export type ExtendedStatus = 'loading' | 'loaded' | 'error';

export const useExtendedProfile = (pubkey?: string) => {
  const { ndk } = useNostr();
  const [data, setData] = useState<ExtendedProfileData | null>(null);
  const [status, setStatus] = useState<ExtendedStatus>('loading');
  const [event, setEvent] = useState<NDKEvent | null>(null);

  useEffect(() => {
    if (!pubkey || !ndk) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStatus('loading');

    const fetchExtendedProfile = async () => {
      try {
        let hexPubkey = pubkey;
        if (pubkey.startsWith('npub') || pubkey.startsWith('nprofile')) {
          const tempUser = ndk.getUser({
            [pubkey.startsWith('npub') ? 'npub' : 'nprofile']: pubkey,
          });
          hexPubkey = tempUser.pubkey;
        }

        // Fetch Parameterized Replaceable Event using Cache
        const e = await ndk.fetchEvent(
          {
            kinds: [EXTENDED_KIND as NDKKind],
            authors: [hexPubkey],
            '#d': [EXTENDED_D],
          },
          { cacheUsage: NDKSubscriptionCacheUsage.CACHE_FIRST }
        );
        if (cancelled) return;
        setEvent(e ?? null);
        setData(e ? (parseExtended(e.content) as ExtendedProfileData) : null);
        setStatus('loaded');
      } catch (e) {
        console.error('Error fetching extended profile', e);
        if (!cancelled) setStatus('error');
      }
    };

    fetchExtendedProfile();
    return () => {
      cancelled = true;
    };
  }, [ndk, pubkey]);

  /**
   * Saves the form as the signed-in user's extended details, built on `from` (the copy the form was filled from:
   * null = none, undefined = never loaded) and only when that is still the newest copy on the relays. Keys the form
   * doesn't know are kept. Throws ListNotSaved (refused; the hook then holds the relays' copy) or an Error.
   */
  const publish = useCallback(
    async (newData: ExtendedProfileData, from: Loaded | undefined) => {
      if (!ndk) throw new Error('Not logged in.');
      try {
        const e = await saveOwnAddressable(ndk, {
          kind: EXTENDED_KIND,
          d: EXTENDED_D,
          loaded: from,
          build: (base) => ({
            tags: [
              ['d', EXTENDED_D],
              ...(base?.tags ?? [])
                .filter((t) => t[0] !== 'd' && t[0] !== 'client')
                .map((t) => [...t]),
              ['client', 'MyNostrSpace'],
            ],
            content: extendedContent(base?.content, newData as Record<string, unknown>),
          }),
        });
        setData(parseExtended(e.content) as ExtendedProfileData);
        setEvent(e);
        setStatus('loaded');
      } catch (err) {
        const latest = (err as { latest?: ListEvent }).latest;
        if (latest) {
          setData(parseExtended(latest.content) as ExtendedProfileData);
          setEvent(new NDKEvent(ndk, latest as NostrEvent));
          setStatus('loaded');
        }
        throw err;
      }
    },
    [ndk]
  );

  return { data, loading: status === 'loading', status, publish, event };
};
