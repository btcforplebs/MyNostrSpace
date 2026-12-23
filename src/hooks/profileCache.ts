import type NDK from '@nostr-dev-kit/ndk';
import {
  type NDKEvent,
  type NDKUser,
  type NDKUserProfile,
  NDKSubscriptionCacheUsage,
  profileFromEvent,
} from '@nostr-dev-kit/ndk';
import { fetchEventsSettled } from '../lib/relays/fetchSettled';
import { profileBatcher, type ProfileBatcher } from '../lib/requests/profileBatch';

export interface ExtendedProfile extends NDKUserProfile {
  website?: string;
  lud16?: string;
  banner?: string;
}

type Subscriber = (profile: ExtendedProfile | null) => void;

interface CacheEntry {
  profile: ExtendedProfile | null;
  subscribers: Set<Subscriber>;
  fetchPromise: Promise<void> | null;
  /** From a screen snapshot (lib/requests/screenSnapshot.ts): shown at once, still asked from the relays. */
  seeded?: boolean;
}

// Singleton cache for profiles
const cache = new Map<string, CacheEntry>();

// Normalize pubkey to hex format for consistent cache keys
function normalizeKey(pubkey: string, ndk: NDK): string {
  if (pubkey.startsWith('npub') || pubkey.startsWith('nprofile')) {
    const user = ndk.getUser({
      [pubkey.startsWith('npub') ? 'npub' : 'nprofile']: pubkey,
    });
    return user.pubkey;
  }
  return pubkey;
}

export function getProfile(pubkey: string): ExtendedProfile | null {
  const entry = cache.get(pubkey);
  return entry?.profile ?? null;
}

export function subscribeToProfile(pubkey: string, ndk: NDK, callback: Subscriber): () => void {
  const normalizedKey = normalizeKey(pubkey, ndk);

  let entry = cache.get(normalizedKey);

  if (!entry) {
    entry = {
      profile: null,
      subscribers: new Set(),
      fetchPromise: null,
    };
    cache.set(normalizedKey, entry);
  }

  entry.subscribers.add(callback);

  // If we already have a profile, call back immediately
  if (entry.profile) {
    callback(entry.profile);
  }

  // If no fetch in progress, start one
  if (!entry.fetchPromise) {
    entry.fetchPromise = fetchProfile(normalizedKey, ndk, entry);
  }

  // Return unsubscribe function
  return () => {
    entry!.subscribers.delete(callback);
  };
}

// Lookups go out in batches (lib/requests/profileBatch.ts): every pubkey asked within 50 ms becomes one kind 0 REQ per
// relay for up to 200 authors. This replaces a 5-at-a-time limiter, which held NDK's own grouping to 5 authors a REQ.
const batchers = new WeakMap<NDK, ProfileBatcher>();

/** Fetches the newest kind 0 of each author in one query and fills NDK's users and this cache. */
async function fetchProfileBatch(ndk: NDK, pubkeys: string[]): Promise<void> {
  const apply = (ev: NDKEvent) => {
    const user = ndk.getUser({ pubkey: ev.pubkey });
    // getUser makes a new object each time, so the copy to compare with is the one held here. A snapshot's byline
    // (seeded) is only a name and picture: the full profile replaces it even at the same date.
    const held = cache.get(ev.pubkey);
    const had = (held && !held.seeded && held.profile?.created_at) || 0;
    if (had && (ev.created_at ?? 0) <= Number(had)) return;
    try {
      user.profile = profileFromEvent(ev);
    } catch {
      return; // content that isn't JSON: keep what we had
    }
    const entry = held;
    if (entry) {
      entry.profile = user.profile as ExtendedProfile;
      entry.seeded = false;
      notifySubscribers(entry);
    } else {
      cache.set(ev.pubkey, {
        profile: user.profile as ExtendedProfile,
        subscribers: new Set(),
        fetchPromise: null,
      });
    }
  };
  const events = await fetchEventsSettled(
    ndk,
    { kinds: [0], authors: pubkeys },
    { cacheUsage: NDKSubscriptionCacheUsage.CACHE_FIRST, groupable: false, onLate: apply }
  );
  for (const ev of events) apply(ev);
}

function batcherFor(ndk: NDK): ProfileBatcher {
  let b = batchers.get(ndk);
  if (!b) {
    b = profileBatcher({
      fetch: (pubkeys) => fetchProfileBatch(ndk, pubkeys),
      has: (pk) => {
        const e = cache.get(pk);
        return !!e?.profile && !e.seeded;
      },
    });
    batchers.set(ndk, b);
  }
  return b;
}

/** Ask for these profiles in the shared batch. -> resolves once their batch answered (cached ones at once). */
export function wantProfiles(ndk: NDK, pubkeys: string[]): Promise<void> {
  const b = batcherFor(ndk);
  return Promise.all(pubkeys.map((pk) => b.want(normalizeKey(pk, ndk)))).then(() => {});
}

async function fetchProfile(normalizedKey: string, ndk: NDK, entry: CacheEntry): Promise<void> {
  // Check if NDK already has it cached (no relay hit needed)
  const user = ndk.getUser({ pubkey: normalizedKey });
  if (user.profile) {
    entry.profile = user.profile as ExtendedProfile;
    notifySubscribers(entry);
    entry.fetchPromise = null;
    return;
  }
  try {
    await batcherFor(ndk).want(normalizedKey);
  } catch (e) {
    console.error('Error fetching profile:', e);
  } finally {
    entry.fetchPromise = null;
  }
}

function notifySubscribers(entry: CacheEntry): void {
  entry.subscribers.forEach((callback) => {
    try {
      callback(entry.profile);
    } catch (e) {
      console.error('Error in profile subscriber:', e);
    }
  });
}

/** A snapshot's byline (name + picture) shown until the relays answer; never replaces a profile already held. */
export function seedProfile(pubkey: string, profile: ExtendedProfile): void {
  const entry = cache.get(pubkey);
  if (entry?.profile) return;
  if (entry) {
    entry.profile = profile;
    entry.seeded = true;
    notifySubscribers(entry);
  } else {
    cache.set(pubkey, { profile, subscribers: new Set(), fetchPromise: null, seeded: true });
  }
}

// Update cache when user publishes their own profile
export function updateCachedProfile(pubkey: string, profile: ExtendedProfile): void {
  const entry = cache.get(pubkey);
  if (entry) {
    entry.profile = profile;
    entry.seeded = false;
    notifySubscribers(entry);
  } else {
    cache.set(pubkey, {
      profile,
      subscribers: new Set(),
      fetchPromise: null,
    });
  }
}

// Bulk load profiles from cache into memory
export async function warmupCache(pubkeys: string[], ndk: NDK): Promise<number> {
  const uniqueKeys = [...new Set(pubkeys)].filter((pk) => !cache.has(pk));
  let loadedCount = 0;

  // Process in chunks to avoid blocking the UI
  const chunkSize = 50;
  for (let i = 0; i < uniqueKeys.length; i += chunkSize) {
    const chunk = uniqueKeys.slice(i, i + chunkSize);

    await Promise.all(
      chunk.map(async (pk) => {
        try {
          // normalizeKey is internal, so we just use the pubkey directly as NDK handles it
          // We rely on ndk.getUser to utilize the cache adapter
          const user = ndk.getUser({ pubkey: pk });

          // We want to fetch from CACHE ONLY (local DB), not network
          // If it's not in DB, we don't want to spam relays during warmup
          await user.fetchProfile({ cacheUsage: NDKSubscriptionCacheUsage.CACHE_FIRST });

          if (user.profile) {
            updateCachedProfile(user.pubkey, user.profile as ExtendedProfile);
            loadedCount++;
          }
        } catch {
          // Ignore errors during warmup
        }
      })
    );

    // Small yield to let UI breathe
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  return loadedCount;
}

/**
 * An NDKUser carrying the cached profile. ndk.getUser makes a new object on every call, so a profile set on one
 * (fetchProfileBatch) is never on the next: read it from this cache instead.
 */
export function userWithProfile(ndk: NDK, pubkey: string): NDKUser {
  const user = ndk.getUser({ pubkey });
  const profile = getProfile(pubkey);
  if (profile) user.profile = profile;
  return user;
}

/** A person's name to show: display name first (NIP-24), then name, then a short npub. */
export function nameOf(user: { npub?: string; pubkey: string; profile?: NDKUserProfile | null }) {
  const p = user.profile;
  const n = (p?.displayName || p?.name || '').toString().trim();
  if (n) return n;
  try {
    return `${user.npub!.slice(0, 12)}…`;
  } catch {
    return `${user.pubkey.slice(0, 8)}…`;
  }
}
