// Songs posted on Nostr, ported from Nostr Vault web-vault readers/nostr-music.js (Music tab #3222/#3225/#3226):
// kind 36787 (the music-track kind Wavlake, gruuv, sunami, nostria, Amethyst and Nostr Vault write) and zapstr-style
// 31337 with an audio link. Kind 1808 is left out: it is mostly voice notes, not songs. Pure helpers (no NDK/React)
// so `node --test` loads them; the reads are in src/components/Music/nostrSongsRead.ts.
import { parseZapSplits, type ZapSplit } from './zapSplits.ts';

export const SONG_KINDS = [36787, 31337];
const AUDIO_EXT = new Set(['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wav', 'mp4']);

export interface Song {
  id: string;
  kind: number;
  pubkey: string;
  d: string;
  /** kind:pubkey:d */
  address: string;
  createdAt: number;
  title: string;
  artist: string | null;
  album: string | null;
  audioUrl: string;
  /** Other copies of the audio (Blossom mirrors), tried in order when the first won't play. */
  fallbacks: string[];
  art: string | null;
  duration: number | null;
  wavlakeId: string | null;
  isPreview: boolean;
  pageUrl: string | null;
  hashtags: string[];
  trackNumber: number | null;
  discNumber: number | null;
  deleted: boolean;
  /** Who a zap pays instead of the author (NIP-57 zap tags); [] for the author alone. */
  splits: ZapSplit[];
  notes: string;
}

export interface SongEventLike {
  id?: string;
  kind?: number;
  pubkey?: string;
  created_at?: number;
  content?: string;
  tags?: string[][];
}

const webUrl = (raw: unknown): string | null => {
  const s = String(raw ?? '').trim();
  try {
    const u = new URL(s);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname ? s : null;
  } catch {
    return null;
  }
};
const hostOf = (s: string) => {
  try {
    return new URL(s).hostname.toLowerCase();
  } catch {
    return '';
  }
};
const isAudioPath = (s: string) => {
  try {
    return AUDIO_EXT.has((new URL(s).pathname.split('.').pop() ?? '').toLowerCase());
  } catch {
    return false;
  }
};
const imeta = (tag: string[]) =>
  Object.fromEntries(
    tag
      .slice(1)
      .map((p) => [p.slice(0, p.indexOf(' ')), p.slice(p.indexOf(' ') + 1)])
      .filter(([k]) => k)
      .reverse()
  ) as Record<string, string>;

/** Seconds from a `duration` tag: "178", "84.5", or milliseconds ("179775", seen on 31337). */
export function seconds(raw: unknown): number | null {
  const v = Number(String(raw ?? '').trim());
  if (!Number.isFinite(v) || v <= 0) return null;
  const s = v > 36_000 ? v / 1000 : v;
  return s >= 1 ? Math.round(s) : null;
}

/** A track or disc number from "3" or "3/12", else null. */
export function position(raw: unknown): number | null {
  const v = Number.parseInt(
    String(raw ?? '')
      .trim()
      .split('/')[0],
    10
  );
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** "3:07" (or "1:02:03"). */
export function clock(s: number | null | undefined): string {
  if (!s || !Number.isFinite(s) || s < 0) return '';
  const t = Math.round(s);
  const h = Math.floor(t / 3600),
    m = Math.floor((t % 3600) / 60),
    sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** A song, or null for anything that isn't a playable one (no `d`, no title, no http(s) audio link, a reused 31337).
 *  A soft-deleted song (gruuv re-publishes it with a bare ["deleted"] tag) parses with deleted: true, so the newest
 *  version of its address wins over an older live copy on another relay and is then dropped (latestSongs). */
export function parseSong(ev: SongEventLike | null | undefined): Song | null {
  if (!ev || !SONG_KINDS.includes(ev.kind as number)) return null;
  const tags = Array.isArray(ev.tags) ? ev.tags : [];
  const first = (name: string) =>
    tags.find((t) => t?.[0] === name && String(t[1] ?? '').trim())?.[1]?.trim() ?? null;
  const d = first('d');
  if (!d || !ev.id || !ev.pubkey) return null;
  const links: string[] = [];
  const add = (raw: unknown) => {
    const u = webUrl(raw);
    if (u && !links.includes(u)) links.push(u);
  };
  add(first('url'));
  add(first('media'));
  for (const t of tags)
    if (t?.[0] === 'imeta') {
      const f = imeta(t);
      if (f.url && (f.m ? f.m.startsWith('audio/') : isAudioPath(f.url))) add(f.url);
      if (f.url && f.fallback) add(f.fallback);
    }
  for (const t of tags) if (t?.[0] === 'fallback') add(t[1]);
  const audio =
    links.find((u) => isAudioPath(u) || hostOf(u).endsWith('wavlake.com')) ??
    (ev.kind === 36787 ? links[0] : null);
  const title = first('title') ?? first('subject');
  if (!audio || !title) return null;
  const wavlake = first('client') === 'wavlake' || hostOf(audio).endsWith('wavlake.com');
  const preview = first('access_mode') === 'paywall' || audio.includes('preview=true');
  const alt = first('alt'),
    at = alt?.indexOf('https://') ?? -1;
  const pubkey = String(ev.pubkey).toLowerCase();
  return {
    id: ev.id,
    kind: ev.kind as number,
    pubkey,
    d,
    address: `${ev.kind}:${pubkey}:${d}`,
    createdAt: ev.created_at ?? 0,
    title,
    artist: first('artist'),
    album: first('album'),
    audioUrl: audio,
    fallbacks: links.filter((u) => u !== audio),
    art: webUrl(first('image') ?? first('cover') ?? first('thumb')),
    duration: seconds(first('duration')),
    wavlakeId: wavlake ? d.toLowerCase() : null,
    isPreview: preview,
    pageUrl: preview && alt && at >= 0 ? webUrl(alt.slice(at).split(/\s+/)[0]) : null,
    hashtags: tags
      .filter((t) => t?.[0] === 't' && t[1])
      .map((t) => String(t[1]).trim().toLowerCase().replace(/^#/, '')),
    trackNumber: position(first('track_number')),
    discNumber: position(first('disc_number')),
    deleted: tags.some((t) => t?.[0] === 'deleted'),
    splits: parseZapSplits(tags),
    notes: String(ev.content ?? ''),
  };
}

/** The newest version of each address, minus soft-deleted ones, newest first. One author's album stays together, in
 *  disc then track_number order, where its newest song falls (songs without a track number keep newest first). */
export function latestSongs(songs: Song[]): Song[] {
  const by = new Map<string, Song>();
  for (const s of songs) {
    const had = by.get(s.address);
    if (!had || s.createdAt > had.createdAt || (s.createdAt === had.createdAt && s.id < had.id))
      by.set(s.address, s);
  }
  const newest = [...by.values()]
    .filter((s) => !s.deleted)
    .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1));
  const albumKey = (s: Song) =>
    s.album && s.trackNumber ? `${s.pubkey}|${s.album.trim().toLowerCase()}` : null;
  const albums = new Map<string, Song[]>();
  for (const s of newest) {
    const k = albumKey(s);
    if (k) albums.set(k, [...(albums.get(k) ?? []), s]);
  }
  const out: Song[] = [];
  for (const s of newest) {
    const k = albumKey(s);
    if (!k) {
      out.push(s);
      continue;
    }
    const group = albums.get(k);
    if (!group) continue;
    albums.delete(k);
    out.push(
      ...group
        .map((g, i) => [g, i] as const)
        .sort(
          ([a, i], [b, j]) =>
            (a.discNumber ?? 1) - (b.discNumber ?? 1) ||
            (a.trackNumber ?? 0) - (b.trackNumber ?? 0) ||
            i - j
        )
        .map(([g]) => g)
    );
  }
  return out;
}

/** Drops the songs Wavlake's own chart already shows (by track id). */
export const withoutWavlake = (songs: Song[], ids?: Set<string>) =>
  ids?.size ? songs.filter((s) => !s.wavlakeId || !ids.has(s.wavlakeId)) : songs;

/** Out: songs by someone blocked. */
export const visibleSongs = (songs: Song[], blocked?: Set<string>) =>
  blocked?.size ? songs.filter((s) => !blocked.has(s.pubkey)) : songs;

/** Which relays to ask for whose songs: each author on up to `perAuthor` of their own write relays (NIP-65), an
 *  author with no list on `readRelays`, and every author on `ownRelays` (where this app and Nostr Vault publish, so
 *  a stale list can't hide a song). `lists`: Map pubkey -> write relays. -> Map url -> pubkeys (sorted). */
export function musicRelayPlan(
  authors: string[],
  lists: Map<string, string[]>,
  readRelays: string[],
  ownRelays: string[] = [],
  perAuthor = 3
): Map<string, string[]> {
  const key = (u: string) => {
    const s = String(u ?? '')
      .trim()
      .toLowerCase()
      .replace(/\/+$/, '');
    return /^wss:\/\/[^/\s]+/.test(s) ? s : null;
  };
  const out = new Map<string, Set<string>>();
  const urls = new Map<string, string>(); // key -> first spelling
  const put = (url: string, pk: string) => {
    const k = key(url);
    if (!k) return;
    if (!urls.has(k)) urls.set(k, url.trim().replace(/\/+$/, ''));
    const u = urls.get(k)!;
    if (!out.has(u)) out.set(u, new Set());
    out.get(u)!.add(pk);
  };
  const all = [...new Set(authors)];
  for (const pk of all) {
    const listed = (lists.get(pk) ?? []).filter((u) => key(u)).slice(0, perAuthor);
    for (const r of listed.length ? listed : readRelays) put(r, pk);
  }
  for (const r of ownRelays) for (const pk of all) put(r, pk);
  return new Map([...out].map(([u, s]) => [u, [...s].sort()]));
}

export const SONG_PAGE = 500;
const MAX_PAGES = 8;

export type SongQuery = (url: string, filter: Record<string, unknown>) => Promise<SongEventLike[]>;

/** Every song event `filter` matches on `url`, paged back with `until` while a page comes back full and brings new
 *  events (a bulk uploader no longer fills the 500 slots everyone on that relay shares). At most MAX_PAGES. */
export async function pagedSongs(
  url: string,
  filter: Record<string, unknown>,
  query: SongQuery
): Promise<SongEventLike[]> {
  const seen = new Map<string, SongEventLike>();
  let until: number | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const evs = await query(url, {
      ...filter,
      limit: SONG_PAGE,
      ...(until ? { until } : {}),
    }).catch(() => [] as SongEventLike[]);
    let fresh = 0,
      oldest = Infinity;
    for (const e of evs ?? []) {
      if (!e?.id) continue;
      if (!seen.has(e.id)) {
        seen.set(e.id, e);
        fresh++;
      }
      if (Number.isFinite(e.created_at)) oldest = Math.min(oldest, e.created_at as number);
    }
    if ((evs?.length ?? 0) < SONG_PAGE || !fresh || !Number.isFinite(oldest)) break;
    until = oldest;
  }
  return [...seen.values()];
}

const CHUNK = 300;

/** Songs by `authors` (your follows and you), read by musicRelayPlan; follows with nothing on their own relays are
 *  also asked on `fallbackRelay` (gruuv's home relay, where most of their uploads live), for those authors only.
 *  -> newest first */
export async function authorsSongs({
  authors,
  lists,
  readRelays,
  ownRelays,
  fallbackRelay,
  query,
}: {
  authors: string[];
  lists: Map<string, string[]>;
  readRelays: string[];
  ownRelays: string[];
  fallbackRelay?: string;
  query: SongQuery;
}): Promise<Song[]> {
  const who = [...new Set(authors.map((a) => a.toLowerCase()))];
  if (!who.length) return [];
  const plan = musicRelayPlan(who, lists, readRelays, ownRelays);
  const mine = new Set(who);
  const ask = async (url: string, pks: string[]) => {
    const asks: Promise<SongEventLike[]>[] = [];
    for (let i = 0; i < pks.length; i += CHUNK)
      asks.push(pagedSongs(url, { kinds: SONG_KINDS, authors: pks.slice(i, i + CHUNK) }, query));
    return (await Promise.all(asks)).flat().filter((e) => mine.has(String(e?.pubkey)));
  };
  const evs = (await Promise.all([...plan].map(([url, pks]) => ask(url, pks)))).flat();
  const found = new Set(evs.map((e) => e.pubkey));
  const missing = who.filter((pk) => !found.has(pk));
  if (fallbackRelay && missing.length && !plan.has(fallbackRelay))
    evs.push(...(await ask(fallbackRelay, missing)));
  return latestSongs(evs.map(parseSong).filter((s): s is Song => !!s));
}
