// A cache whose entries outlive their last listener, up to a cap: stats scrolled off screen and back are shown at
// once instead of being fetched again, and a long scroll still can't grow it without bound. Map order is the
// eviction order: an entry left idle moves to the end (touchIdle), and prune drops idle entries from the front.

export const MAX_IDLE_ENTRIES = 2000;

export interface Listened {
  subscribers: Set<unknown>;
}

/** Moves `key` to the back of the eviction order (it was just used or just left idle). */
export function touchIdle<K, V>(map: Map<K, V>, key: K): void {
  const v = map.get(key);
  if (v === undefined) return;
  map.delete(key);
  map.set(key, v);
}

/** Drops idle entries (no subscribers), oldest first, until at most `max` are left. Entries in use are never dropped. */
export function pruneIdle<K, V extends Listened>(map: Map<K, V>, max = MAX_IDLE_ENTRIES): number {
  let dropped = 0;
  if (map.size <= max) return 0;
  for (const [k, v] of map) {
    if (map.size <= max) break;
    if (v.subscribers.size === 0) {
      map.delete(k);
      dropped++;
    }
  }
  return dropped;
}
