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

/** A stranger's identifier as one path segment. Never throws: encodeURIComponent does on half a surrogate pair, which
 *  a repost's embedded JSON can carry, so that becomes U+FFFD. Anything but a string is ''. */
export function pathSegment(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  try {
    return encodeURIComponent(raw);
  } catch {
    return encodeURIComponent(
      Array.from(raw, (c) => (/^[\ud800-\udfff]$/.test(c) ? '\ufffd' : c)).join('')
    );
  }
}

/** The post's own page: an article's blog page, a stream's live page, and for any other kind its thread page. */
export function addressPath(a: Address, naddr: string): string {
  const page = a.kind === 30023 ? 'blog' : a.kind === 30311 ? 'live' : null;
  // An empty identifier, or one of only dots, can't be a path segment: the thread page takes the naddr as it is.
  if (!page || /^\.*$/.test(a.identifier)) return `/thread/${naddr}`;
  return `/${page}/${a.pubkey}/${pathSegment(a.identifier)}`;
}
