// The save rule for the account's own addressable events that a page edits as a whole: the Top 8 (kind 30000
// d=top8), the extended profile details (kind 30001 d=mynostrspace_v1) and the page design CSS (kind 30078
// d=mynostrspace_layout, Customize Design). A save replaces the whole event, so it
// may only be built on the copy the page loaded, and only when that is still the newest copy on the relays (the
// same read rule as kind 0 and the lists, listSafety.ts readRefusal). Pure functions only (tested with node --test).
import {
  listName,
  readRefusal,
  type ListEvent,
  type ListRead,
  type Refusal,
} from './listSafety.ts';

export const TOP8_KIND = 30000;
export const TOP8_D = 'top8';
export const EXTENDED_KIND = 30001;
export const EXTENDED_D = 'mynostrspace_v1';
export const LAYOUT_KIND = 30078;
export const LAYOUT_D = 'mynostrspace_layout';

/** The account's Blossom media servers (BUD-03): replaceable without a `d`, saved whole by Settings. */
export const MEDIA_SERVERS_KIND = 10063;

/** The copy a page loaded, or null when the page loaded "you have none". Its date tells a newer copy on the relays
 *  from an older one, which is all they offer while the relay holding the newest is down. */
export type Loaded = Pick<ListEvent, 'id' | 'created_at'> | null;

/** An event as `Loaded` (NDK types its date as optional; one without a date counts as the oldest). */
export const loadedFrom = (e: { id: string; created_at?: number } | null | undefined): Loaded =>
  e ? { id: e.id, created_at: e.created_at ?? 0 } : null;

/** Whether `a` replaces `b` on a relay: the later one, or on a tie the lower id (NIP-01). */
export const replaces = (a: Pick<ListEvent, 'id' | 'created_at'>, b: typeof a) =>
  a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id);

/**
 * Why this save may not be signed, or null if it may. `loaded` is what the page's form was filled from; undefined
 * means the page never finished loading (always refused: an empty form would replace the real copy).
 */
export function addressableRefusal(
  kind: number,
  read: ListRead,
  loaded: Loaded | undefined
): Refusal | null {
  const name = listName(kind);
  if (loaded === undefined)
    return {
      code: 'notLoaded',
      text: `Your ${name} had not loaded when you saved, so saving would have replaced it. Nothing was changed. Try again once it has loaded.`,
    };
  const r = readRefusal(kind, read);
  if (r) return r;
  if ((read.base?.id ?? null) === (loaded?.id ?? null)) return null;
  if (loaded === null)
    return {
      code: 'notLoaded',
      text: `Your ${name} had not loaded when you saved, so saving would have replaced it. It has been reloaded; make your change again. Nothing was changed.`,
    };
  // Only an older copy, or none: the relay with the one the page loaded isn't answering. Never build on that.
  if (!read.base || !replaces(read.base, loaded))
    return {
      code: 'older',
      text: `A relay is missing: the ones that answered don't have your newest ${name}, only ${read.base ? 'an older one' : 'none'}. Nothing was changed, and your edits are still here. Try again when it's back.`,
    };
  return {
    code: 'changed',
    text: `Your ${name} changed in another app since this page loaded. It has been reloaded; make your change again. Nothing was changed.`,
  };
}

/** The Top 8's people from its `p` tags: valid hex keys, each once, at most 8, in order. */
export function top8People(tags: string[][] | undefined): string[] {
  const out: string[] = [];
  for (const t of tags ?? []) {
    if (t[0] !== 'p' || !/^[0-9a-f]{64}$/.test(t[1] ?? '') || out.includes(t[1])) continue;
    out.push(t[1]);
    if (out.length === 8) break;
  }
  return out;
}

/** The servers a kind 10063 names, in order, each once, exactly as written. */
export function mediaServersOf(tags: string[][] | undefined): string[] {
  const urls = (tags ?? []).filter((t) => t[0] === 'server' && t[1]?.trim()).map((t) => t[1]);
  return [...new Set(urls)];
}

/** The new kind 10063's tags: the base's other tags kept, then one `server` tag for each of `servers`. */
export function mediaServerTags(
  base: Pick<ListEvent, 'tags'> | undefined,
  servers: string[]
): string[][] {
  const kept = (base?.tags ?? []).filter((t) => t[0] !== 'server').map((t) => [...t]);
  return [...kept, ...[...new Set(servers)].map((s) => ['server', s])];
}

/**
 * The new Top 8's tags: the base's other tags kept (a title or anything another app added), its `p` tags replaced
 * by `people` in order, one `client` tag.
 */
export function top8Tags(base: Pick<ListEvent, 'tags'> | undefined, people: string[]): string[][] {
  const kept = (base?.tags ?? []).filter((t) => t[0] !== 'p' && t[0] !== 'd' && t[0] !== 'client');
  return [
    ['d', TOP8_D],
    ...kept.map((t) => [...t]),
    ['client', 'MyNostrSpace'],
    ...people.map((pk) => ['p', pk]),
  ];
}

/** The extended details object from a kind 30001 content, or {} when it isn't a JSON object. */
export function parseExtended(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The new content: the base's keys kept (ones this form doesn't know too), the form's keys on top. */
export function extendedContent(raw: string | undefined, form: Record<string, unknown>): string {
  return JSON.stringify({ ...parseExtended(raw), ...form });
}

/** `list` with item `i` moved by `delta` places (clamped); the same array when it can't move. */
export function moveItem<T>(list: T[], i: number, delta: number): T[] {
  const j = Math.max(0, Math.min(list.length - 1, i + delta));
  if (i < 0 || i >= list.length || i === j) return list;
  const out = [...list];
  const [it] = out.splice(i, 1);
  out.splice(j, 0, it);
  return out;
}

/** Deep-equal for the JSON-shaped form data (key order ignored). */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object).filter(
    (k) => (a as Record<string, unknown>)[k] !== undefined
  );
  const kb = Object.keys(b as object).filter(
    (k) => (b as Record<string, unknown>)[k] !== undefined
  );
  if (ka.length !== kb.length) return false;
  return ka.every((k) =>
    sameData((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])
  );
}

/** Why this page design may not be saved, or null: blank CSS is never published (it would wipe the saved one). */
export function layoutRefusal(css: string): Refusal | null {
  if (css.trim()) return null;
  return {
    code: 'empty',
    text: 'Your page design is empty, so saving would have wiped your saved one. Nothing was changed. Pick a theme (Classic MySpace is the default) instead.',
  };
}

/** The new page design's tags: the base's other tags kept, then one each of d, t=css, alt and client. */
export function layoutTags(base: Pick<ListEvent, 'tags'> | undefined): string[][] {
  const mine = new Set(['d', 't', 'alt', 'client']);
  const kept = (base?.tags ?? []).filter((t) => !mine.has(t[0]));
  return [
    ['d', LAYOUT_D],
    ...kept.map((t) => [...t]),
    ['t', 'css'],
    ['alt', 'MyNostrSpace Custom Layout'],
    ['client', 'MyNostrSpace'],
  ];
}
