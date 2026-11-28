// NDK's outbox model looks up the relays of every author a filter names, so it can ask each author where they
// write. It asks for kind 10002 AND kind 3 (old clients put relays in the follow list's content). A kind 3 is the
// whole follow list, 50-100 KB each, so a profile page that showed a few hundred authors downloaded tens of MB of
// other people's follow lists (Phase 2 measure: 49 MB, mostly kind 3). This keeps the outbox model (every author's
// relays are still looked up and used) but asks for the small kind 10002 only. Pure helpers here; the NDK patch is
// in outboxLite.ts.

export interface RelayEventLike {
  pubkey: string;
  kind: number;
  created_at?: number;
  tags: string[][];
}

export interface AuthorRelays {
  read: string[];
  write: string[];
}

const RELAY_URL = /^wss?:\/\//i;
const norm = (u: string) => u.trim().replace(/\/+$/, '');

/** NIP-65: no marker = read and write, "read" / "write" = that one. */
export function relaysOf(ev: RelayEventLike): AuthorRelays {
  const read: string[] = [];
  const write: string[] = [];
  for (const t of ev.tags) {
    if (t[0] !== 'r' || !RELAY_URL.test(t[1] ?? '')) continue;
    const u = norm(t[1]);
    if (t[2] !== 'write' && !read.includes(u)) read.push(u);
    if (t[2] !== 'read' && !write.includes(u)) write.push(u);
  }
  return { read, write };
}

/** The newest kind 10002 per author, as read/write relays. Other kinds (a kind 3) are ignored. */
export function newestRelayLists(events: Iterable<RelayEventLike>): Map<string, AuthorRelays> {
  const newest = new Map<string, RelayEventLike>();
  for (const e of events) {
    if (e.kind !== 10002) continue;
    const had = newest.get(e.pubkey);
    if (!had || (e.created_at ?? 0) > (had.created_at ?? 0)) newest.set(e.pubkey, e);
  }
  return new Map([...newest].map(([pk, e]) => [pk, relaysOf(e)]));
}

/** The kinds an outbox lookup may ask for. */
export const OUTBOX_LOOKUP_KINDS = [10002];
