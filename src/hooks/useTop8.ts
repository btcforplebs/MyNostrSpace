import { useEffect, useState, useCallback, useRef } from 'react';
import { NDKUser, NDKKind, type NDKEvent } from '@nostr-dev-kit/ndk';
import type NDK from '@nostr-dev-kit/ndk';
import { useNostr } from '../context/NostrContext';
import { accountKey } from '../lib/account/session';
import {
  loadedFrom,
  replaces,
  TOP8_D,
  TOP8_KIND,
  top8People,
  top8Tags,
  type Loaded,
} from '../utils/addressable';
import { saveOwnAddressable } from '../utils/addressableWrite';
import type { ListEvent } from '../utils/listSafety';
import { userWithProfile, wantProfiles } from './profileCache';

/** How long the profile page waits before it stops saying "Loading Top 8" (the read keeps going). */
const TOP8_WAIT_MS = 3000;
const CACHE_TTL_MS = 10 * 60 * 1000;

/**
 * - loading: nothing known yet
 * - loaded: the relays answered (with a Top 8, or with none); `loaded` is that copy
 * - cached: this browser's copy is shown, the relays haven't answered yet
 * - timedOut: no answer within TOP8_WAIT_MS and nothing cached; a late answer still lands
 */
export type Top8Status = 'loading' | 'loaded' | 'cached' | 'timedOut';

interface Held {
  pubkeys: string[];
  /** The copy it came from (null = none). */
  from: Loaded;
  expiry: number;
}

// Kept per signed-in account (mns:<viewer>:top8:<owner>) so sign-out (forgetAccount) wipes it; nothing is kept for a
// signed-out visitor.
function readHeld(viewer: string | undefined, owner: string): Held | null {
  if (!viewer) return null;
  try {
    const held = JSON.parse(localStorage.getItem(accountKey(viewer, `top8:${owner}`)) ?? 'null');
    if (
      !held ||
      !Array.isArray(held.pubkeys) ||
      held.from === undefined ||
      typeof held.expiry !== 'number'
    )
      return null;
    if (Date.now() > held.expiry) return null;
    return held as Held;
  } catch {
    return null;
  }
}
function keepHeld(viewer: string | undefined, owner: string, pubkeys: string[], from: Loaded) {
  if (!viewer) return;
  try {
    const held: Held = { pubkeys, from, expiry: Date.now() + CACHE_TTL_MS };
    localStorage.setItem(accountKey(viewer, `top8:${owner}`), JSON.stringify(held));
  } catch {
    /* quota */
  }
}

function hexOf(ndk: NDK, pubkey: string): string {
  if (pubkey.startsWith('npub') || pubkey.startsWith('nprofile')) {
    return ndk.getUser({ [pubkey.startsWith('npub') ? 'npub' : 'nprofile']: pubkey }).pubkey;
  }
  return pubkey;
}

export const useTop8 = (pubkey?: string) => {
  const { ndk, user } = useNostr();
  const viewer = user?.pubkey;
  const [pubkeys, setPubkeys] = useState<string[]>([]);
  const [top8, setTop8] = useState<NDKUser[]>([]);
  const [status, setStatus] = useState<Top8Status>('loading');
  /** The copy the shown list came from: undefined until known (see addressable.ts). */
  const [loaded, setLoaded] = useState<Loaded | undefined>(undefined);
  const runRef = useRef(0);

  const show = useCallback(
    (list: string[], run: number) => {
      if (!ndk) return;
      setPubkeys(list);
      setTop8(list.map((pk) => userWithProfile(ndk, pk)));
      // One batched lookup for all eight (profileCache); the names and pictures come in when it answers.
      wantProfiles(ndk, list)
        .then(() => {
          if (runRef.current === run) setTop8(list.map((pk) => userWithProfile(ndk, pk)));
        })
        .catch(() => {});
    },
    [ndk]
  );

  useEffect(() => {
    if (!pubkey || !ndk) return;
    const run = ++runRef.current;
    const owner = hexOf(ndk, pubkey);
    let answered = false;

    const held = readHeld(viewer, owner);
    if (held) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      show(held.pubkeys, run);
      setLoaded(held.from); // replaced by the relays' answer; a save re-reads anyway
      setStatus('cached');
    } else {
      setPubkeys([]);
      setTop8([]);
      setLoaded(undefined);
      setStatus('loading');
    }

    const timer = setTimeout(() => {
      if (runRef.current === run && !answered && !held) setStatus('timedOut');
    }, TOP8_WAIT_MS);

    // No race against a timer here: a slow relay's answer still lands (it used to be dropped and the list shown
    // as empty, and saving that published an empty Top 8).
    ndk
      .fetchEvent({ kinds: [TOP8_KIND as NDKKind], authors: [owner], '#d': [TOP8_D] })
      .then((event: NDKEvent | null) => {
        if (runRef.current !== run) return;
        answered = true;
        const from = loadedFrom(event);
        if (event && held?.from && from && replaces(held.from, from)) {
          // The relay holding the newest isn't answering: what this browser has is newer, so it stays.
          setStatus('loaded');
          return;
        }
        if (event) {
          const list = top8People(event.tags);
          show(list, run);
          setLoaded(from);
          keepHeld(viewer, owner, list, from);
        } else if (!held) {
          // "None" from NDK may also be relays that never answered; a save re-reads and refuses then.
          show([], run);
          setLoaded(null);
        }
        setStatus('loaded');
      })
      .catch((e) => {
        console.error('Error fetching Top 8', e);
        if (runRef.current === run && !held) setStatus('timedOut');
      });

    return () => clearTimeout(timer);
  }, [ndk, pubkey, viewer, show]);

  /**
   * Saves `people` as the signed-in user's Top 8. `from` is the copy the edit was made on (the `loaded` it started
   * from): when the relays hold another one the save is refused and the hook shows theirs. Throws ListNotSaved
   * (refused, nothing signed) or an Error.
   */
  const saveTop8 = useCallback(
    async (people: string[], from: Loaded | undefined) => {
      if (!ndk || !viewer) throw new Error('Not logged in.');
      try {
        const event = await saveOwnAddressable(ndk, {
          kind: TOP8_KIND,
          d: TOP8_D,
          loaded: from,
          build: (base) => ({ tags: top8Tags(base, people), content: base?.content ?? '' }),
        });
        // A page-load read still running must not put the old list back over the saved one.
        const run = ++runRef.current;
        show(people, run);
        setLoaded(loadedFrom(event));
        setStatus('loaded');
        keepHeld(viewer, viewer, people, loadedFrom(event));
      } catch (e) {
        const latest = (e as { latest?: ListEvent }).latest;
        if (latest) {
          const list = top8People(latest.tags);
          show(list, ++runRef.current);
          setLoaded(loadedFrom(latest));
          setStatus('loaded');
          keepHeld(viewer, viewer, list, loadedFrom(latest));
        }
        throw e;
      }
    },
    [ndk, viewer, show]
  );

  const loading = status === 'loading';
  return { top8, pubkeys, loading, status, loaded, saveTop8 };
};
