import type NDK from '@nostr-dev-kit/ndk';
import type { NDKFilter } from '@nostr-dev-kit/ndk';
import { NDKRelaySet } from '@nostr-dev-kit/ndk';
import { APP_RELAYS } from '../utils/relay';
import type { NostrEvent } from '@nostr-dev-kit/ndk';
import { readReceipt } from '../lib/zaps/zaps';
import { walletPubkeyFor } from '../lib/zaps/walletKeys';
import { pruneIdle, touchIdle } from '../lib/requests/idleCache';

/** At most this many interaction events per batch of notes. */
export const STATS_BATCH_LIMIT = 1500;

export interface EventStats {
  likes: number;
  comments: number;
  reposts: number;
  zaps: number;
  likedByMe: boolean;
  repostedByMe: boolean;
}

type StatsSubscriber = (stats: EventStats) => void;

interface CacheEntry {
  stats: EventStats | null;
  subscribers: Set<StatsSubscriber>;
}

// Singleton cache for event stats
const cache = new Map<string, CacheEntry>();

// Pending event IDs waiting to be batched
let pendingEventIds = new Set<string>();
let batchTimeout: ReturnType<typeof setTimeout> | null = null;
let currentNdk: NDK | null = null;
let currentUserPubkey: string | null = null;

const defaultStats: EventStats = {
  likes: 0,
  comments: 0,
  reposts: 0,
  zaps: 0,
  likedByMe: false,
  repostedByMe: false,
};

export function getStats(eventId: string): EventStats | null {
  return cache.get(eventId)?.stats ?? null;
}

export function subscribeToStats(
  eventId: string,
  ndk: NDK,
  userPubkey: string | undefined,
  callback: StatsSubscriber
): () => void {
  currentNdk = ndk;
  currentUserPubkey = userPubkey ?? null;

  let entry = cache.get(eventId);

  if (!entry) {
    entry = {
      stats: null,
      subscribers: new Set(),
    };
    cache.set(eventId, entry);
  }

  entry.subscribers.add(callback);

  // If we already have stats, call back immediately
  if (entry.stats) {
    callback(entry.stats);
  } else {
    // Queue this event ID for batch fetching
    pendingEventIds.add(eventId);
    scheduleBatchFetch();
  }

  // Return unsubscribe function. An entry nobody listens to stays (scrolling back shows it without a new fetch),
  // and the oldest idle ones go once the cache passes its cap (lib/requests/idleCache.ts).
  return () => {
    entry!.subscribers.delete(callback);
    if (entry!.subscribers.size === 0) {
      touchIdle(cache, eventId);
      pruneIdle(cache);
    }
  };
}

const BATCH_INTERVAL = 800; // Collect for 800ms to batch more items together

function scheduleBatchFetch(): void {
  if (batchTimeout) return;

  batchTimeout = setTimeout(() => {
    batchTimeout = null;
    executeBatchFetch();
  }, BATCH_INTERVAL);
}

// Helper to process a batch of events
async function processBatch(
  eventIds: string[],
  ndk: NDK,
  currentUserPubkeyRef: string | null
): Promise<void> {
  const statsRelaySet = NDKRelaySet.fromRelayUrls(APP_RELAYS.STATS, ndk);

  // 1. Initialize stats for all IDs to ensure we don't leave them null
  eventIds.forEach((id) => {
    updateStats(id, (prev) => prev); // Triggers initial emission if needed or just ensures existence
  });

  // 2. Fetch all interactions in one go
  // We want: Likes (7), Reposts (6), Zaps (9735), Replies (1), Generic Reposts (16)
  const filter: NDKFilter = {
    kinds: [1, 6, 7, 16, 9735],
    '#e': eventIds,
    // A cap on what one batch downloads: a viral note has tens of thousands of reactions, and these are counts.
    limit: STATS_BATCH_LIMIT,
  };

  const sub = ndk.subscribe(filter, {
    closeOnEose: true, // We only need current counts, not live updates for now (can change if needed)
    groupable: false,
    relaySet: statsRelaySet,
  });

  // Temporary map to hold counts before updating state to avoid too many re-renders
  const tempCounts = new Map<string, EventStats>();
  const receipts: Array<{ targetId: string; raw: NostrEvent }> = [];
  // Zap receipts count only when signed by the recipient's wallet (lib/zaps readReceipt, walletKeys): one lookup
  // per recipient, shared. Anyone can publish a 9735 of any size.
  const countZaps = async () => {
    const pOf = (raw: NostrEvent) => raw.tags.find((t) => t[0] === 'p')?.[1];
    const recipients = [
      ...new Set(receipts.map((r) => pOf(r.raw)).filter((p): p is string => !!p)),
    ];
    const keys = new Map(
      await Promise.all(recipients.map(async (p) => [p, await walletPubkeyFor(ndk, p)] as const))
    );
    for (const { targetId, raw } of receipts) {
      const p = pOf(raw);
      const stats = tempCounts.get(targetId);
      if (
        stats &&
        p &&
        readReceipt(raw, { walletPubkey: keys.get(p) ?? null, recipient: p, eventId: targetId })
      )
        stats.zaps++;
    }
  };

  // Initialize temp counts
  eventIds.forEach((id) => {
    const current = cache.get(id)?.stats || { ...defaultStats };
    tempCounts.set(id, { ...current });
  });

  sub.on('event', (e) => {
    // Find which event this interaction is for
    // Check 'e' tags. The standard is the last 'e' tag is the "root" or "reply" target usually,
    // but for simple reactions, any 'e' tag match counts.
    // However, to be precise, we should check all 'e' tags to see which ones match our batch.
    const targetIds = e.tags
      .filter((t) => t[0] === 'e' && eventIds.includes(t[1]))
      .map((t) => t[1]);

    targetIds.forEach((targetId) => {
      const stats = tempCounts.get(targetId);
      if (!stats) return;

      if (e.kind === 7) {
        stats.likes++;
        if (currentUserPubkeyRef && e.pubkey === currentUserPubkeyRef && e.content !== '-') {
          stats.likedByMe = true;
        }
      } else if (e.kind === 6 || e.kind === 16) {
        stats.reposts++;
        if (currentUserPubkeyRef && e.pubkey === currentUserPubkeyRef) {
          stats.repostedByMe = true;
        }
      } else if (e.kind === 1) {
        stats.comments++;
      } else if (e.kind === 9735) {
        // Checked once the batch is in (countZaps): only a receipt signed by the recipient's wallet key counts.
        receipts.push({ targetId, raw: e.rawEvent() });
      }
    });
  });

  return new Promise<void>((resolve) => {
    let done = false;
    const finish = async () => {
      if (done) return;
      done = true;
      clearTimeout(safetyTimeout);
      sub.stop();
      await countZaps().catch(() => {});
      tempCounts.forEach((stats, id) => {
        applyFetchedStats(id, stats);
      });
      resolve();
    };
    const safetyTimeout = setTimeout(finish, 4000);
    sub.on('eose', finish);
  });
}

async function executeBatchFetch(): Promise<void> {
  if (pendingEventIds.size === 0 || !currentNdk) return;

  const allEventIds = Array.from(pendingEventIds);
  pendingEventIds = new Set();
  const currentNdkRef = currentNdk;
  const currentUserPubkeyRef = currentUserPubkey;

  // Initialize cache entries
  allEventIds.forEach((id) => {
    let entry = cache.get(id);
    if (!entry) {
      entry = { stats: { ...defaultStats }, subscribers: new Set() };
      cache.set(id, entry);
    } else if (!entry.stats) {
      entry.stats = { ...defaultStats };
    }
  });

  // Split into chunks and process sequentially with delays to avoid relay overload
  const CHUNK_SIZE = 30;
  for (let i = 0; i < allEventIds.length; i += CHUNK_SIZE) {
    const chunk = allEventIds.slice(i, i + CHUNK_SIZE);
    await processBatch(chunk, currentNdkRef, currentUserPubkeyRef);
    // Small delay between chunks to let the main thread breathe
    if (i + CHUNK_SIZE < allEventIds.length) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}

// Update stats after user interaction (like, repost, etc.).
// Initializes the entry when missing so an optimistic like/repost clicked before
// the background batch fetch has populated stats is not silently dropped.
export function updateStats(eventId: string, updater: (prev: EventStats) => EventStats): void {
  let entry = cache.get(eventId);
  if (!entry) {
    entry = { stats: { ...defaultStats }, subscribers: new Set() };
    cache.set(eventId, entry);
  }
  entry.stats = updater(entry.stats ?? { ...defaultStats });
  entry.subscribers.forEach((callback) => {
    try {
      callback(entry.stats!);
    } catch (err) {
      console.error('Error in stats subscriber:', err);
    }
  });
}

// Apply relay-fetched counts WITHOUT clobbering optimistic user updates made
// while the fetch was in flight, and without resurrecting an entry that was
// unsubscribed and evicted in the meantime.
function applyFetchedStats(eventId: string, fetched: EventStats): void {
  const entry = cache.get(eventId);
  if (!entry) return;
  const prev = entry.stats ?? { ...defaultStats };
  entry.stats = {
    likes: Math.max(prev.likes, fetched.likes),
    comments: Math.max(prev.comments, fetched.comments),
    reposts: Math.max(prev.reposts, fetched.reposts),
    zaps: Math.max(prev.zaps, fetched.zaps),
    likedByMe: prev.likedByMe || fetched.likedByMe,
    repostedByMe: prev.repostedByMe || fetched.repostedByMe,
  };
  entry.subscribers.forEach((callback) => {
    try {
      callback(entry.stats!);
    } catch (err) {
      console.error('Error in stats subscriber:', err);
    }
  });
}
