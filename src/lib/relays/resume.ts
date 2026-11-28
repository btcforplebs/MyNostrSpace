// Resuming a live subscription after its relay reconnects: NDK never re-sends the REQ itself, so the relay plumbing
// sends it again from when the relay dropped (a little earlier, for relays whose clock or indexing lags), never
// earlier than the subscription asked for.
import type { NDKFilter } from '@nostr-dev-kit/ndk';

export const RESUME_OVERLAP_S = 60;

export function resumeFilters(filters: NDKFilter[], droppedAtMs: number): NDKFilter[] {
  const since = Math.floor(droppedAtMs / 1000) - RESUME_OVERLAP_S;
  return filters.map((f) => ({ ...f, since: Math.max(f.since ?? 0, since) }));
}
