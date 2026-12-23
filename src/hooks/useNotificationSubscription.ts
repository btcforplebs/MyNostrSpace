import { useState, useEffect, useRef } from 'react';
import { NDKEvent } from '@nostr-dev-kit/ndk';
import type { NDKFilter } from '@nostr-dev-kit/ndk';
import NDK from '@nostr-dev-kit/ndk';

const NOTIFICATION_KINDS = [1, 6, 7, 9735];
const WEEK = 86400 * 7;

const isForMe = (ev: NDKEvent, me: string, blocked: Set<string>) =>
  ev.tags.some((t) => (t[0] === 'p' || t[0] === 'e') && t[1] === me) &&
  ev.pubkey !== me &&
  !blocked.has(ev.pubkey);

export function useNotificationSubscription(
  ndk: NDK | undefined,
  user: { pubkey: string } | null,
  viewMode: string,
  allBlockedPubkeys: Set<string>,
  lastSeen: number,
  markAsRead: () => void
) {
  const [notifications, setNotifications] = useState<NDKEvent[]>([]);
  const [hasNewNotifs, setHasNewNotifs] = useState(false);

  // Read through a ref so it doesn't sit in the dependency array: markAsRead()
  // is called on eose, and an unstable identity would tear down and re-open the
  // subscription on every eose, an endless subscribe loop.
  const markAsReadRef = useRef(markAsRead);
  markAsReadRef.current = markAsRead;

  const blockedRef = useRef(allBlockedPubkeys);
  blockedRef.current = allBlockedPubkeys;

  // The unread dot, while any other tab is open: a small watch for anything newer than the last look (it used to
  // light only once the tab had been opened). It ends at the first hit; opening the tab clears the dot.
  useEffect(() => {
    if (!ndk || !user || viewMode === 'notifications' || hasNewNotifs) return;
    const since = Math.max(lastSeen + 1, Math.floor(Date.now() / 1000) - WEEK);
    const sub = ndk.subscribe(
      { kinds: NOTIFICATION_KINDS, '#p': [user.pubkey], since, limit: 20 },
      { closeOnEose: false, groupable: false },
      false
    );
    sub.on('event', (ev: NDKEvent) => {
      const at = ev.created_at ?? 0;
      // One dated ahead would light the dot again after every look.
      if (at < since || at > Date.now() / 1000 + 60) return;
      if (!isForMe(ev, user.pubkey, blockedRef.current)) return;
      setHasNewNotifs(true);
    });
    sub.start();
    return () => sub.stop();
  }, [ndk, user, viewMode, lastSeen, hasNewNotifs]);

  useEffect(() => {
    if (!ndk || !user || viewMode !== 'notifications') return;
    let sub: import('@nostr-dev-kit/ndk').NDKSubscription | undefined;

    const startNotificationSub = async () => {
      const sinceTimestamp = Math.floor(Date.now() / 1000) - WEEK;

      const filter: NDKFilter = {
        kinds: NOTIFICATION_KINDS,
        '#p': [user.pubkey],
        since: sinceTimestamp,
        limit: 50,
      };

      sub = ndk.subscribe(filter, { closeOnEose: true, groupable: false });

      let notifBuffer: NDKEvent[] = [];
      let notifRafId: number | null = null;

      const flushNotifications = () => {
        notifRafId = null;
        if (notifBuffer.length === 0) return;
        const buffer = notifBuffer;
        notifBuffer = [];

        setNotifications((prev) => {
          const combined = [...buffer, ...prev];
          const uniqueById = Array.from(new Map(combined.map((item) => [item.id, item])).values());
          return uniqueById.sort((a, b) => (b.created_at || 0) - (a.created_at || 0)).slice(0, 50);
        });
      };

      sub.on('event', (ev: NDKEvent) => {
        if (!isForMe(ev, user.pubkey, allBlockedPubkeys)) return;

        notifBuffer.push(ev);
        if (notifRafId === null) {
          notifRafId = requestAnimationFrame(flushNotifications);
        }
      });

      sub.on('eose', () => {
        if (notifRafId !== null) cancelAnimationFrame(notifRafId);
        notifRafId = null;
        flushNotifications();
        markAsReadRef.current();
      });
    };

    startNotificationSub();
    return () => {
      if (sub) sub.stop();
    };
  }, [ndk, user, viewMode, allBlockedPubkeys]);

  return { notifications, hasNewNotifs, setHasNewNotifs };
}
