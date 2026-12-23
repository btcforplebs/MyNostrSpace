import { useState, useEffect, useRef } from 'react';
import NDK, { NDKEvent, NDKSubscriptionCacheUsage } from '@nostr-dev-kit/ndk';
import type { NDKFilter } from '@nostr-dev-kit/ndk';
import { FeedItem } from '../Shared/FeedItem';
import { saveSnapshot, snapKey, snapshotEvents } from '../../lib/requests/snapshotNdk';

/** Notes drawn at once; more are added as the reader nears the end. All of them was tens of thousands of elements. */
const PAGE = 20;

const newestFirst = (a: NDKEvent, b: NDKEvent) => (b.created_at || 0) - (a.created_at || 0);
const feedSnap = (pubkey: string) => snapKey(`profile-feed:${pubkey}`);

export const ProfileFeed = ({
  ndk,
  pubkey: hexPubkey,
  onSeen,
}: {
  ndk: NDK | undefined;
  pubkey: string;
  /** The date of a post or reply this person wrote, as each arrives. */
  onSeen?: (at: number) => void;
}) => {
  // Last visit's notes on the first frame (lib/requests/screenSnapshot.ts); the relays add to them.
  const [feed, setFeed] = useState<NDKEvent[]>(() =>
    hexPubkey ? snapshotEvents(ndk, feedSnap(hexPubkey)) : []
  );
  const [loading, setLoading] = useState(true);
  const [shown, setShown] = useState(PAGE);
  const endRef = useRef<HTMLDivElement>(null);
  const more = shown < feed.length;

  useEffect(() => {
    if (!ndk || !hexPubkey) return;
    setLoading(true);
    setShown(PAGE);
    const held = snapshotEvents(ndk, feedSnap(hexPubkey));
    setFeed(held);

    const filter: NDKFilter = {
      kinds: [1],
      authors: [hexPubkey],
      limit: 100,
    };

    const sub = ndk.subscribe(filter, {
      closeOnEose: false,
      cacheUsage: NDKSubscriptionCacheUsage.CACHE_FIRST,
    });

    // Held notes stay while the relays answer (a note deleted since may show until the next visit's snapshot).
    const byId = new Map(held.map((e) => [e.id, e]));
    let raf: number | null = null;
    const flush = () => {
      raf = null;
      setFeed([...byId.values()].sort(newestFirst));
    };

    for (const e of held) onSeen?.(e.created_at ?? 0);
    sub.on('event', (ev: NDKEvent) => {
      onSeen?.(ev.created_at ?? 0);
      // Exclude replies logic
      const isReply = ev.tags.some((t) => t[0] === 'e' && t.length >= 2);
      if (!isReply && !byId.has(ev.id)) {
        byId.set(ev.id, ev);
        // One render per frame, not one per event.
        if (raf === null) raf = requestAnimationFrame(flush);
      }
    });

    sub.on('eose', () => {
      if (raf !== null) cancelAnimationFrame(raf);
      flush();
      setLoading(false);
    });

    return () => {
      if (raf !== null) cancelAnimationFrame(raf);
      sub.stop();
    };
  }, [ndk, hexPubkey, onSeen]);

  useEffect(() => {
    if (hexPubkey && feed.length > 0) saveSnapshot(feedSnap(hexPubkey), feed.slice(0, 20));
  }, [feed, hexPubkey]);

  // Watched afresh after every page: an end still in view after one page asks for the next.
  useEffect(() => {
    const end = endRef.current;
    if (!end) return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setShown((n) => n + PAGE);
      },
      { rootMargin: '600px' }
    );
    watch.observe(end);
    return () => watch.disconnect();
  }, [shown, more]);

  if (loading && feed.length === 0) {
    return <div style={{ padding: '20px' }}>Loading Feed...</div>;
  }

  if (feed.length === 0) {
    return <div style={{ padding: '20px' }}>No posts found.</div>;
  }

  return (
    <div className="profile-feed">
      {feed.slice(0, shown).map((ev) => (
        <FeedItem key={ev.id} event={ev} />
      ))}
      {more && <div ref={endRef} style={{ height: '1px' }} />}
    </div>
  );
};
