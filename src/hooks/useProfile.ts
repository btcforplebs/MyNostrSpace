import { useEffect, useState, useCallback } from 'react';
import { NDKEvent, NDKRelaySet, profileFromEvent, type NostrEvent } from '@nostr-dev-kit/ndk';
import { INDEX_RELAY, nextCreatedAt, readRefusal } from '../utils/listSafety';
import { readOwnList } from '../utils/listRead';
import { changedFields, serializeProfile } from '../utils/profileContent';
import { useNostr } from '../context/NostrContext';
import {
  subscribeToProfile,
  updateCachedProfile,
  getProfile,
  type ExtendedProfile,
} from './profileCache';

// Re-export for backward compatibility
export type { ExtendedProfile } from './profileCache';

/**
 * The kind 0 the form was loaded from, as readRefusal's `previous`: its id from NDK's `profileEvent`. undefined
 * (not tracked) when the loaded profile doesn't say which event it came from.
 */
function loadedEventRef(loaded: ExtendedProfile): { id: string } | undefined {
  try {
    const id = JSON.parse(String(loaded.profileEvent ?? ''))?.id;
    return typeof id === 'string' ? { id } : undefined;
  } catch {
    return undefined;
  }
}

export const useProfile = (pubkey?: string) => {
  const { ndk } = useNostr();
  const [profile, setProfile] = useState<ExtendedProfile | null>(() => {
    // Initialize from cache if available
    if (pubkey && ndk) {
      return getProfile(pubkey);
    }
    return null;
  });
  const [loading, setLoading] = useState(() => !!(pubkey && ndk));
  const [prevPubkey, setPrevPubkey] = useState(pubkey);

  // Reset state during render if pubkey changes (React recommended pattern)
  if (pubkey !== prevPubkey) {
    setPrevPubkey(pubkey);
    setLoading(!!(pubkey && ndk));
    if (pubkey && ndk) {
      setProfile(getProfile(pubkey));
    } else {
      setProfile(null);
    }
  }

  useEffect(() => {
    if (!pubkey || !ndk) {
      return;
    }

    // Subscribe to profile updates from the shared cache
    const unsubscribe = subscribeToProfile(pubkey, ndk, (updatedProfile) => {
      setProfile(updatedProfile);
      setLoading(false);
    });

    // Set a timeout to stop loading even if no profile found
    const timeout = setTimeout(() => {
      setLoading(false);
    }, 5500);

    return () => {
      unsubscribe();
      clearTimeout(timeout);
    };
  }, [ndk, pubkey]);

  /**
   * Save the profile form as a spec kind 0. `loaded` is the profile the form was filled from (null: none loaded).
   * Right before signing, the newest kind 0 is read again from the account's own relays (listSafety rule); the save
   * is refused when they don't answer, when a newer copy turned up (another app saved), or when the form was never
   * loaded but a profile exists. Only the fields the form changed are applied, onto the raw copy, so unknown fields
   * stay. -> true when saved or nothing changed, false when refused or failed (the user was told why).
   */
  const publishProfile = useCallback(
    async (form: ExtendedProfile, loaded: ExtendedProfile | null): Promise<boolean> => {
      if (!ndk || !pubkey) return false;

      try {
        const { read, writeRelays } = await readOwnList(pubkey, 0, {
          lookup: [...ndk.explicitRelayUrls],
        });
        const refusal =
          readRefusal(0, read, loaded ? loadedEventRef(loaded) : undefined) ??
          (!loaded && read.base
            ? {
                code: 'notLoaded' as const,
                text: 'Your profile had not loaded when you saved, so saving would have replaced it. Nothing was changed. Reload the page and try again.',
              }
            : null);
        if (refusal) {
          if (read.base) {
            const fresh = profileFromEvent(
              new NDKEvent(ndk, read.base as NostrEvent)
            ) as ExtendedProfile;
            setProfile(fresh);
            updateCachedProfile(pubkey, fresh);
          }
          alert(refusal.text);
          return false;
        }

        const changes = changedFields(loaded, form);
        if (!Object.keys(changes).length) return true;

        const event = new NDKEvent(ndk);
        event.kind = 0;
        event.content = serializeProfile(read.base?.content, changes);
        event.tags = [
          ...(read.base?.tags ?? []).filter((t) => t[0] !== 'client').map((t) => [...t]),
          ['client', 'MyNostrSpace'],
        ];
        event.created_at = nextCreatedAt(read.base);
        await event.sign();
        if (event.pubkey !== pubkey) throw new Error('Signer used a different key');
        const urls = [...new Set([...writeRelays, INDEX_RELAY])];
        const published = await event.publish(NDKRelaySet.fromRelayUrls(urls, ndk));
        if (!published.size) throw new Error('No relay took it');

        const saved = profileFromEvent(event) as ExtendedProfile;
        setProfile(saved);
        updateCachedProfile(pubkey, saved);
        return true;
      } catch (error) {
        console.error('Error publishing profile:', error);
        alert('Failed to update profile metadata.');
        return false;
      }
    },
    [ndk, pubkey]
  );

  return { profile, loading, publishProfile };
};
