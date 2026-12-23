// Keeping lists on screen right whatever order the relays answer in. Pure, so test/newest.test.ts runs it directly.

export interface Stamped {
  id: string;
  created_at?: number;
}
export interface Addressed extends Stamped {
  kind?: number;
  pubkey: string;
  tags: string[][];
}

/** Where an addressable event (a listing, a stream) lives. An edit has a new id but the same address. */
export const addressOf = (e: Addressed) =>
  `${e.kind}:${e.pubkey}:${e.tags.find((t) => t[0] === 'd')?.[1] ?? ''}`;

/** Remembers the newest copy seen of every address, shown or not: a sold or ended copy must also beat the older
 *  "active" one that arrives after it. */
export class NewestByAddress {
  private seen = new Map<string, { id: string; at: number }>();

  /** False for a copy older than one already seen. Ties go to the lower id (NIP-01). */
  offer(e: Addressed): boolean {
    const key = addressOf(e);
    const at = e.created_at ?? 0;
    const had = this.seen.get(key);
    if (had && (had.at > at || (had.at === at && had.id < e.id))) return false;
    this.seen.set(key, { id: e.id, at });
    return true;
  }
}

export interface Change<T> {
  address: string;
  /** null: take it off the list (sold, or no longer readable). */
  item: T | null;
}

/** `list` with `changes` applied by address (the last one per address wins), newest first. */
export function applyChanges<T extends { event: Addressed }>(list: T[], changes: Change<T>[]): T[] {
  const latest = new Map(changes.map((c) => [c.address, c.item]));
  const kept = list.filter((item) => !latest.has(addressOf(item.event)));
  const added = [...latest.values()].filter((item) => item !== null);
  return [...kept, ...added].sort((a, b) => (b.event.created_at ?? 0) - (a.event.created_at ?? 0));
}

/** A clock may be a little off; a post dated further ahead than this isn't new. */
const AHEAD = 60;

/** The `most` newest posts of `list` plus `e`, newest first. Posts dated in the future go last: they would sit on top
 *  until their time comes. */
export function withNewest<T extends Stamped>(
  list: T[],
  e: T,
  most: number,
  now = Math.floor(Date.now() / 1000)
): T[] {
  if (list.some((x) => x.id === e.id)) return list;
  const rank = (x: T) => {
    const at = x.created_at ?? 0;
    return at > now + AHEAD ? -at : at;
  };
  return [...list, e].sort((a, b) => rank(b) - rank(a)).slice(0, most);
}
