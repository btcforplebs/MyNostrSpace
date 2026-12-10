// Reads for Nostr songs (lib/music/songs.ts): follows' and own songs from each author's own write relays plus our
// music relays (relays.json `music`), the newest songs on those relays, one person's songs, and one song by address.
// One relay per ask (NDKRelaySet), each closed on EOSE or after MAX_WAIT_MS.
import type NDK from '@nostr-dev-kit/ndk';
import {
  NDKRelaySet,
  NDKSubscriptionCacheUsage,
  type NDKFilter,
  type NDKSubscription,
} from '@nostr-dev-kit/ndk';
import { RELAY_CONFIG, filterRelays } from '../../utils/relay';
import { fetchEventsSettled } from '../../lib/relays/fetchSettled';
import { newestRelayLists } from '../../lib/requests/outboxLookups';
import {
  SONG_KINDS,
  authorsSongs,
  latestSongs,
  parseSong,
  type Song,
  type SongEventLike,
} from '../../lib/music/songs';

const MAX_WAIT_MS = 8000;

/** Where this app and Nostr Vault publish songs. */
export const MUSIC_RELAYS: string[] = filterRelays(RELAY_CONFIG.music);
/** gruuv's home relay: asked only for follows with no songs on their own relays. */
export const MUSIC_FALLBACK_RELAY: string = RELAY_CONFIG.musicFallback;

const rawOf = (e: { rawEvent: () => unknown }) => e.rawEvent() as SongEventLike;

/** Every event `filter` matches on these relays, closed on EOSE or after MAX_WAIT_MS. */
export function querySongsOn(
  ndk: NDK,
  urls: string[],
  filter: NDKFilter,
  maxWait = MAX_WAIT_MS
): Promise<SongEventLike[]> {
  const relays = filterRelays(urls);
  if (!relays.length) return Promise.resolve([]);
  return new Promise((resolve) => {
    const got = new Map<string, SongEventLike>();
    // One subscription per relay, so each one's EOSE is that relay's (NDK's own EOSE on a multi-relay subscription
    // fires once half the relays answered, which left songs on slower relays out).
    let open = relays.length;
    let settled = false;
    const subs: NDKSubscription[] = [];
    for (const url of relays) {
      const sub = ndk.subscribe(
        filter,
        {
          closeOnEose: true,
          groupable: false,
          cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
          relaySet: NDKRelaySet.fromRelayUrls([url], ndk),
        },
        false
      );
      subs.push(sub);
      let answered = false;
      const answer = () => {
        if (answered) return;
        answered = true;
        if (--open <= 0) done();
      };
      sub.on('event', (e) => {
        if (e.id) got.set(e.id, rawOf(e));
      });
      sub.on('eose', answer);
      sub.on('close', answer);
    }
    function done() {
      if (settled) return;
      settled = true;
      clearTimeout(cap);
      for (const sub of subs) sub.stop();
      resolve([...got.values()]);
    }
    const cap = setTimeout(done, maxWait);
    // Started only once every handler is on, so a quick answer can't finish before the others are listening.
    if (!settled) for (const sub of subs) sub.start();
  });
}

/** Each author's NIP-65 write relays (index relays + read relays), as songs.ts musicRelayPlan wants them. */
export async function authorWriteRelays(
  ndk: NDK,
  authors: string[],
  readRelays: string[]
): Promise<Map<string, string[]>> {
  if (!authors.length) return new Map();
  const relays = filterRelays([...RELAY_CONFIG.outbox, ...readRelays]);
  const evs = await fetchEventsSettled(
    ndk,
    { kinds: [10002], authors },
    { maxWait: 5000 },
    NDKRelaySet.fromRelayUrls(relays, ndk)
  ).catch(() => new Set());
  const lists = newestRelayLists(
    [...evs].map((e) => rawOf(e as { rawEvent: () => unknown }) as never)
  );
  return new Map([...lists].map(([pk, r]) => [pk, filterRelays(r.write)]));
}

const held = new Map<string, { at: number; songs: Promise<Song[]> }>();
const HOLD_MS = 10 * 60 * 1000;

/** Your follows' songs and your own, held for ten minutes per account and follow set. */
export function followsSongs(
  ndk: NDK,
  { follows, me, readRelays }: { follows: string[]; me: string; readRelays: string[] }
): Promise<Song[]> {
  const authors = [...new Set([...follows, me].map((p) => p.toLowerCase()))];
  const key = `${me}|${authors.length}|${authors[0] ?? ''}`;
  const had = held.get(key);
  if (had && Date.now() - had.at < HOLD_MS) return had.songs;
  const songs = authorWriteRelays(ndk, authors, readRelays)
    .then((lists) =>
      authorsSongs({
        authors,
        lists,
        readRelays: filterRelays(readRelays),
        ownRelays: MUSIC_RELAYS,
        fallbackRelay: MUSIC_FALLBACK_RELAY,
        query: (url, f) => querySongsOn(ndk, [url], f as NDKFilter),
      })
    )
    .catch(() => [] as Song[]);
  held.set(key, { at: Date.now(), songs });
  return songs;
}

/** A song you just published goes in at once (the next visit reads again). */
export function holdPublished(me: string, song: Song) {
  for (const [k, v] of held)
    if (k.startsWith(`${me}|`))
      held.set(k, { ...v, songs: v.songs.then((s) => latestSongs([song, ...s])) });
}

/** The newest songs on our music relays (anyone's), for the page signed out and the "New on Nostr" row. */
export async function newestSongs(ndk: NDK, limit = 60): Promise<Song[]> {
  const evs = await querySongsOn(ndk, MUSIC_RELAYS, { kinds: SONG_KINDS, limit });
  return latestSongs(evs.map(parseSong).filter((s): s is Song => !!s));
}

/** One person's songs (profile Music tab): their write relays, our music relays and your read relays. */
export async function personSongs(ndk: NDK, pubkey: string, readRelays: string[]): Promise<Song[]> {
  const pk = pubkey.toLowerCase();
  const lists = await authorWriteRelays(ndk, [pk], readRelays);
  const urls = [...(lists.get(pk) ?? []).slice(0, 4), ...MUSIC_RELAYS, ...readRelays.slice(0, 4)];
  const evs = await querySongsOn(ndk, [...new Set(urls)], {
    kinds: SONG_KINDS,
    authors: [pk],
    limit: 200,
  });
  return latestSongs(
    evs
      .filter((e) => e.pubkey === pk)
      .map(parseSong)
      .filter((s): s is Song => !!s)
  );
}

/** One song by address, from its naddr hints, the author's write relays and our music relays. */
export async function songByAddress(
  ndk: NDK,
  a: { kind: number; pubkey: string; d: string; relays: string[] },
  readRelays: string[]
): Promise<Song | null> {
  const lists = await authorWriteRelays(ndk, [a.pubkey], readRelays);
  const urls = [...a.relays, ...(lists.get(a.pubkey) ?? []).slice(0, 4), ...MUSIC_RELAYS];
  const evs = await querySongsOn(ndk, [...new Set(urls)], {
    kinds: [a.kind],
    authors: [a.pubkey],
    '#d': [a.d],
  });
  const songs = latestSongs(
    evs
      .filter((e) => e.pubkey === a.pubkey)
      .map(parseSong)
      .filter((s): s is Song => !!s && s.d === a.d)
  );
  return songs[0] ?? null;
}
