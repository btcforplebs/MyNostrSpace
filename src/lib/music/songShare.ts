// What a Nostr song is shared as (Nostr Vault web-vault readers/song-share.js, #3225): its naddr with up to three
// public relay hints, its MyNostrSpace song page, and a note's text ("Title by Artist", then nostr:naddr).
import { decode, naddrEncode } from 'nostr-tools/nip19';
import { SONG_KINDS } from './songs.ts';

export const MAX_HINTS = 3;

/** `kind:pubkey:d` -> { kind, pubkey, d } for a song address, else null. */
export function songAddress(address: string | null | undefined) {
  const [k, pubkey, ...rest] = String(address ?? '').split(':');
  const kind = Number(k),
    d = rest.join(':');
  return SONG_KINDS.includes(kind) && /^[0-9a-f]{64}$/i.test(pubkey ?? '') && d
    ? { kind, pubkey: pubkey.toLowerCase(), d }
    : null;
}

const publicRelay = (r: string) => {
  try {
    const u = new URL(String(r).trim());
    const h = u.hostname.toLowerCase();
    return (
      u.protocol === 'wss:' &&
      !!h &&
      h.includes('.') &&
      !/^(127\.|10\.|192\.168\.|169\.254\.)/.test(h) &&
      !/\.(local|lan|onion|fips|internal)$/.test(h)
    );
  } catch {
    return false;
  }
};

/** The song's naddr, hinting up to MAX_HINTS public relays once each. null for anything that isn't a song. */
export function songNaddr(address: string, relays: string[] = []): string | null {
  const a = songAddress(address);
  if (!a) return null;
  const seen = new Set<string>(),
    hints: string[] = [];
  for (const r of relays ?? []) {
    const k = String(r).trim().toLowerCase().replace(/\/+$/, '');
    if (!publicRelay(r) || seen.has(k)) continue;
    seen.add(k);
    hints.push(String(r).trim());
    if (hints.length === MAX_HINTS) break;
  }
  return naddrEncode({ kind: a.kind, pubkey: a.pubkey, identifier: a.d, relays: hints });
}

/** An naddr (or nostr:naddr) for a song -> { kind, pubkey, d, relays }, else null. */
export function songFromNaddr(naddr: string | undefined) {
  try {
    const d = decode(String(naddr ?? '').replace(/^nostr:/, ''));
    if (d.type !== 'naddr' || !SONG_KINDS.includes(d.data.kind) || !d.data.identifier) return null;
    return {
      kind: d.data.kind,
      pubkey: d.data.pubkey.toLowerCase(),
      d: d.data.identifier,
      relays: (d.data.relays ?? []).filter(publicRelay),
    };
  } catch {
    return null;
  }
}

/** The song's page here: /music/song/<naddr>. */
export const songPath = (naddr: string) => `/music/song/${naddr}`;

/** "Title by Artist", then nostr:naddr on its own line. */
export function songNoteText({
  title,
  artist,
  naddr,
}: {
  title: string;
  artist?: string | null;
  naddr?: string | null;
}) {
  const name = String(artist ?? '').trim();
  const heading = name ? `${title} by ${name}` : String(title ?? '');
  return naddr ? `${heading}\n\nnostr:${naddr}` : heading;
}
