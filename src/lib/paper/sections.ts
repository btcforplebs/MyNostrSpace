// The Relays page lays one relay out as a newspaper. This file sorts each event into a section by kind and pulls
// out what a story needs (headline, picture, price, date). Pure: plain Nostr events in, no NDK or React, so
// test/paperSections.test.ts runs it directly. The rules follow the app's own pages: recipes are kind 30023 tagged
// zapcooking/nostrcooking (RecipesPage), classifieds are NIP-99 30402 (MarketplacePage), pictures come from imeta
// tags first, then an image link in the text (PhotosPage, VideosPage).
import { BLOCKED_TAGS, hasBlockedKeyword, isBlockedUser } from '../../utils/blockedUsers.ts';

export interface PaperEvent {
  id: string;
  pubkey: string;
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
}

export type SectionId =
  | 'news'
  | 'features'
  | 'classifieds'
  | 'recipes'
  | 'photos'
  | 'video'
  | 'events';

/** Page order, with each section's newspaper name. */
export const SECTIONS: { id: SectionId; title: string }[] = [
  { id: 'news', title: 'Notes & Dispatches' },
  { id: 'features', title: 'Features' },
  { id: 'classifieds', title: 'Classifieds' },
  { id: 'recipes', title: 'Kitchen' },
  { id: 'photos', title: 'Photographs' },
  { id: 'video', title: 'Moving Pictures' },
  { id: 'events', title: 'Calendar' },
];

/** The tags RecipesPage reads recipes by (kind 30023). */
export const RECIPE_TAGS = ['zapcooking', 'nostrcooking'];
export const LONG_FORM = 30023;
export const CLASSIFIED = 30402;
export const PICTURE = 20;
export const VIDEO_KINDS = [21, 22, 34235, 34236];
export const EVENT_KINDS = [31922, 31923];
export const NOTE = 1;

/** Every kind the page asks its relay for. */
export const PAPER_KINDS = [NOTE, LONG_FORM, CLASSIFIED, PICTURE, ...VIDEO_KINDS, ...EVENT_KINDS];

const tag = (ev: Pick<PaperEvent, 'tags'>, name: string) =>
  ev.tags.find((t) => t[0] === name && typeof t[1] === 'string')?.[1];

export interface Media {
  url: string;
  mime?: string;
  alt?: string;
  thumb?: string;
}

/** NIP-92 imeta tags: both the ["imeta", "url x", "m y"] form and the split ["imeta", "url", "x"] form. */
export function imetaMedia(tags: string[][]): Media[] {
  const out: Media[] = [];
  for (const t of tags) {
    if (t[0] !== 'imeta') continue;
    const m: Partial<Media> = {};
    for (let i = 1; i < t.length; i++) {
      const part = t[i] ?? '';
      const sp = part.indexOf(' ');
      const [k, v] = sp > 0 ? [part.slice(0, sp), part.slice(sp + 1)] : [part, t[++i] ?? ''];
      if (k === 'url') m.url = v;
      else if (k === 'm') m.mime = v;
      else if (k === 'alt') m.alt = v;
      else if (k === 'image' || k === 'thumb') m.thumb ??= v;
    }
    if (m.url && isHttps(m.url)) out.push(m as Media);
  }
  return out;
}

const isHttps = (u: string) => /^https:\/\/\S+$/i.test(u);
const IMAGE_LINK = /https:\/\/[^\s]+\.(jpg|jpeg|png|webp|gif)(\?[^\s]*)?/i;
const VIDEO_LINK = /https:\/\/[^\s]+\.(mp4|mov|webm|ogv)(\?[^\s]*)?/i;
const ANY_LINK = /^(https?:\/\/\S+|nostr:\S+)$/i;
const IMAGE_EXT = /\.(jpg|jpeg|png|webp|gif)(\?|$)/i;
const VIDEO_EXT = /\.(mp4|mov|webm|ogv)(\?|$)/i;

export const isImage = (m: Media) => (m.mime ? m.mime.startsWith('image/') : IMAGE_EXT.test(m.url));
export const isVideo = (m: Media) =>
  !m.url.includes('.m3u8') && (m.mime ? m.mime.startsWith('video/') : VIDEO_EXT.test(m.url));

/** The story's picture: an image tag, an imeta image, then an image link in the text. */
export function storyImage(ev: PaperEvent): Media | undefined {
  const fromTag = tag(ev, 'image');
  if (fromTag && isHttps(fromTag)) return { url: fromTag };
  const meta = imetaMedia(ev.tags).find(isImage);
  if (meta) return meta;
  const link = ev.content.match(IMAGE_LINK)?.[0];
  return link ? { url: link } : undefined;
}

/** The story's video (no HLS: the page shows a plain <video>): imeta first, then a video link in the text. */
export function storyVideo(ev: PaperEvent): Media | undefined {
  const meta = imetaMedia(ev.tags).find(isVideo);
  if (meta) return meta;
  const link = ev.content.match(VIDEO_LINK)?.[0];
  return link ? { url: link } : undefined;
}

/** A kind 1 that answers another note (NIP-10): it belongs in a thread, not on the front page. */
export function isReply(ev: PaperEvent): boolean {
  return ev.tags.some((t) => t[0] === 'e' && t[3] !== 'mention');
}

const hidden = (ev: PaperEvent) =>
  isBlockedUser(ev.pubkey) ||
  ev.tags.some((t) => t[0] === 't' && BLOCKED_TAGS.includes((t[1] ?? '').toLowerCase())) ||
  ev.tags.some((t) => t[0] === 'content-warning') ||
  hasBlockedKeyword(ev.content.slice(0, 2000));

/** The section an event is printed in, or null when it isn't printed (unknown kind, reply, blocked, empty). */
export function sectionOf(ev: PaperEvent): SectionId | null {
  if (hidden(ev)) return null;
  switch (ev.kind) {
    case LONG_FORM: {
      const isRecipe = ev.tags.some(
        (t) => t[0] === 't' && RECIPE_TAGS.includes((t[1] ?? '').toLowerCase())
      );
      return isRecipe ? 'recipes' : 'features';
    }
    case CLASSIFIED:
      return 'classifieds';
    case PICTURE:
      return storyImage(ev) ? 'photos' : null;
    case NOTE: {
      if (isReply(ev) || !ev.content.trim()) return null;
      if (imetaMedia(ev.tags).some(isImage) || IMAGE_LINK.test(ev.content)) return 'photos';
      if (storyVideo(ev)) return 'video';
      return looksLikeProse(ev.content) ? 'news' : null;
    }
  }
  if (VIDEO_KINDS.includes(ev.kind)) return storyVideo(ev) ? 'video' : null;
  if (EVENT_KINDS.includes(ev.kind)) return tag(ev, 'start') ? 'events' : null;
  return null;
}

const LINKS = /(https?:\/\/|nostr:)\S+/gi;
const LONG_RUN = 40;

/** Words a reader can read: most of the text isn't runs of 40+ characters with no space (base64 blobs, keys,
 *  ciphertext posted as notes). Links don't count either way. */
export function looksLikeProse(text: string): boolean {
  const words = text.slice(0, 1000).replace(LINKS, ' ').split(/\s+/).filter(Boolean);
  const total = words.reduce((n, w) => n + w.length, 0);
  if (total === 0) return false;
  const runs = words.filter((w) => w.length > LONG_RUN).reduce((n, w) => n + w.length, 0);
  return runs / total < 0.5;
}

/** Text for print: links (not clickable on paper) and leftover blank runs taken out. */
const forPrint = (s: string) =>
  s
    .replace(LINKS, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const HEADLINE_MAX = 110;

/** Cut at a word boundary under `max` characters, with an ellipsis when cut. */
export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:–-]+$/, '') + '…';
}

/** A note as a story: its first line of words is the headline, the rest the body. Lines that are only a link or
 *  a nostr: reference are left out (the picture or video is shown on its own). */
export function noteStory(content: string): { headline: string; body: string } {
  const lines = content
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !ANY_LINK.test(l));
  const first = (lines[0] ?? '').replace(/^#+\s*/, '');
  if (!first) return { headline: '', body: '' };
  const headline = clip(first, HEADLINE_MAX);
  const rest = headline.endsWith('…')
    ? [first.slice(headline.length - 1), ...lines.slice(1)]
    : lines.slice(1);
  const body = forPrint(rest.join('\n'));
  return { headline, body };
}

export interface Article {
  title: string;
  summary: string;
  image?: string;
  identifier: string;
}

export function parseArticle(ev: PaperEvent): Article {
  const title = tag(ev, 'title')?.trim() || noteStory(ev.content).headline || 'Untitled';
  const summary =
    tag(ev, 'summary')?.trim() ||
    forPrint(
      ev.content
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/[#*_>`]/g, '')
    ).slice(0, 600);
  return { title, summary, image: storyImage(ev)?.url, identifier: tag(ev, 'd') ?? '' };
}

export interface Recipe extends Article {
  prepTime?: string;
  cookTime?: string;
  servings?: string;
}

export function parseRecipe(ev: PaperEvent): Recipe {
  return {
    ...parseArticle(ev),
    title: tag(ev, 'title')?.trim() || 'Untitled Recipe',
    prepTime: tag(ev, 'preptime'),
    cookTime: tag(ev, 'cooktime'),
    servings: tag(ev, 'servings'),
  };
}

export interface Classified {
  title: string;
  summary: string;
  price?: string;
  currency?: string;
  location?: string;
  image?: string;
}

/** NIP-99 listing, read like MarketplacePage reads tags: ["price", amount, currency, frequency?]. */
export function parseClassified(ev: PaperEvent): Classified {
  const priceTag = ev.tags.find((t) => t[0] === 'price');
  const amount = priceTag?.[1]?.trim();
  return {
    title: tag(ev, 'title')?.trim() || noteStory(ev.content).headline || 'For sale',
    summary: (tag(ev, 'summary') || ev.content).trim().slice(0, 280),
    price: amount || undefined,
    currency: amount ? (priceTag?.[2] || 'SAT').toUpperCase() : undefined,
    location: tag(ev, 'location')?.trim() || undefined,
    image: storyImage(ev)?.url,
  };
}

export interface CalendarItem {
  title: string;
  /** Start in ms; null when the tag doesn't parse. */
  start: number | null;
  allDay: boolean;
  location?: string;
  summary: string;
  image?: string;
}

/** NIP-52: 31922 has a YYYY-MM-DD start (all day), 31923 a unix-seconds start. */
export function parseCalendar(ev: PaperEvent): CalendarItem {
  const raw = tag(ev, 'start') ?? '';
  const allDay = ev.kind === 31922;
  let start: number | null = null;
  if (allDay) {
    const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) start = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  } else if (/^\d{1,12}$/.test(raw)) {
    start = Number(raw) * 1000;
  }
  return {
    title: tag(ev, 'title')?.trim() || tag(ev, 'name')?.trim() || 'Untitled event',
    start,
    allDay,
    location: tag(ev, 'location')?.trim() || undefined,
    summary: (tag(ev, 'summary') || ev.content).trim().slice(0, 280),
    image: storyImage(ev)?.url,
  };
}

/** One story per addressable event (kind:pubkey:d), one per id otherwise. */
export function storyKey(ev: PaperEvent): string {
  if (ev.kind >= 30000 && ev.kind < 40000) return `${ev.kind}:${ev.pubkey}:${tag(ev, 'd') ?? ''}`;
  return ev.id;
}
