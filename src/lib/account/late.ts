// An answer the screen can't wait for, with a second chance (Nostr Vault web-vault sync.js onLate). The follow list
// used to get 3 s: past that the home feed opened on the user's own notes only and nothing read the list that
// landed later. Now the screen still gets an answer by `timeoutMs`, and when the full answer (every relay) lands
// later and has something the early one didn't, `onLate` gets it once, so the feed can open again with it.

type Timer = ReturnType<typeof setTimeout>;

/**
 * -> the full answer if it came within `timeoutMs` and isn't empty, else null (the caller shows what it holds).
 * `onLate(answer)`: called once, if the early return was null and the full answer later is non-empty.
 */
export function withLateRetry<T>(
  full: Promise<T[]>,
  {
    timeoutMs,
    onLate,
    setTimer = setTimeout as (fn: () => void, ms: number) => Timer,
    clearTimer = clearTimeout as (t: Timer) => void,
  }: {
    timeoutMs: number;
    onLate: (answer: T[]) => void;
    setTimer?: (fn: () => void, ms: number) => Timer;
    clearTimer?: (t: Timer) => void;
  }
): Promise<T[] | null> {
  const safe = full.catch(() => [] as T[]);
  let timer: Timer | null = null;
  const early = new Promise<T[] | null>((resolve) => {
    timer = setTimer(() => resolve(null), timeoutMs);
    safe.then((answer) => {
      if (timer !== null) clearTimer(timer);
      resolve(answer.length ? answer : null);
    });
  });
  early.then((got) => {
    if (got !== null) return;
    safe.then((answer) => {
      if (answer.length) onLate(answer);
    });
  });
  return early;
}
