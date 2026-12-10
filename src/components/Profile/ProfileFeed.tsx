import { useState, useEffect } from 'react';
import NDK, { NDKEvent, NDKSubscriptionCacheUsage } from '@nostr-dev-kit/ndk';
import type { NDKFilter } from '@nostr-dev-kit/ndk';
import { FeedItem } from '../Shared/FeedItem';
import { saveSnapshot, snapKey, snapshotEvents } from '../../lib/requests/snapshotNdk';

const newestFirst = (a: NDKEvent, b: NDKEvent) => (b.created_at || 0) - (a.created_at || 0);
const feedSnap = (pubkey: string) => snapKey(`profile-feed:${pubkey}`);

export const ProfileFeed = ({
  ndk,
  pubkey: hexPubkey,
}: {
  ndk: NDK | undefined;
  pubkey: string;
}) => {
  // Last visit's notes on the first frame (lib/requests/screenSnapshot.ts); the relays add to them.
  const [feed, setFeed] = useState<NDKEvent[]>(() =>
    hexPubkey ? snapshotEvents(ndk, feedSnap(hexPubkey)) : []
  );
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!ndk || !hexPubkey) return;
    setLoading(true);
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

    sub.on('event', (ev: NDKEvent) => {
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
  }, [ndk, hexPubkey]);

  useEffect(() => {
    if (hexPubkey && feed.length > 0) saveSnapshot(feedSnap(hexPubkey), feed.slice(0, 20));
  }, [feed, hexPubkey]);

  if (loading && feed.length === 0) {
    return <div style={{ padding: '20px' }}>Loading Feed...</div>;
  }

  if (feed.length === 0) {
    return <div style={{ padding: '20px' }}>No posts found.</div>;
  }

  return (
    <div className="profile-feed">
      {feed.map((ev) => (
        <FeedItem key={ev.id} event={ev} />
      ))}
    </div>
  );
};
