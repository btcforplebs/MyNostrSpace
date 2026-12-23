// Screen snapshots (screenSnapshot.ts) as NDK events: read on a screen's first render, written (debounced) as its list
// changes. The snapshot is a first frame only; every screen still asks its relays and replaces it with the answer.
import NDK, { NDKEvent, type NostrEvent } from '@nostr-dev-kit/ndk';
import {
  mayKeep,
  readItems,
  readSnapshot,
  snapKey,
  writeItems,
  writeSnapshot,
  type RawEvent,
  type SnapProfile,
} from './screenSnapshot.ts';
import { getProfile, seedProfile, type ExtendedProfile } from '../../hooks/profileCache';

export { snapKey };

const store = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** The events this screen showed last time (as NDK events), bylines seeded into the profile cache. [] if none. */
export function snapshotEvents(ndk: NDK | undefined, key: string): NDKEvent[] {
  const s = store();
  if (!s || !ndk) return [];
  const snap = readSnapshot(s, key);
  if (!snap) return [];
  for (const [pk, p] of Object.entries(snap.profiles)) {
    const profile: ExtendedProfile = {
      name: p.name,
      displayName: p.display_name,
      display_name: p.display_name,
      picture: p.picture,
      image: p.picture,
      nip05: p.nip05,
      created_at: p.created_at,
    } as ExtendedProfile;
    seedProfile(pk, profile);
  }
  return snap.events.map((e) => new NDKEvent(ndk, e as NostrEvent));
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const pending = new Map<string, () => void>();

/** Sign-out: writes still waiting would put back what it just removed. */
export function dropWaitingSnapshots(): void {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  pending.clear();
}

// Leaving the page (or the tab going away) writes what is still waiting on its debounce.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    for (const [key, run] of pending) {
      clearTimeout(timers.get(key));
      run();
    }
  });
}

/** Keeps `events` as this screen's snapshot, 400 ms after the last change (a stream of events writes once). */
export function saveSnapshot(key: string, events: NDKEvent[]): void {
  const s = store();
  if (!s || events.length === 0) return;
  clearTimeout(timers.get(key));
  const run = () => {
    timers.delete(key);
    pending.delete(key);
    if (!mayKeep(s, key)) return;
    const raws: RawEvent[] = [];
    const profiles: Record<string, SnapProfile> = {};
    for (const ev of events) {
      if (!ev.sig || !ev.id) continue;
      raws.push(ev.rawEvent() as RawEvent);
      const p = getProfile(ev.pubkey) ?? (ev.author?.profile as ExtendedProfile | undefined);
      if (p && !profiles[ev.pubkey]) {
        profiles[ev.pubkey] = {
          name: str(p.name ?? p.displayName),
          display_name: str(p.display_name ?? p.displayName),
          picture: str(p.picture ?? p.image),
          nip05: str(p.nip05),
          created_at: typeof p.created_at === 'number' ? p.created_at : undefined,
        };
      }
    }
    writeSnapshot(s, key, raws, profiles);
  };
  pending.set(key, run);
  timers.set(key, setTimeout(run, 400));
}

/** A screen's derived display items from last visit (screenSnapshot.ts writeItems); [] if none or not valid. */
export function snapshotItems<T>(key: string, ok: (v: unknown) => v is T): T[] {
  const s = store();
  return s ? readItems(s, key, ok) : [];
}

/** Keeps `items` as this screen's snapshot, 400 ms after the last change (written at once if the page is left). */
export function saveItems<T>(key: string, items: T[]): void {
  const s = store();
  if (!s || items.length === 0) return;
  clearTimeout(timers.get(key));
  const run = () => {
    timers.delete(key);
    pending.delete(key);
    if (!mayKeep(s, key)) return;
    writeItems(s, key, items);
  };
  pending.set(key, run);
  timers.set(key, setTimeout(run, 400));
}
