// Publishing a song from the web (Nostr Vault web-vault net/audio-publish.js + screens/song/song-publish.js, #3228):
// the audio is hashed once, uploaded (BUD-02, BUD-06 pre-check) to the first public server on the owner's media list
// that takes it, then every other server is asked to `PUT /mirror` it (BUD-04) from that link, or gets the file
// itself where it doesn't mirror. One 24242 authorisation, scoped to the file's hash. Then a kind 36787 under the
// owner's own key, with the tags the Music page reads (songs.ts parseSong). Pure: signing and fetch are passed in.
import {
  authHeader,
  precheckAllows,
  refusal,
  serverUrl,
  uploadAuthTemplate,
} from '../media/blossomRules.ts';
import { withoutLocation } from '../media/mediaPrivacy.ts';
import { splitsFromDraft, zapSplitTags, type ZapSplit } from './zapSplits.ts';

export const SONG_KIND = 36787;

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/mp4',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/opus',
  wav: 'audio/wav',
  flac: 'audio/flac',
};

/** The audio MIME type for a file name, or null when it isn't one we publish. */
export function audioMime(name: string | null | undefined): string | null {
  const ext = (
    String(name ?? '')
      .split('.')
      .pop() ?? ''
  ).toLowerCase();
  return MIME[ext] ?? null;
}

/** A host anyone on the internet can reach: not loopback, LAN, link-local, CGNAT, .local, .onion or the like. */
export function isPublicHost(host: string | null | undefined): boolean {
  const h = String(host ?? '').toLowerCase();
  if (!h || h === 'localhost' || h.includes(':') || h.startsWith('[')) return false;
  if (
    ['.local', '.fips', '.lan', '.internal', '.home.arpa', '.localhost', '.onion'].some((s) =>
      h.endsWith(s)
    )
  )
    return false;
  const ip = h.split('.');
  if (ip.length === 4 && ip.every((p) => /^\d+$/.test(p))) {
    const [a, b] = ip.map(Number);
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 192 && b === 168))
      return false;
    if ((a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127)) return false;
    return true;
  }
  return h.includes('.');
}

/** Servers to publish to, in the owner's order, once each: https with a public host. */
export function publicServers(servers: string[] | undefined): string[] {
  const out: string[] = [];
  for (const s of servers ?? []) {
    const u = serverUrl(s);
    if (!u || out.includes(u)) continue;
    try {
      if (isPublicHost(new URL(u).hostname)) out.push(u);
    } catch {
      /* skip */
    }
  }
  return out;
}

export type RowState = 'waiting' | 'sending' | 'done' | 'failed';
export interface ServerRow {
  state: RowState;
  url?: string;
  reason?: string;
}
export interface PublishedAudio {
  urls: string[];
  mime: string;
  sha256: string;
  size: number;
  duration: number | null;
  order: string[];
  rows: Record<string, ServerRow>;
}

export interface SignedLike {
  pubkey: string;
  tags: string[][];
  [k: string]: unknown;
}

// A `PUT /mirror` answer that means "this server doesn't mirror": the file goes up again from here instead.
const NO_MIRROR = new Set([404, 405, 501]);

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export const sha256Hex = async (bytes: Uint8Array<ArrayBuffer>) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

/** A BUD-02 blob descriptor's link when it names our hash and is a public https link, else the reason it isn't. */
async function hosted(res: Response, sha256: string, size: number) {
  if (!res?.ok) return { reason: refusal(res, size) };
  const d = (await res.json().catch(() => null)) as { sha256?: string; url?: string } | null;
  if (d?.sha256 !== sha256)
    return { reason: d?.sha256 ? 'sent back a different file' : "didn't confirm the file's hash" };
  const url = typeof d?.url === 'string' ? serverUrl(d.url, { keepPath: true }) : null;
  if (!url || !publicServers([new URL(url).origin]).length)
    return { reason: 'no public link in its answer' };
  if (!url.includes(sha256)) return { reason: "its link doesn't name the file's hash" };
  return { url };
}

/**
 * Sends one audio file to every public server in `servers`. `onRows` follows each server's row.
 * Throws when the file isn't audio, no server is public, the signer signed something else, or no server took it.
 */
export async function publishAudio(
  file: { name: string; type?: string; arrayBuffer: () => Promise<ArrayBuffer> },
  {
    servers,
    owner,
    sign,
    fetch = (u, o) => globalThis.fetch(u, o),
    duration,
    onRows,
    signal,
  }: {
    servers: string[];
    owner: string;
    sign: (template: ReturnType<typeof uploadAuthTemplate>) => Promise<SignedLike>;
    fetch?: (url: string, init?: RequestInit) => Promise<Response>;
    duration?: number | null;
    onRows?: (r: { order: string[]; rows: Record<string, ServerRow> }) => void;
    signal?: AbortSignal;
  }
): Promise<PublishedAudio> {
  const mime = (file?.type?.startsWith('audio/') ? file.type : null) ?? audioMime(file?.name);
  if (!mime)
    throw new Error("That isn't an audio file we can publish (mp3, m4a, ogg, opus, wav or flac).");
  const order = publicServers(servers);
  if (!order.length) throw new Error('None of your media servers is a public https server.');
  const bytes = withoutLocation(
    new Uint8Array(await file.arrayBuffer())
  ) as Uint8Array<ArrayBuffer>;
  const sha256 = await sha256Hex(bytes);
  const size = bytes.length;
  const rows: Record<string, ServerRow> = Object.fromEntries(
    order.map((s) => [s, { state: 'waiting' as RowState }])
  );
  const set = (server: string, row: ServerRow) => {
    rows[server] = row;
    onRows?.({ order, rows: { ...rows } });
  };
  const stopped = () => {
    if (signal?.aborted) throw Object.assign(new Error('Stopped'), { name: 'AbortError' });
  };
  stopped();
  const template = uploadAuthTemplate(sha256);
  const signed = await sign(template);
  if (
    String(signed?.pubkey).toLowerCase() !== String(owner).toLowerCase() ||
    !signed.tags?.some((t) => t[0] === 'x' && t[1] === sha256)
  )
    throw new Error('Your signer signed something else, so nothing was uploaded.');
  const auth = authHeader(signed);

  const upload = async (server: string) => {
    try {
      const head = await fetch(`${server}/upload`, {
        method: 'HEAD',
        signal,
        headers: {
          Authorization: auth,
          'X-SHA-256': sha256,
          'X-Content-Length': String(size),
          'X-Content-Type': mime,
        },
      });
      if (!precheckAllows(head.status)) return { reason: refusal(head, size) };
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
      /* a pre-check that can't run (CORS, network) lets the upload say */
    }
    return hosted(
      await fetch(`${server}/upload`, {
        method: 'PUT',
        signal,
        headers: { Authorization: auth, 'Content-Type': mime },
        body: bytes,
      }),
      sha256,
      size
    );
  };
  const tryOne = async (
    server: string,
    step: (s: string) => Promise<{ url?: string; reason?: string }>
  ) => {
    set(server, { state: 'sending' });
    try {
      const r = await step(server);
      set(server, r.url ? { state: 'done', url: r.url } : { state: 'failed', reason: r.reason });
      return r.url ?? null;
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
      set(server, { state: 'failed', reason: String((e as Error)?.message ?? e) });
      return null;
    }
  };

  let first: string | null = null;
  for (const server of order) {
    stopped();
    first = await tryOne(server, upload);
    if (first) break;
  }
  if (!first)
    throw new Error(
      `No media server took it. ${order.map((s) => `${hostOf(s)}: ${rows[s].reason}`).join(' · ')}`
    );

  const from = first;
  const mirror = async (server: string) => {
    let res: Response;
    try {
      res = await fetch(`${server}/mirror`, {
        method: 'PUT',
        signal,
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: from }),
      });
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
      return upload(server);
    }
    if (NO_MIRROR.has(res?.status)) return upload(server);
    return hosted(res, sha256, size);
  };
  await Promise.all(order.filter((s) => rows[s].state === 'waiting').map((s) => tryOne(s, mirror)));
  const urls = order
    .map((s) => rows[s])
    .filter((r) => r.state === 'done' && r.url)
    .map((r) => r.url!);
  return { urls, mime, sha256, size, duration: duration ?? null, order, rows: { ...rows } };
}

/** NIP-92 imeta for a published file, with one `fallback` per mirror. */
export function audioImeta(a: PublishedAudio): string[] | null {
  const [primary, ...rest] = a?.urls ?? [];
  if (!primary) return null;
  const t = ['imeta', `url ${primary}`, `m ${a.mime}`, `x ${a.sha256}`, `size ${a.size}`];
  if (a.duration && a.duration > 0) t.push(`duration ${a.duration}`);
  for (const f of rest) t.push(`fallback ${f}`);
  return t;
}

// ---- The form ----

export interface SongForm {
  title: string;
  artist: string;
  album: string;
  track: string;
  genre: string;
  notes: string;
  art: string;
  splits: ZapSplit[];
}
export const EMPTY_SONG: SongForm = {
  title: '',
  artist: '',
  album: '',
  track: '',
  genre: '',
  notes: '',
  art: '',
  splits: [],
};

/** A file name as a title: no extension, _ and - as spaces. */
export const titleFromFile = (name: string) =>
  String(name ?? '')
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** "3" -> 3; "" -> null; anything else -> NaN (the form says so). */
export function trackNumber(raw: string): number | null {
  const t = String(raw ?? '').trim();
  if (!t) return null;
  return /^\d+$/.test(t) && Number(t) > 0 ? Number(t) : NaN;
}

/** Why Publish is off, or null. */
export function songProblem(form: SongForm, upload: { state: string }): string | null {
  if (upload?.state !== 'done')
    return upload?.state === 'sending' ? 'Wait for the upload to finish.' : 'Choose an audio file.';
  if (!form.title.trim()) return 'Give the song a title.';
  if (Number.isNaN(trackNumber(form.track))) return 'The track number is a whole number from 1.';
  return null;
}

/** The split editor's Add: the person `entry` names (npub, nostr:npub or hex), at weight 1. Adding the first person
 *  adds you too, so you keep a share unless you take yourself out. */
export function addSplit(
  splits: ZapSplit[],
  entry: string,
  owner: string
): { splits: ZapSplit[]; error: string | null } {
  const {
    splits: [one],
    error,
  } = splitsFromDraft([{ who: entry, weight: '1' }]);
  if (error || !one) return { splits, error: error ?? "That isn't an npub." };
  if (splits.some((s) => s.pubkey === one.pubkey))
    return { splits, error: 'Already in the split.' };
  const me = String(owner ?? '').toLowerCase();
  const start =
    !splits.length && me && one.pubkey !== me ? [{ pubkey: me, relay: null, weight: 1 }] : [];
  return { splits: [...splits, ...start, one], error: null };
}

/** A row's weight, kept to whole numbers 1 to 100. */
export const clampWeight = (v: unknown) => Math.min(100, Math.max(1, Math.round(Number(v) || 1)));

/** Each row's share, whole percent. */
export function splitPercent(split: ZapSplit, splits: ZapSplit[]): number {
  const sum = splits.reduce((n, s) => n + s.weight, 0);
  return sum > 0 ? Math.round((100 * split.weight) / sum) : 0;
}

/** The unsigned kind 36787. A split that is only you is no split (zap tags left out). */
export function songTemplate(
  form: SongForm,
  audio: PublishedAudio,
  owner: string,
  {
    d = crypto.randomUUID().toLowerCase(),
    splitRelay,
    at = Math.floor(Date.now() / 1000),
  } = {} as {
    d?: string;
    splitRelay: string;
    at?: number;
  }
) {
  const me = String(owner ?? '').toLowerCase();
  const splits = form.splits.length === 1 && form.splits[0].pubkey === me ? [] : form.splits;
  const [url, ...fallbacks] = audio.urls;
  const title = form.title.trim(),
    artist = form.artist.trim(),
    album = form.album.trim();
  const tags: string[][] = [
    ['d', d],
    ['title', title],
  ];
  if (artist) tags.push(['artist', artist]);
  if (album) tags.push(['album', album]);
  if (form.art) tags.push(['image', form.art]);
  if (url) tags.push(['url', url]);
  const im = audioImeta(audio);
  if (im) tags.push(im);
  for (const f of fallbacks) tags.push(['fallback', f]);
  if (audio.duration && audio.duration > 0) tags.push(['duration', String(audio.duration)]);
  const n = trackNumber(form.track);
  if (n && Number.isInteger(n)) tags.push(['track_number', String(n)]);
  if (form.genre.trim()) tags.push(['t', form.genre.trim().toLowerCase()]);
  tags.push(...zapSplitTags(splits, splitRelay));
  tags.push(['alt', `Song: ${title}${artist ? ` by ${artist}` : ''}`]);
  return { kind: SONG_KIND, created_at: at, content: form.notes ?? '', tags };
}
