// Big author lists split into several filters of one REQ: relays cap a filter's size (strfry 1 MB a message,
// many relays 1,000 authors or fewer), and one filter of 2,000 hex keys is 130 KB. AUTHOR_CHUNK as Nostr Vault.
import type { NDKFilter } from '@nostr-dev-kit/ndk';

export const AUTHOR_CHUNK = 250;

export function chunk<T>(xs: T[], size: number): T[][] {
  if (size <= 0) throw new Error('chunk size must be positive');
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

/** `base` once per chunk of `authors` (duplicates dropped). No authors -> no filter. */
export function authorFilters(
  base: NDKFilter,
  authors: string[],
  size = AUTHOR_CHUNK
): NDKFilter[] {
  return chunk([...new Set(authors)], size).map((a) => ({ ...base, authors: a }));
}

/** The kinds the home feed shows: one definition for the live subscription and its paging. */
export const FEED_KINDS = [1, 6];

/** A feed event that goes to Replies instead: a kind 1 that answers or quotes another note. */
export const isFeedReply = (e: { kind?: number; tags: string[][] }) =>
  e.kind === 1 && e.tags.some((t) => t[0] === 'e');
