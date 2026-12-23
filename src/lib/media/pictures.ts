// Pictures from strangers: which addresses may be loaded, and what happens when one fails to load.
import { isPublicHost } from '../music/songPublish.ts';

/** `raw` when it is an http(s) address on a public host; undefined for anything else (file:, data:, localhost). */
export function webPicture(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const u = new URL(raw.trim());
    return /^https?:$/.test(u.protocol) && isPublicHost(u.hostname) ? raw.trim() : undefined;
  } catch {
    return undefined;
  }
}

type Failed = { currentTarget: HTMLImageElement };

/**
 * An <img> onError handler: shows `fallback` once; when that fails too (or there is none) the picture is hidden, its
 * space kept. Setting the same failing fallback again and again froze /badges.
 */
export const fallbackOnce =
  (fallback?: string) =>
  ({ currentTarget: img }: Failed) => {
    let next: string | undefined;
    try {
      next = fallback && new URL(fallback, img.baseURI).href;
    } catch {
      /* not an address: hide */
    }
    if (next && img.src !== next) {
      img.src = next;
      return;
    }
    img.style.visibility = 'hidden';
    // The same element may be given another picture later.
    img.addEventListener('load', () => (img.style.visibility = ''), { once: true });
  };
