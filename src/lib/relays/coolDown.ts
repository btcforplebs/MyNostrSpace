// A relay whose connect failed is skipped by fresh opens for a cool-down, doubling per failure in a row up to the last
// step, and asked again after it, or at once when the browser comes back online (Nostr Vault pool.js COOL_DOWN_MS).
// A connect that opens ends it.

export const COOL_DOWN_MS = [60_000, 120_000, 300_000, 600_000];

export interface CoolDowns {
  /** A connect to `url` failed: start (or lengthen) its cool-down. -> when it ends. */
  failed(url: string): number;
  /** A connect to `url` opened: its cool-down ends. */
  connected(url: string): void;
  /** When `url` may be opened again (ms epoch), or 0 when it may now. */
  until(url: string): number;
  /** Back online: every cool-down ends. */
  online(): void;
}

export function coolDowns({
  steps = COOL_DOWN_MS,
  now = Date.now,
}: { steps?: number[]; now?: () => number } = {}): CoolDowns {
  const m = new Map<string, { n: number; until: number }>();
  return {
    failed(url) {
      const n = (m.get(url)?.n ?? 0) + 1;
      const until = now() + steps[Math.min(n - 1, steps.length - 1)];
      m.set(url, { n, until });
      return until;
    },
    connected(url) {
      m.delete(url);
    },
    until(url) {
      const c = m.get(url);
      return c && c.until > now() ? c.until : 0;
    },
    online() {
      m.clear();
    },
  };
}
