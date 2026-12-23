// Instant repaint: the last events a screen showed, kept in this browser so the next visit paints them on its first
// frame and the relays only top them up (skeleton-then-fill, minus the skeleton). localStorage on purpose: it is read
// synchronously inside a useState initialiser, so a warm visit never shows the spinner; IndexedDB answers a task later.
//
// What is kept is only what relays already sent and the app already verified (every relay event passes
// verifyRelayEvent before a screen sees it), as raw events. Bounded: at most MAX_EVENTS per screen and
// MAX_BYTES per snapshot, MAX_SCREENS snapshots (oldest written goes first). A signed-in screen is stored under the
// account's prefix (accountKey), so sign-out (forgetAccount) removes it with the rest of the account.
// Pure: storage is passed in, so `node --test` runs it.

import type { StorageLike } from '../account/session.ts';

export interface RawEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

/** A display name and picture per author, so bylines repaint with the notes (not as npubs first). */
export interface SnapProfile {
  name?: string;
  display_name?: string;
  picture?: string;
  nip05?: string;
  created_at?: number;
}

export interface Snapshot {
  at: number; // ms, when written
  events: RawEvent[];
  profiles: Record<string, SnapProfile>;
}

export const MAX_EVENTS = 60;
export const MAX_BYTES = 60_000;
/** All snapshots together (chars). localStorage holds ~5M chars per origin and the app's own keys (signer, DM cache
 *  key, session) must always fit: snapshots never take more than this, whatever MAX_SCREENS allows. */
export const TOTAL_BYTES = 1_000_000;
export const MAX_SCREENS = 24;
const PREFIX = 'mns-snap:';
const INDEX = 'mns-snap-index';

/** Storage key for a public screen, or for a signed-in one when `pubkey` is given (wiped at sign-out). */
export function snapKey(screen: string, pubkey?: string | null): string {
  return pubkey ? `mns:${pubkey}:snap:${screen}` : PREFIX + screen;
}

/** Whether a write still waiting may go ahead: not for an account that signed out (or was swapped) meanwhile. */
export function mayKeep(storage: StorageLike, key: string): boolean {
  const account = key.match(/^mns:([0-9a-f]{64}):/)?.[1];
  return !account || storage.getItem('mynostrspace_pubkey') === account;
}

const isRaw = (e: unknown): e is RawEvent => {
  const r = e as RawEvent;
  return (
    !!r &&
    typeof r.id === 'string' &&
    typeof r.pubkey === 'string' &&
    typeof r.created_at === 'number' &&
    typeof r.kind === 'number' &&
    Array.isArray(r.tags) &&
    typeof r.content === 'string' &&
    typeof r.sig === 'string'
  );
};

export function readSnapshot(storage: StorageLike, key: string): Snapshot | null {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const s = JSON.parse(raw) as Snapshot;
    if (!s || !Array.isArray(s.events)) return null;
    return {
      at: typeof s.at === 'number' ? s.at : 0,
      events: s.events.filter(isRaw),
      profiles: s.profiles && typeof s.profiles === 'object' ? s.profiles : {},
    };
  } catch {
    return null; // bad JSON: as if never written
  }
}

/**
 * Keeps `events` (the order given, first MAX_EVENTS) and the profiles of their authors. Drops events from the end until
 * it fits MAX_BYTES. A full storage evicts the oldest snapshots and tries once more; never throws.
 */
export function writeSnapshot(
  storage: StorageLike,
  key: string,
  events: RawEvent[],
  profiles: Record<string, SnapProfile> = {},
  now = Date.now()
): boolean {
  let list = events.filter(isRaw).slice(0, MAX_EVENTS);
  const pick = (evs: RawEvent[]) => {
    const p: Record<string, SnapProfile> = {};
    for (const e of evs) if (profiles[e.pubkey]) p[e.pubkey] = slimProfile(profiles[e.pubkey]);
    return p;
  };
  let body = JSON.stringify({ at: now, events: list, profiles: pick(list) });
  while (body.length > MAX_BYTES && list.length > 1) {
    list = list.slice(0, Math.max(1, Math.floor(list.length * 0.75)));
    body = JSON.stringify({ at: now, events: list, profiles: pick(list) });
  }
  return putBounded(storage, key, body);
}

/**
 * The same store for a screen's derived display items (e.g. photo cards: url, title, author name), when the screen
 * keeps those rather than events. `items` are plain JSON; first MAX_EVENTS, trimmed to MAX_BYTES.
 */
export function writeItems<T>(
  storage: StorageLike,
  key: string,
  items: T[],
  now = Date.now()
): boolean {
  let list = items.slice(0, MAX_EVENTS);
  let body = JSON.stringify({ at: now, items: list });
  while (body.length > MAX_BYTES && list.length > 1) {
    list = list.slice(0, Math.max(1, Math.floor(list.length * 0.75)));
    body = JSON.stringify({ at: now, items: list });
  }
  return putBounded(storage, key, body);
}

/** Items written by writeItems that pass `ok` (anything else in storage is dropped, never trusted). */
export function readItems<T>(storage: StorageLike, key: string, ok: (v: unknown) => v is T): T[] {
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const s = JSON.parse(raw) as { items?: unknown };
    return Array.isArray(s?.items) ? s.items.filter(ok) : [];
  } catch {
    return [];
  }
}

function putBounded(storage: StorageLike, key: string, body: string): boolean {
  if (body.length > MAX_BYTES) return false;
  const index = readIndex(storage).filter((k) => k !== key);
  // Within the total budget: the oldest snapshots go until this one fits.
  let total = index.reduce((n, k) => n + (storage.getItem(k)?.length ?? 0), 0);
  while (index.length > 0 && total + body.length > TOTAL_BYTES) {
    const k = index.shift()!;
    total -= storage.getItem(k)?.length ?? 0;
    storage.removeItem(k);
  }
  index.push(key);
  for (let tries = 0; tries < 2; tries++) {
    try {
      while (index.length > MAX_SCREENS) storage.removeItem(index.shift()!);
      storage.setItem(key, body);
      storage.setItem(INDEX, JSON.stringify(index));
      return true;
    } catch {
      // Quota: drop the oldest half of the other snapshots and try once more.
      const others = index.filter((k) => k !== key);
      for (const k of others.slice(0, Math.ceil(others.length / 2))) {
        storage.removeItem(k);
        index.splice(index.indexOf(k), 1);
      }
    }
  }
  return false;
}

function readIndex(storage: StorageLike): string[] {
  try {
    const v = JSON.parse(storage.getItem(INDEX) ?? '[]');
    return Array.isArray(v) ? v.filter((k) => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

function slimProfile(p: SnapProfile): SnapProfile {
  const s = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  return {
    name: s(p.name, 80),
    display_name: s(p.display_name, 80),
    picture: s(p.picture, 500),
    nip05: s(p.nip05, 120),
    created_at: typeof p.created_at === 'number' ? p.created_at : undefined,
  };
}

/** Sign-out: every snapshot, public screens too (they show what was browsed on this browser while signed in). */
export function forgetSnapshots(storage: StorageLike): void {
  for (const k of readIndex(storage)) storage.removeItem(k);
  const left: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith(PREFIX)) left.push(k);
  }
  for (const k of left) storage.removeItem(k);
  storage.removeItem(INDEX);
}
