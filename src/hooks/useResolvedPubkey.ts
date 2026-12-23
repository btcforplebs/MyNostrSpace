import { useEffect, useState } from 'react';
import { useNostr } from '../context/NostrContext';
import { fetchEventsSettled } from '../lib/relays/fetchSettled';
import { askAside } from '../lib/relays/asidePool';
import { personNamed } from '../lib/profile/nameLookup';
import { APP_RELAYS } from '../utils/relay';
import type { NDKEvent } from '@nostr-dev-kit/ndk';
import { nip19 } from 'nostr-tools';

function decodeNow(identifier?: string): string | null {
  if (!identifier) return null;
  if (/^[0-9a-fA-F]{64}$/.test(identifier)) return identifier.toLowerCase();
  try {
    const d = nip19.decode(identifier);
    if (d.type === 'npub') return d.data;
    if (d.type === 'nprofile') return d.data.pubkey;
  } catch {
    /* not bech32: resolved by the effect */
  }
  return null;
}

export const useResolvedPubkey = (identifier?: string) => {
  const { ndk } = useNostr();
  // npub / nprofile / hex need no relay: known on the first render, so the profile screen paints without a frame of
  // "resolving" (and its feed can repaint from the snapshot at once).
  const [hexPubkey, setHexPubkey] = useState<string | null>(() => decodeNow(identifier));
  const [loading, setLoading] = useState(() => decodeNow(identifier) === null);

  useEffect(() => {
    if (!identifier || !ndk) {
      setLoading(false);
      return;
    }

    const known = decodeNow(identifier);
    if (known) {
      setHexPubkey(known);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const resolve = async () => {
      setLoading(true);
      setHexPubkey(null); // another name's person
      try {
        if (identifier.includes('@')) {
          // NIP-05: must use the async resolver. ndk.getUser({ nip05 }) does not
          // set a pubkey (and the getter throws), so it can never resolve.
          const resolvedUser = await ndk.getUserFromNip05(identifier);
          if (!cancelled && resolvedUser?.pubkey) setHexPubkey(resolvedUser.pubkey);
        } else if (identifier.startsWith('npub') || identifier.startsWith('nprofile')) {
          const user = ndk.getUser({
            [identifier.startsWith('npub') ? 'npub' : 'nprofile']: identifier,
          });
          if (!cancelled) setHexPubkey(user.pubkey);
        } else if (/^[0-9a-fA-F]{64}$/.test(identifier)) {
          // It's a hex pubkey
          if (!cancelled) setHexPubkey(identifier);
        } else {
          // A name (/p/Tom): the search relays are asked, and only that exact name opens. The feed relays ignore
          // the search and send anyone.
          const ask = askAside(ndk, APP_RELAYS.SEARCH);
          const found: NDKEvent[] = [];
          const show = () => {
            const pubkey = personNamed(found, identifier);
            if (pubkey && !cancelled) setHexPubkey((held) => held ?? pubkey);
          };
          if (ask) {
            const events = await fetchEventsSettled(
              ndk,
              { kinds: [0], search: identifier, limit: 50 },
              {
                ...ask,
                onLate: (e) => {
                  found.push(e);
                  show();
                },
              }
            );
            found.push(...events);
            show();
          }
        }
      } catch (e) {
        console.error('Failed to resolve pubkey', e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    resolve();
    return () => {
      cancelled = true;
    };
  }, [ndk, identifier]);

  return { hexPubkey, loading };
};
