// A hidden tab puts its relay sockets down (Nostr Vault web-vault hidden-sockets.js). After HIDDEN_PARK_MS hidden,
// each connected relay that has been quiet for PARK_AGAIN_MS is disconnected and remembered as parked; coming back to
// the tab reconnects every parked relay, and the NDK wiring re-sends each live subscription from where it stopped
// (since = the moment it was parked). A relay with a publish or a count still in flight waits until it ends. A
// signer's relay (a bunker's) is never parked: the signer answers only there. A one-shot ask while hidden reconnects
// just the relay it needs (`used`), and that relay is put down again once it has been quiet for PARK_AGAIN_MS.

export const HIDDEN_PARK_MS = 2 * 60_000;
export const PARK_AGAIN_MS = 30_000;

export interface ParkRelay {
  url: string;
  connected(): boolean;
  /** A publish or a count is waiting on this relay's answer. */
  inFlight(): boolean;
  disconnect(): void;
  connect(): void;
}

export interface ParkPool {
  relays(): ParkRelay[];
  isHidden(): boolean;
  /** When `url` last sent or received anything (ms epoch). */
  lastUsed(url: string): number;
  /** Relays a signer answers on: never parked. */
  isSignerRelay(url: string): boolean;
}

type Timer = ReturnType<typeof setTimeout>;

export interface HiddenParking {
  parked: Set<string>;
  /** The page's visibility changed. */
  changed(): void;
  /** `url` is needed while hidden: reconnect it now if parked, park it again once quiet. */
  used(url: string): void;
  stop(): void;
}

export function hiddenParking(
  pool: ParkPool,
  {
    parkMs = HIDDEN_PARK_MS,
    againMs = PARK_AGAIN_MS,
    setTimer = setTimeout as (fn: () => void, ms: number) => Timer,
    clearTimer = clearTimeout as (t: Timer) => void,
    now = Date.now,
  } = {}
): HiddenParking {
  const parked = new Set<string>();
  let timer: Timer | null = null;
  const schedule = (ms: number) => {
    if (timer) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      pass();
    }, ms);
    (timer as { unref?: () => void })?.unref?.(); // node (the tests) only
  };
  const pass = () => {
    if (!pool.isHidden()) return;
    let next = Infinity;
    for (const r of pool.relays()) {
      if (pool.isSignerRelay(r.url) || !r.connected()) continue;
      const quiet = now() - (pool.lastUsed(r.url) || 0);
      if (r.inFlight() || quiet < againMs) {
        next = Math.min(next, Math.max(10, againMs - quiet));
        continue;
      }
      parked.add(r.url);
      r.disconnect();
    }
    if (next < Infinity) schedule(next);
  };
  const byUrl = (url: string) => pool.relays().find((r) => r.url === url);
  return {
    parked,
    changed() {
      if (pool.isHidden()) {
        schedule(parkMs);
        return;
      }
      if (timer) clearTimer(timer);
      timer = null;
      const back = [...parked];
      parked.clear();
      for (const url of back) {
        const r = byUrl(url);
        if (r && !r.connected()) r.connect();
      }
    },
    used(url) {
      if (!pool.isHidden()) return;
      if (parked.delete(url)) {
        const r = byUrl(url);
        if (r && !r.connected()) r.connect();
      }
      if (!timer) schedule(againMs);
    },
    stop() {
      if (timer) clearTimer(timer);
      timer = null;
      parked.clear();
    },
  };
}
