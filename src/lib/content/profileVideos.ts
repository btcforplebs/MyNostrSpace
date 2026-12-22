// The videos a profile's Videos tab lists, and so whether the tab shows at all: one rule for both (the tab used to know
// file links only, and stayed hidden for someone who posts Vimeo, Streamable or YouTube links). Pure, for node --test.

import { hasBlockedKeyword } from '../../utils/blockedUsers.ts';
import { hasHiddenWord, isSensitive } from './noteMedia.ts';

export interface PostedVideo {
  url: string;
  thumb?: string;
}

/** The player page for a YouTube, Vimeo or Streamable link; null for any other link. */
export function videoEmbed(url: string): string | null {
  const yt = url.match(
    /(?:youtube\.com\/(?:watch\?(?:[^\s#]*&)?v=|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]+)/
  );
  if (yt) return `https://www.youtube.com/embed/${yt[1]}`;
  const vimeo = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (vimeo) return `https://player.vimeo.com/video/${vimeo[1]}`;
  const streamable = url.match(/streamable\.com\/(?:e\/)?([a-zA-Z0-9]+)/);
  if (streamable) return `https://streamable.com/e/${streamable[1]}`;
  return null;
}

const isVideoFile = (url: string) => /\.(mp4|mov|webm)([?#].*)?$/i.test(url);

/** The videos one event posts, none for a post marked sensitive or with a word the note cards hide (noteMedia.ts, blockedUsers.ts): a kind 1063 video file, or the video links in a note's text. */
export function profileVideos(ev: {
  kind?: number;
  content: string;
  tags: string[][];
}): PostedVideo[] {
  if (isSensitive(ev.tags) || hasHiddenWord(ev.content) || hasBlockedKeyword(ev.content)) return [];
  if (ev.kind === 1063) {
    const tag = (name: string) => ev.tags.find((t) => t[0] === name)?.[1] ?? '';
    return tag('url') && tag('m').startsWith('video/') && !hasHiddenWord(ev.tags.flat().join(' '))
      ? [{ url: tag('url'), thumb: tag('thumb') }]
      : [];
  }
  return (ev.content.match(/https?:\/\/[^\s]+/g) ?? [])
    .filter((url) => isVideoFile(url) || videoEmbed(url))
    .map((url) => ({ url }));
}
