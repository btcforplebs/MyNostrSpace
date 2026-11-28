import { useCallback, useRef, useState } from 'react';
import NDK from '@nostr-dev-kit/ndk';
import { accountEvents, followsIn } from '../lib/account/accountBoot';
import { accountKey } from '../lib/account/session';
import { withLateRetry } from '../lib/account/late';

/** How long the feed waits for the follow list before it opens with what it holds. */
export const FOLLOWS_WAIT_MS = 3000;

/**
 * The signed-in user's follows (plus themself) for the feeds. Read from the account's shared first ask
 * (lib/account/accountBoot.ts), with this browser's copy (per account, wiped at sign-out) shown at once. When the
 * list isn't in within FOLLOWS_WAIT_MS the feed opens with what it holds, and when it lands later `getFollows`
 * changes identity so the feeds open again with it (it used to stay on the user's own notes for the visit).
 */
export function useFollows(ndk: NDK | undefined, user: { pubkey: string } | null) {
  const followsCacheRef = useRef<string[]>([]);
  const startedRef = useRef<string | null>(null);
  const firstRef = useRef<Promise<void> | null>(null);
  const [version, setVersion] = useState(0);

  const getFollows = useCallback(async () => {
    if (!ndk || !user) return [];
    const withSelf = (list: string[]) =>
      list.includes(user.pubkey) ? list : [...list, user.pubkey];
    const storageKey = accountKey(user.pubkey, 'follows');

    if (startedRef.current !== user.pubkey) {
      startedRef.current = user.pubkey;
      followsCacheRef.current = [];
      // This browser's copy first, so the feed can open at once.
      try {
        const held =
          localStorage.getItem(storageKey) ??
          localStorage.getItem(`mynostrspace_follows_${user.pubkey}`); // the key earlier versions used
        const parsed = JSON.parse(held ?? '[]') as string[];
        if (Array.isArray(parsed) && parsed.length > 0) followsCacheRef.current = parsed;
      } catch {
        /* ignore bad cache */
      }
      const keep = (list: string[]) => {
        followsCacheRef.current = withSelf(list);
        try {
          localStorage.setItem(storageKey, JSON.stringify(followsCacheRef.current));
        } catch {
          /* quota */
        }
      };
      const full = accountEvents(ndk, user.pubkey).then((evs) =>
        followsIn(evs.find((e) => e.kind === 3))
      );
      const early = withLateRetry(full, {
        timeoutMs: FOLLOWS_WAIT_MS,
        onLate: (list) => {
          keep(list);
          setVersion((v) => v + 1); // the feeds read the list again
        },
      });
      if (followsCacheRef.current.length === 0) {
        // Every caller in this first wait (feed, media, long-form ask at once) waits for the same answer.
        firstRef.current = early.then((got) => {
          if (got) keep(got);
        });
      } else {
        // A held copy is shown now; the network answer replaces it when it lands.
        full.then((list) => {
          if (list.length) keep(list);
        });
      }
    }

    if (followsCacheRef.current.length === 0 && firstRef.current) await firstRef.current;
    if (followsCacheRef.current.length === 0) followsCacheRef.current = [user.pubkey];
    return followsCacheRef.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ndk, user, version]);

  return { getFollows };
}
