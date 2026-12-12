// The Top 8 editor's one search box: what was typed (a key, a NIP-05 address or a name) and how names match.
// Pure (tested with node --test).
import { nip19 } from 'nostr-tools';

export type PeopleQuery =
  | { type: 'empty' }
  | { type: 'pubkey'; pubkey: string }
  | { type: 'nip05'; address: string }
  | { type: 'name'; text: string };

/** npub / nprofile / 64-hex -> a key at once; name@domain (or a bare domain with a dot, "_@" implied) -> NIP-05. */
export function classifyQuery(raw: string): PeopleQuery {
  const q = raw.trim().replace(/^nostr:/i, '');
  if (!q) return { type: 'empty' };
  if (/^[0-9a-fA-F]{64}$/.test(q)) return { type: 'pubkey', pubkey: q.toLowerCase() };
  if (/^(npub|nprofile)1[02-9ac-hj-np-z]+$/i.test(q)) {
    try {
      const d = nip19.decode(q.toLowerCase());
      if (d.type === 'npub') return { type: 'pubkey', pubkey: d.data };
      if (d.type === 'nprofile') return { type: 'pubkey', pubkey: d.data.pubkey };
    } catch {
      /* a broken key: searched as a name */
    }
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q)) return { type: 'nip05', address: q.toLowerCase() };
  return { type: 'name', text: q };
}

/** Relay (NIP-50) search only from this many letters, so one letter doesn't ask the search relays for everyone. */
export const RELAY_SEARCH_MIN = 3;

interface Named {
  displayName?: unknown;
  name?: unknown;
  nip05?: unknown;
}

/** How well `text` matches a profile: 0 = no match, 3 = a name starts with it, 2 = a name holds it, 1 = NIP-05. */
export function nameScore(profile: Named | null | undefined, text: string): number {
  const t = text.trim().toLowerCase();
  if (!t || !profile) return 0;
  const names = [profile.displayName, profile.name]
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.toLowerCase());
  if (names.some((n) => n.startsWith(t))) return 3;
  if (names.some((n) => n.includes(t))) return 2;
  if (typeof profile.nip05 === 'string' && profile.nip05.toLowerCase().includes(t)) return 1;
  return 0;
}

/** The rows that match `text`, best first (stable within a score). */
export function matchByName<T>(
  rows: T[],
  text: string,
  profileOf: (row: T) => Named | null | undefined
): T[] {
  return rows
    .map((row, i) => ({ row, i, s: nameScore(profileOf(row), text) }))
    .filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((r) => r.row);
}
