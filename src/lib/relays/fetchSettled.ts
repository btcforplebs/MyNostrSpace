// ndk.fetchEvents for screens, settled early (settle.ts): it resolves once half the relays answered, 1.5 s after the
// first one did, or every relay answered or failed, instead of waiting on the slowest. A relay that can't be asked
// (dead, cooling down, out of budget) counts as failed at once. With `onLate`, events slower relays send afterwards
// are still handed over until `maxWait`. Not for a write's base: those need every answer (utils/listRead.ts).
import type NDK from '@nostr-dev-kit/ndk';
import type {
  NDKEvent,
  NDKFilter,
  NDKRelay,
  NDKRelaySet,
  NDKSubscriptionOptions,
} from '@nostr-dev-kit/ndk';
import { settleWatch } from './settle.ts';
import { relayUnavailable } from './ndkPlumbing.ts';

export const FETCH_MAX_WAIT_MS = 8000;

export interface SettledOptions extends NDKSubscriptionOptions {
  /** Events that arrive after the answer settled. */
  onLate?: (event: NDKEvent) => void;
  /** Every event as it arrives, before and after settling (newest copy per key), so a screen can paint the first
   *  answer instead of waiting for the settle. */
  onEvent?: (event: NDKEvent) => void;
  maxWait?: number;
}

export function fetchEventsSettled(
  ndk: NDK,
  filters: NDKFilter | NDKFilter[],
  opts: SettledOptions = {},
  relaySet?: NDKRelaySet
): Promise<Set<NDKEvent>> {
  const { onLate, onEvent, maxWait = FETCH_MAX_WAIT_MS, ...subOpts } = opts;
  const pool = subOpts.pool ?? ndk.pool;
  return new Promise((resolve) => {
    const events = new Map<string, NDKEvent>();
    let settled = false;
    let watch: ReturnType<typeof settleWatch> | null = null;
    const counted = new Set<string>();

    const sub = ndk.subscribe(
      filters,
      { ...subOpts, closeOnEose: true, relaySet: relaySet ?? subOpts.relaySet },
      false
    );
    const finish = () => {
      clearTimeout(cap);
      pool.off('relay:disconnect', onDrop);
      sub.stop();
    };
    const settle = () => {
      if (settled) return;
      settled = true;
      resolve(new Set(events.values()));
      if (!onLate && !onEvent) finish();
    };
    const cap = setTimeout(() => {
      settle();
      finish();
    }, maxWait);

    const once = (url: string, fn: () => void) => {
      if (counted.has(url)) return;
      counted.add(url);
      fn();
    };
    const onDrop = (relay: NDKRelay) => {
      if (sub.relayFilters?.has(relay.url)) once(relay.url, () => watch?.failed());
    };

    sub.on('event', (event: NDKEvent) => {
      const key = event.deduplicationKey();
      const had = events.get(key);
      if (had && (had.created_at ?? 0) >= (event.created_at ?? 0)) return;
      events.set(key, event);
      onEvent?.(event);
      if (settled) onLate?.(event);
    });
    sub.on('eose', () => {
      settle();
      if (onLate || onEvent) finish();
    });
    const eoseReceived = sub.eoseReceived.bind(sub);
    sub.eoseReceived = (relay: NDKRelay) => {
      once(relay.url, () => watch?.answered());
      eoseReceived(relay);
    };
    const closedReceived = sub.closedReceived.bind(sub);
    sub.closedReceived = (relay: NDKRelay, reason: string) => {
      // auth-required is answered by the relay plumbing (AUTH once, then the REQ goes again): not a failure.
      if (!reason.startsWith('auth-required')) once(relay.url, () => watch?.failed());
      closedReceived(relay, reason);
    };
    pool.on('relay:disconnect', onDrop);

    // The relays are known only once NDK picks them, which (with a cache) is after the cache answered.
    // startWithRelays is private in NDK's types; it is the one place the relay set is fixed.
    const internal = sub as unknown as { startWithRelays: () => void };
    const startWithRelays = internal.startWithRelays.bind(sub);
    internal.startWithRelays = () => {
      startWithRelays();
      const urls = [...(sub.relayFilters?.keys() ?? [])];
      watch = settleWatch(urls.length, settle);
      for (const url of urls) if (relayUnavailable(ndk, url)) once(url, () => watch?.failed());
    };
    sub.start();
  });
}
