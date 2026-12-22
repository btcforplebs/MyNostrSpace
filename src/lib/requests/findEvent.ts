// Finding one event beyond the app's own relays: relay hints from the link, then the author's write relays (outbox).
import {
  NDKRelayList,
  NDKRelaySet,
  type NDKEvent,
  type NDKFilter,
  type NDKRelay,
} from '@nostr-dev-kit/ndk';
import type NDK from '@nostr-dev-kit/ndk';
import type { Address } from '../content/addressLink';
import { isPublicHost } from '../music/songPublish.ts';
import { filterRelays } from '../../utils/relay.ts';
import { askAside, isOwnRelay } from '../relays/asidePool.ts';
import { relayUnavailable } from '../relays/ndkPlumbing.ts';
import { settleWatch } from '../relays/settle.ts';

/** The longest a relay that neither answers nor fails can hold up "not found". */
export const FIND_MAX_WAIT_MS = 8000;

/** Relays a stranger names (a link's hints, an author's relay list): never a blocked or dead one, nor a private,
 *  loopback or .onion address. The reader's own relays (Settings) may still be on their LAN. */
export const strangerRelays = (urls: string[]): string[] =>
  filterRelays(urls.filter((u) => typeof u === 'string')).filter((u) => {
    try {
      const { protocol, hostname } = new URL(u);
      return /^wss?:$/.test(protocol) && isPublicHost(hostname.replace(/\.+$/, ''));
    } catch {
      return false;
    }
  });

export const relaySetFrom = (urls: string[], ndk: NDK): NDKRelaySet | null => {
  const valid = strangerRelays(urls);
  if (valid.length === 0) return null;
  try {
    return NDKRelaySet.fromRelayUrls(valid, ndk);
  } catch {
    return null;
  }
};

/**
 * The newest event for `filter` on the relays of `relaySet`; null only once every one of them answered or failed, or
 * after `maxWait`. NDK's fetchEvent gives up when half the relays connected SO FAR said "nothing", so on a direct link
 * a quick relay without the event beat the slower one that has it. Something found is handed over on the settle rule
 * (settle.ts), not after the slowest relay; when that point comes with nothing found, `onEmpty` is called once, so the
 * caller can look elsewhere while the rest still answer.
 */
export function newestFrom(
  ndk: NDK,
  filter: NDKFilter,
  relaySet: NDKRelaySet,
  {
    pool = ndk.pool,
    maxWait = FIND_MAX_WAIT_MS,
    onEmpty,
  }: { pool?: NDK['pool']; maxWait?: number; onEmpty?: () => void } = {}
): Promise<NDKEvent | null> {
  return new Promise((resolve) => {
    const waiting = new Set([...relaySet.relays].map((r) => r.url));
    let newest: NDKEvent | null = null;
    let over = false;
    // closeOnEose off: with it, NDK ends the whole subscription on its own early rule.
    const sub = ndk.subscribe(
      filter,
      { closeOnEose: false, groupable: false, relaySet, pool },
      false
    );
    const finish = () => {
      if (over) return;
      over = true;
      clearTimeout(cap);
      pool.off('relay:disconnect', onDrop);
      sub.stop();
      resolve(newest);
    };
    const watch = settleWatch(waiting.size, () => {
      if (newest) finish();
      else onEmpty?.();
    });
    const done = (url: string, how: 'answered' | 'failed') => {
      if (over || !waiting.delete(url)) return;
      watch[how]();
      if (waiting.size === 0) finish();
    };
    const onDrop = (relay: NDKRelay) => done(relay.url, 'failed');
    const cap = setTimeout(finish, maxWait);

    sub.on('event', (event: NDKEvent) => {
      if (!newest || (event.created_at ?? 0) > (newest.created_at ?? 0)) newest = event;
      if (watch.settled()) finish();
    });
    const eoseReceived = sub.eoseReceived.bind(sub);
    sub.eoseReceived = (relay: NDKRelay) => {
      eoseReceived(relay);
      done(relay.url, 'answered');
    };
    const closedReceived = sub.closedReceived.bind(sub);
    sub.closedReceived = (relay: NDKRelay, reason: string) => {
      closedReceived(relay, reason);
      // On the app's pool auth-required is answered by the relay plumbing (AUTH once, then the REQ goes again): not a
      // failure. Nobody signs in to a relay outside it.
      if (pool !== ndk.pool || !reason.startsWith('auth-required')) done(relay.url, 'failed');
    };
    pool.on('relay:disconnect', onDrop);
    sub.start();
    for (const url of [...waiting]) if (relayUnavailable(ndk, url)) done(url, 'failed');
    if (waiting.size === 0) finish();
  });
}

// The author's NIP-65 relay list (outbox model) from the index relays, bounded so a slow lookup never stalls the page.
export const relayListFor = async (ndk: NDK, pubkey: string): Promise<NDKRelayList | null> => {
  const pool = ndk.outboxPool ?? ndk.pool;
  const relaySet = new NDKRelaySet(new Set(pool.relays.values()), ndk);
  const filter: NDKFilter = { kinds: [10002], authors: [pubkey] };
  const event = await newestFrom(ndk, filter, relaySet, { pool, maxWait: 5000 }).catch(() => null);
  return event && NDKRelayList.from(event);
};

// Resolves with the first non-null result, or null once every attempt missed.
export const firstFound = <T>(attempts: Promise<T | null>[]): Promise<T | null> =>
  new Promise((resolve) => {
    let pending = attempts.length;
    if (pending === 0) return resolve(null);
    for (const attempt of attempts) {
      attempt
        .then((value) => {
          if (value) resolve(value);
        })
        .catch(() => {})
        .finally(() => {
          if (--pending === 0) resolve(null);
        });
    }
  });

/**
 * The post at an address (an article, a listing, ...). The app's relays are asked first; only when they don't have it
 * are up to three of the link's relay hints and the author's write relays asked too. Null (the page's "not found")
 * comes only when every one of them has answered, failed or run out of time.
 */
export async function findAddress(
  ndk: NDK,
  a: Address,
  /** Which of the relays strangers name may be asked; tests let their 127.0.0.1 ones in. */
  allowed: (urls: string[]) => string[] = strangerRelays
): Promise<NDKEvent | null> {
  const filter = { kinds: [a.kind], authors: [a.pubkey], '#d': [a.identifier] } as NDKFilter;
  const on = (urls: string[], most: number) => {
    const elsewhere = allowed(urls).filter((url) => !isOwnRelay(ndk, url));
    const ask = askAside(ndk, elsewhere.slice(0, most));
    return ask ? newestFrom(ndk, filter, ask.relaySet, { pool: ask.pool }) : Promise.resolve(null);
  };
  let elsewhere: Promise<NDKEvent | null> | undefined;
  const lookElsewhere = () =>
    (elsewhere ??= firstFound([
      on(a.relays, 3),
      relayListFor(ndk, a.pubkey).then((list) => on(list?.writeRelayUrls ?? [], 4)),
    ]));
  const own = newestFrom(ndk, filter, NDKRelaySet.fromRelayUrls(ndk.explicitRelayUrls ?? [], ndk), {
    onEmpty: lookElsewhere,
  });
  return firstFound([own, own.then((event) => event ?? lookElsewhere())]);
}
