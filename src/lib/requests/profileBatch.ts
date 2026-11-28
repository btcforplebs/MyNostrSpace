// Profile (kind 0) lookups asked one card at a time go out together (Nostr Vault web-vault profile-batch.js): each
// pubkey is queued for BATCH_MS and the queue becomes one kind 0 REQ per relay for up to MAX_AUTHORS authors, where
// every card used to send its own (profileCache ran at most 5 at once, so NDK's own grouping got 5 authors a REQ).
// Pure: the fetch and the timer are passed in, so `node --test` runs it.

export const BATCH_MS = 50;
export const MAX_AUTHORS = 200;

type Timer = ReturnType<typeof setTimeout>;

export interface ProfileBatcher {
  /** Ask for `pubkey`'s profile with the others asked within the window. -> resolves once its batch answered. */
  want(pubkey: string): Promise<void>;
  /** Pubkeys waiting for the next batch (tests). */
  pending(): number;
}

export function profileBatcher({
  fetch,
  has = () => false,
  delayMs = BATCH_MS,
  max = MAX_AUTHORS,
  setTimer = setTimeout as (fn: () => void, ms: number) => Timer,
}: {
  /** One lookup for these authors (at most `max`). */
  fetch: (pubkeys: string[]) => Promise<void>;
  /** Already held: not queued. */
  has?: (pubkey: string) => boolean;
  delayMs?: number;
  max?: number;
  setTimer?: (fn: () => void, ms: number) => Timer;
}): ProfileBatcher {
  let queue = new Map<string, Array<() => void>>();
  const inFlight = new Map<string, Promise<void>>();
  let timer: Timer | null = null;

  const flush = () => {
    timer = null;
    const batch = queue;
    queue = new Map();
    const keys = [...batch.keys()];
    for (let i = 0; i < keys.length; i += max) {
      const chunk = keys.slice(i, i + max);
      const p = fetch(chunk)
        .catch(() => {})
        .finally(() => {
          for (const pk of chunk) {
            inFlight.delete(pk);
            for (const done of batch.get(pk) ?? []) done();
          }
        });
      for (const pk of chunk) inFlight.set(pk, p);
    }
  };

  return {
    want(pubkey) {
      if (!pubkey || has(pubkey)) return Promise.resolve();
      const flying = inFlight.get(pubkey);
      if (flying) return flying;
      return new Promise<void>((resolve) => {
        const waiting = queue.get(pubkey);
        if (waiting) waiting.push(resolve);
        else queue.set(pubkey, [resolve]);
        if (timer === null) {
          timer = setTimer(flush, delayMs);
          (timer as { unref?: () => void })?.unref?.();
        }
      });
    },
    pending: () => queue.size,
  };
}
