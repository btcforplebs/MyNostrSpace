// Which live streams (kind 30311) are really on, and which copy of a stream to trust. Pure.
import { addressOf, type Addressed } from './newest.ts';

/** A stream that is on updates its event every few minutes; one silent for a day was never closed properly. */
export const STREAM_STALE_S = 24 * 3600;

const tag = (e: Addressed, name: string) => e.tags.find((t) => t[0] === name)?.[1];

export function isLiveNow(e: Addressed, now = Math.floor(Date.now() / 1000)): boolean {
  const status = tag(e, 'status')?.toLowerCase();
  // No status but a streaming URL counts as live.
  const live = status
    ? ['live', 'broadcasting', 'active'].includes(status)
    : e.tags.some((t) => t[0] === 'streaming');
  return live && (e.created_at ?? 0) > now - STREAM_STALE_S;
}

/** `list` without any copy of `e`'s stream, and with `e` when it is on. Only for the newest copy (NewestByAddress). */
export function withStream<T extends Addressed>(list: T[], e: T, first: string, now?: number): T[] {
  const address = addressOf(e);
  const others = list.filter((x) => addressOf(x) !== address);
  if (!isLiveNow(e, now)) return others.length === list.length ? list : others;
  const rank = (x: T) => (x.pubkey === first ? 1 : 0);
  return [...others, e].sort(
    (a, b) => rank(b) - rank(a) || (b.created_at ?? 0) - (a.created_at ?? 0)
  );
}

/**
 * The copy a stream page shows, for a link naming `person`: one they signed beats one that only names them (anybody
 * can publish that), and of the same stream the newest wins.
 */
export function betterCopy<T extends Addressed>(held: T | null, next: T, person: string): T {
  if (!held) return next;
  if (addressOf(held) === addressOf(next))
    return (next.created_at ?? 0) > (held.created_at ?? 0) ? next : held;
  return next.pubkey === person && held.pubkey !== person ? next : held;
}
