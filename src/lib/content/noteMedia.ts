// What the note renderer (Shared/RichTextRenderer) and the note cards draw as media. Pure, so test/noteMedia.test.ts
// runs it directly.
import { BLOCKED_TAGS } from '../../utils/blockedUsers.ts';
import { imetaMedia, isImage, isVideo, type Media } from '../paper/sections.ts';

export type LinkKind = 'image' | 'video' | 'audio';

/** Words that keep a link, picture or word out of a rendered note. */
const HIDDEN_WORDS = ['xxx', 'porn'];
export const hasHiddenWord = (text: string) => {
  const lower = text.toLowerCase();
  return HIDDEN_WORDS.some((w) => lower.includes(w));
};

/** A post its author marked sensitive: a content warning or a blocked topic. */
export const isSensitive = (tags: string[][]) =>
  tags.some(
    (t) =>
      t?.[0] === 'content-warning' ||
      (t?.[0] === 't' && typeof t[1] === 'string' && BLOCKED_TAGS.includes(t[1].toLowerCase()))
  );

/** What a bare http(s) link is drawn as, from its extension; null for an ordinary link. */
export function linkKind(url: string): LinkKind | null {
  if (!/^https?:\/\/\S+$/.test(url)) return null;
  if (/\.(jpg|jpeg|png|gif|webp)(\?.*)?$/i.test(url)) return 'image';
  if (/\.(mp4|mov|webm)(\?.*)?$/i.test(url)) return 'video';
  if (/\.mp3([?#].*)?$/i.test(url)) return 'audio';
  return null;
}

/**
 * The imeta pictures and videos (NIP-92, NIP-68) a note's text doesn't already show: a kind 20 picture's text is only
 * its caption. https only, each URL once. A post marked sensitive keeps its attachments out, as on the photo pages,
 * and the text's hidden words apply to an attachment's address and description too.
 */
export function attachedMedia(ev: { content: string; tags: string[][] }) {
  const none: { images: Media[]; videos: Media[] } = { images: [], videos: [] };
  // A repost's embedded JSON is only hash- and signature-checked: a tag can hold anything, so only text ones are read.
  const tags = ev.tags.filter((t) => Array.isArray(t) && t.every((v) => typeof v === 'string'));
  if (!tags.some((t) => t[0] === 'imeta')) return none;
  if (isSensitive(ev.tags)) return none;
  // The renderer splits text on spaces and line breaks; a link counts as shown only when it draws it as media.
  const seen = new Set(ev.content.split(/[ \n]/).filter((w) => linkKind(w)));
  const fresh = imetaMedia(tags).filter(
    (m) => !hasHiddenWord(`${m.url} ${m.alt ?? ''}`) && !seen.has(m.url) && !!seen.add(m.url)
  );
  return { images: fresh.filter(isImage), videos: fresh.filter(isVideo) };
}
