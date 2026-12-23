// The videos a profile's Videos tab lists, and so whether the tab shows at all: one rule for both (the tab used to know
// file links only, and stayed hidden for someone who posts Vimeo, Streamable or YouTube links). Pure, for node --test.

import { hasBlockedKeyword } from '../../utils/blockedUsers.ts';
import { hasHiddenWord, isSensitive } from './noteMedia.ts';

export interface PostedVideo {
  url: string;
  thumb?: string;
}

/** Streamable's own pages: not videos, though they look like one. */
const STREAMABLE_PAGES =
  /^(about|account|blog|business|careers|contact|documentation|features|help|login|pricing|privacy|settings|signup|terms|upload)$/i;

/** The player page for a YouTube, Vimeo or Streamable link; null for any other link. */
export function videoEmbed(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music|player)\./, '');
  const [first = '', second = ''] = u.pathname.split('/').filter(Boolean);
  // What follows an id in running text ("...a_B-1).") isn't part of it.
  const id = (s: string | null) => s?.match(/^[\w-]+/)?.[0];
  if (host === 'youtube.com' || host === 'youtu.be') {
    const video =
      host === 'youtu.be'
        ? id(first)
        : first === 'watch'
          ? id(u.searchParams.get('v'))
          : /^(shorts|live|embed)$/.test(first) && id(second);
    return video ? `https://www.youtube.com/embed/${video}` : null;
  }
  if (host === 'vimeo.com') {
    const [video, key] =
      first === 'video'
        ? [second, u.searchParams.get('h')]
        : [first, second || u.searchParams.get('h')];
    if (!/^\d+/.test(video)) return null;
    // An unlisted video opens only with its key (vimeo.com/<id>/<key>).
    const h = /^[0-9a-f]+$/i.test(key ?? '') ? `?h=${key}` : '';
    return `https://player.vimeo.com/video/${parseInt(video, 10)}${h}`;
  }
  if (host === 'streamable.com') {
    const video = (/^[eos]$/.test(first) && second ? second : first).match(/^[a-z0-9]+/i)?.[0];
    return video && !STREAMABLE_PAGES.test(video) ? `https://streamable.com/e/${video}` : null;
  }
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
