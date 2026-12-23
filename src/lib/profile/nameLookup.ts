// Who a name in a link (/p/Tom) means. Pure, for node --test.

interface ProfileEvent {
  pubkey: string;
  content: string;
  created_at?: number;
}

/**
 * The key of the first person, in the order given, whose newest profile has exactly this name or display name (any
 * capitals); null when nobody does. Relays may send people who only mention the name, or anyone at all: opening one of
 * those showed a stranger.
 */
export function personNamed(events: Iterable<ProfileEvent>, name: string): string | null {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return null;
  const newest = new Map<string, ProfileEvent>();
  for (const e of events) {
    const held = newest.get(e.pubkey);
    if (!held || (e.created_at ?? 0) > (held.created_at ?? 0)) newest.set(e.pubkey, e);
  }
  for (const e of newest.values()) {
    try {
      const p = JSON.parse(e.content);
      for (const v of [p?.name, p?.display_name])
        if (typeof v === 'string' && v.trim().toLowerCase() === wanted) return e.pubkey;
    } catch {
      /* not a profile */
    }
  }
  return null;
}
