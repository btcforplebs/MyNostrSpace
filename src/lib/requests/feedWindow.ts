// The feed's ceiling (Nostr Vault web-vault feed-window.js): a long session must not grow the list without bound.
// Two ends, two caps: notes joining at the top (a live note) push the oldest out; notes joining at the bottom
// (load more) push the newest out, because the reader has scrolled away from those. Capping the wrong end makes
// "load more" throw away the page it just read.

export const MAX_NOTES = 500;

interface Note {
  id?: string;
  created_at?: number;
}

/** Newest first, at most `max`: drops at the bottom. `protect`: the note the reader is on stays. */
export function capNotes<T extends Note>(
  notes: T[],
  max = MAX_NOTES,
  { protect = null as string | null } = {}
): T[] {
  if (notes.length <= max) return notes;
  if (protect) {
    const i = notes.findIndex((n) => n?.id === protect);
    if (i >= max) return notes.slice(0, i + 1);
  }
  return notes.slice(0, max);
}

/** For notes joining at the bottom: drops the newest instead. `protect`: the note the reader is on stays. */
export function capOlder<T extends Note>(
  notes: T[],
  max = MAX_NOTES,
  { protect = null as string | null } = {}
): T[] {
  if (notes.length <= max) return notes;
  const from = notes.length - max;
  if (protect) {
    const i = notes.findIndex((n) => n?.id === protect);
    if (i >= 0 && i < from) return notes.slice(i);
  }
  return notes.slice(from);
}

/** `add` merged into `list` (both newest first), each id once; a tie keeps the list's order. */
export function mergeNewestFirst<T extends Note>(list: T[], add: T[]): T[] {
  const have = new Set(list.map((n) => n.id));
  const fresh = add
    .filter((n) => n.id && !have.has(n.id))
    .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0));
  if (!fresh.length) return list;
  const out: T[] = [];
  let i = 0;
  let j = 0;
  while (i < fresh.length || j < list.length) {
    if (
      j >= list.length ||
      (i < fresh.length && (fresh[i].created_at ?? 0) > (list[j].created_at ?? 0))
    )
      out.push(fresh[i++]);
    else out.push(list[j++]);
  }
  return out;
}
