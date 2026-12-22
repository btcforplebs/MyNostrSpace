// Where a nostr:naddr opens here. Pure, so test/addressLink.test.ts runs it directly.
import { decode } from 'nostr-tools/nip19';

export interface Address {
  kind: number;
  pubkey: string;
  identifier: string;
  relays: string[];
}

/** An naddr (or nostr:naddr) as an address, else null. */
export function addressFromNaddr(naddr: string | undefined): Address | null {
  try {
    const d = decode(String(naddr ?? '').replace(/^nostr:/i, ''));
    if (d.type !== 'naddr') return null;
    const { kind, pubkey, identifier, relays } = d.data;
    return { kind, pubkey: pubkey.toLowerCase(), identifier, relays: relays ?? [] };
  } catch {
    return null;
  }
}

/** The post's own page: an article's blog page, a stream's live page, and for any other kind its thread page. */
export function addressPath(a: Address, naddr: string): string {
  const page = a.kind === 30023 ? 'blog' : a.kind === 30311 ? 'live' : null;
  // An empty identifier, or one of only dots, can't be a path segment: the thread page takes the naddr as it is.
  if (!page || /^\.*$/.test(a.identifier)) return `/thread/${naddr}`;
  return `/${page}/${a.pubkey}/${encodeURIComponent(a.identifier)}`;
}
