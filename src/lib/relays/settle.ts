// "Settled" without waiting on the slowest relay (Nostr Vault web-vault settle-early.js). A screen may call its
// answer settled once half its relays have answered, or SETTLE_GRACE_MS after the first one did; whatever slower
// relays send later still arrives. A relay that fails is not an answer, but once every relay has answered or failed
// the round is settled whatever the count. Pure: no NDK, so `node --test` runs it.

export const SETTLE_GRACE_MS = 1500;

export interface SettleWatch {
  answered(): void;
  failed(): void;
  settled(): boolean;
}

type Timer = ReturnType<typeof setTimeout>;

/**
 * Watches one round of `n` relay asks. `onSettled` is called once, at the first of: half the relays (rounded up)
 * answered, `grace` ms after the first answer, or every relay done. `timer`/`clear` are for tests.
 */
export function settleWatch(
  n: number,
  onSettled: () => void,
  {
    grace = SETTLE_GRACE_MS,
    timer = setTimeout as (fn: () => void, ms: number) => Timer,
    clear = clearTimeout as (t: Timer) => void,
  } = {}
): SettleWatch {
  const need = Math.ceil(n / 2);
  let ok = 0;
  let done = 0;
  let fired = false;
  let t: Timer | null = null;
  const fire = () => {
    if (fired) return;
    fired = true;
    if (t != null) clear(t);
    onSettled();
  };
  if (n <= 0) fire();
  return {
    answered() {
      ok++;
      done++;
      if (ok === 1 && !fired) t = timer(fire, grace);
      if (ok >= need || done >= n) fire();
    },
    failed() {
      done++;
      if (done >= n) fire();
    },
    settled: () => fired,
  };
}
