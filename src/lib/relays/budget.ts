// A request budget per relay host (Nostr Vault web-vault relay-budget.js). relay.damus.io bans an address that sends
// it too many requests in 24 hours and lists the banned addresses in public, so every REQ, COUNT and EVENT to a
// budgeted host takes one; once a minute's or a day's share is gone the host is skipped until the window turns
// over. The day's count is kept in localStorage so every tab and reload on this browser shares one budget.

export interface HostBudget {
  perMinute: number;
  perDay: number;
}
interface Spent {
  day?: string;
  n?: number;
  minute?: number;
  m?: number;
}
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEY = 'mynostrspace-relay-budget';

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
};
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export interface RelayBudget {
  /** Whether `n` requests to `url` may go now; counts them when they may (all or nothing). */
  takeMany(url: string, n?: number): boolean;
  take(url: string): boolean;
  /** What is left today and this minute, or null when the host has no budget. */
  left(url: string): { day: number; minute: number } | null;
  /** When the host may be asked again (ms epoch), or 0 when it may now. */
  openAt(url: string): number;
}

export function relayBudget({
  budgets,
  storage = (globalThis as { localStorage?: StorageLike }).localStorage,
  now = Date.now,
}: {
  budgets: Record<string, HostBudget>;
  storage?: StorageLike;
  now?: () => number;
}): RelayBudget {
  let memory: Record<string, Spent> = {}; // storage missing or refusing (private mode, quota): this tab still counts
  const read = (): Record<string, Spent> => {
    try {
      const v = JSON.parse(storage?.getItem(KEY) ?? 'null');
      if (v && typeof v === 'object') return v;
    } catch {
      /* unreadable: use memory */
    }
    return memory;
  };
  const write = (all: Record<string, Spent>) => {
    memory = all;
    try {
      storage?.setItem(KEY, JSON.stringify(all));
    } catch {
      /* quota / private mode */
    }
  };
  const spent = (host: string, t: number) => {
    const s = read()[host] ?? {};
    return {
      d: s.day === dayOf(t) ? (s.n ?? 0) : 0,
      m: s.minute === Math.floor(t / 60_000) ? (s.m ?? 0) : 0,
    };
  };
  const api: RelayBudget = {
    take: (url) => api.takeMany(url, 1),
    takeMany(url, n = 1) {
      const host = hostOf(url);
      const cap = budgets[host];
      if (!cap) return true;
      const t = now();
      const { d, m } = spent(host, t);
      if (d + n > cap.perDay || m + n > cap.perMinute) return false;
      write({
        ...read(),
        [host]: { day: dayOf(t), n: d + n, minute: Math.floor(t / 60_000), m: m + n },
      });
      return true;
    },
    left(url) {
      const host = hostOf(url);
      const cap = budgets[host];
      if (!cap) return null;
      const { d, m } = spent(host, now());
      return { day: cap.perDay - d, minute: cap.perMinute - m };
    },
    openAt(url) {
      const host = hostOf(url);
      const cap = budgets[host];
      if (!cap) return 0;
      const t = now();
      const { d, m } = spent(host, t);
      if (d >= cap.perDay) return Date.parse(dayOf(t)) + 86_400_000; // next UTC day
      if (m >= cap.perMinute) return (Math.floor(t / 60_000) + 1) * 60_000;
      return 0;
    },
  };
  return api;
}
