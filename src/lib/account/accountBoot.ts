// Account first (Nostr Vault web-vault sync.js fetchAccount): the signed-in account's own replaceable events, its
// profile (0), follow list (3), relay list (10002) and blocked relays (10006), are asked in ONE REQ the moment the
// pubkey is known (before the extension or bunker has even answered on a reload), and every screen that needs one of
// them shares that answer instead of asking again. The answer waits for every relay (NDK's full wait): a follow list
// is replaceable, and the first relay to answer may hold an old copy.
import type NDK from '@nostr-dev-kit/ndk';
import type { NDKEvent } from '@nostr-dev-kit/ndk';

export const ACCOUNT_KINDS = [0, 3, 10002, 10006];

const asked = new WeakMap<NDK, Map<string, Promise<NDKEvent[]>>>();

/** The account's newest event of each ACCOUNT_KIND (one shared ask per account per page load). */
export function accountEvents(ndk: NDK, pubkey: string): Promise<NDKEvent[]> {
  let m = asked.get(ndk);
  if (!m) asked.set(ndk, (m = new Map()));
  let p = m.get(pubkey);
  if (!p) {
    p = ndk
      .fetchEvents({ kinds: ACCOUNT_KINDS, authors: [pubkey] })
      .then((set) => newestByKind([...set]))
      .catch(() => [] as NDKEvent[]);
    m.set(pubkey, p);
  }
  return p;
}

/** A later ask (a late retry) asks again instead of reusing the first answer. */
export function forgetAccountEvents(ndk: NDK, pubkey: string): void {
  asked.get(ndk)?.delete(pubkey);
}

export function newestByKind<E extends { kind?: number; created_at?: number }>(events: E[]): E[] {
  const best = new Map<number, E>();
  for (const e of events) {
    if (typeof e.kind !== 'number') continue;
    const had = best.get(e.kind);
    if (!had || (e.created_at ?? 0) > (had.created_at ?? 0)) best.set(e.kind, e);
  }
  return [...best.values()];
}

/** The followed pubkeys in a kind 3, in order, each once. */
export const followsIn = (ev: { tags: string[][] } | undefined) => [
  ...new Set(
    (ev?.tags ?? [])
      .filter((t) => t[0] === 'p' && /^[0-9a-f]{64}$/.test(t[1] ?? ''))
      .map((t) => t[1])
  ),
];
