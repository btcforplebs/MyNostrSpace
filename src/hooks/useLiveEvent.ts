import { useEffect, useState } from 'react';
import type { NDKEvent, NDKFilter } from '@nostr-dev-kit/ndk';
import { useNostr } from '../context/NostrContext';
import { betterCopy } from '../lib/content/streams';
import { findByPerson } from '../lib/requests/findEvent';

/**
 * The stream or room (kinds 30311, 30312) a /live or /room link names. The link's key is its signer or its host (a
 * `p` tag). Asked at once, without waiting for every relay to connect; the first copy shows and a newer one replaces
 * it. `missing` once every relay answered without it, and a late answer still shows. `attempt`: change it to ask again.
 */
export function useLiveEvent(
  kinds: readonly number[],
  pubkey: string | undefined,
  identifier: string | undefined,
  attempt = 0
): { event: NDKEvent | null; missing: boolean } {
  const { ndk } = useNostr();
  const [event, setEvent] = useState<NDKEvent | null>(null);
  const [missing, setMissing] = useState(false);
  const wanted = kinds.join();

  useEffect(() => {
    setEvent(null);
    setMissing(false);
    if (!ndk || !pubkey || !identifier) return;
    const person = pubkey.toLowerCase();
    const of = { kinds: wanted.split(',').map(Number), '#d': [identifier] };
    const page = new AbortController();
    findByPerson(
      ndk,
      [
        { ...of, authors: [person] },
        { ...of, '#p': [person] },
      ] as NDKFilter[],
      person,
      {
        signal: page.signal,
        follow: true,
        onEvent: (e) => setEvent((held) => betterCopy(held, e, person)),
      }
    )
      .catch((e) => {
        console.error('Failed to look up the stream', e);
        return null;
      })
      .then((found) => {
        if (!found && !page.signal.aborted) setMissing(true);
      });
    return () => page.abort();
  }, [ndk, wanted, pubkey, identifier, attempt]);

  return { event, missing };
}
