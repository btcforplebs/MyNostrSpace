// Quoted and reposted notes. A feed shows many at once and one hostile post can quote hundreds, so nothing here is
// asked once per note: asks to the app's own relays and to the index relays go out together, and the relays strangers
// name wait in one app-wide queue (relays/strangerQueue.ts).
import { NDKRelayList, NDKRelaySet, normalizeRelayUrl, type NDKEvent } from '@nostr-dev-kit/ndk';
import type NDK from '@nostr-dev-kit/ndk';
import { askAside, isOwnRelay, mayAskAside, strangerQueue } from '../relays/asidePool.ts';
import { firstFound, newestFrom, strangerRelays, type FindOptions } from './findEvent.ts';

/** How long asks are gathered into one request. */
const GATHER_MS = 100;
/** Keys in one request. */
const MAX_KEYS = 200;
/** Requests of one batcher in flight; while they are, new asks go on gathering. */
const MAX_BATCHES = 3;
/** The longest one queued ask to strangers' relays may hold its place. */
const STRANGER_WAIT_MS = 5000;

interface Waiter {
  /** The relays have settled without it: the caller may look elsewhere while the rest answer. */
  onEmpty?: () => void;
  resolve: (event: NDKEvent | null) => void;
  signal: AbortSignal;
}
type AskMany = (
  keys: string[],
  on: { event: (key: string, event: NDKEvent) => void; settled: () => void }
) => Promise<unknown>;

/** Turns single asks into requests for many keys. Each ask gets the newest event for its key, or null. */
class Batcher {
  private waiting = new Map<string, Waiter[]>();
  private running = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private ask: AskMany;

  constructor(ask: AskMany) {
    this.ask = ask;
  }

  get(key: string, signal: AbortSignal, onEmpty?: () => void): Promise<NDKEvent | null> {
    return new Promise((resolve) => {
      this.waiting.set(key, [...(this.waiting.get(key) ?? []), { resolve, signal, onEmpty }]);
      this.gather();
    });
  }

  private gather() {
    if (this.timer || this.running >= MAX_BATCHES || !this.waiting.size) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.send();
      this.gather();
    }, GATHER_MS);
  }

  private async send() {
    const batch = new Map<string, Waiter[]>();
    for (const [key, waiters] of this.waiting) {
      if (batch.size === MAX_KEYS) break;
      this.waiting.delete(key);
      if (waiters.every((w) => w.signal.aborted)) for (const w of waiters) w.resolve(null);
      else batch.set(key, waiters);
    }
    if (!batch.size) return;
    this.running++;
    const newest = new Map<string, NDKEvent>();
    let settled = false;
    const answer = (key: string) => {
      const event = newest.get(key) ?? null;
      for (const w of batch.get(key) ?? []) w.resolve(event);
    };
    await this.ask([...batch.keys()], {
      event: (key, event) => {
        if ((newest.get(key)?.created_at ?? -1) < (event.created_at ?? 0)) newest.set(key, event);
        if (settled) answer(key);
      },
      settled: () => {
        settled = true;
        for (const [key, waiters] of batch)
          if (newest.has(key)) answer(key);
          else for (const w of waiters) w.onEmpty?.();
      },
    }).catch(() => null);
    for (const key of batch.keys()) answer(key);
    this.running--;
    this.gather();
  }
}

interface Batchers {
  notes: Batcher;
  relayLists: Batcher;
}
const batchers = new WeakMap<NDK, Batchers>();

function batchersOf(ndk: NDK): Batchers {
  let made = batchers.get(ndk);
  if (made) return made;
  const many = (
    relaySet: NDKRelaySet,
    pool: NDK['pool'],
    filter: (keys: string[]) => Parameters<typeof newestFrom>[1],
    keyOf: (event: NDKEvent) => string,
    maxWait?: number
  ): AskMany => {
    return (keys, on) => {
      const found = new Set<string>();
      return newestFrom(ndk, filter(keys), relaySet, {
        pool,
        maxWait,
        onEvent: (event) => {
          found.add(keyOf(event));
          on.event(keyOf(event), event);
        },
        onEmpty: on.settled,
        enough: () => found.size === keys.length,
      });
    };
  };
  made = {
    // Without damus: the quick ask went there already, and its minute's requests are the feed's and the reader's.
    notes: new Batcher((keys, on) =>
      many(
        NDKRelaySet.fromRelayUrls((ndk.explicitRelayUrls ?? []).filter(mayAskAside), ndk),
        ndk.pool,
        (ids) => ({ ids }),
        (e) => e.id
      )(keys, on)
    ),
    relayLists: new Batcher((keys, on) => {
      const pool = ndk.outboxPool ?? ndk.pool;
      return many(
        new NDKRelaySet(new Set(pool.relays.values()), ndk),
        pool,
        (authors) => ({ kinds: [10002], authors }),
        (e) => e.pubkey,
        5000
      )(keys, on);
    }),
  };
  batchers.set(ndk, made);
  return made;
}

export interface FindNoteOptions extends Pick<FindOptions, 'hints' | 'allowed'> {
  /** The note is no longer on screen: a lookup still waiting its turn is dropped. */
  signal?: AbortSignal;
}

/**
 * A quoted note. The app's relays are asked the quick way first (cached, several notes in one request); when that comes
 * back empty every one of them except damus is waited for, and the link's relay hints and the author's write relays are
 * asked when their turn comes. Null ("not found") only once all of that is done, waiting included.
 */
export async function findNote(
  ndk: NDK,
  id: string,
  author?: string,
  { hints = [], allowed = strangerRelays, signal }: FindNoteOptions = {}
): Promise<NDKEvent | null> {
  const quick = await ndk.fetchEvent(id).catch(() => null);
  if (quick || signal?.aborted) return quick;

  const over = new AbortController(); // found, or off screen: whatever still waits or runs is dropped
  const stop = () => over.abort();
  signal?.addEventListener('abort', stop, { once: true });
  const { notes, relayLists } = batchersOf(ndk);
  const on = (urls: string[], most: number) => {
    const ask = [
      ...new Set(
        allowed(urls)
          .filter((url) => !isOwnRelay(ndk, url) && mayAskAside(url))
          .map(normalizeRelayUrl)
      ),
    ].slice(0, most);
    return strangerQueue(ndk).run(ask, over.signal, async () => {
      const aside = askAside(ndk, ask, true);
      if (!aside) return null;
      const mine = new AbortController();
      const end = () => mine.abort();
      over.signal.addEventListener('abort', end, { once: true });
      try {
        return await newestFrom(ndk, { ids: [id] }, aside.relaySet, {
          pool: aside.pool,
          maxWait: STRANGER_WAIT_MS,
          signal: mine.signal,
        });
      } finally {
        mine.abort(); // its request is closed before the relay is
        over.signal.removeEventListener('abort', end);
      }
    });
  };
  let elsewhere: Promise<NDKEvent | null> | undefined;
  const lookElsewhere = () =>
    (elsewhere ??= firstFound([
      on(hints, 3),
      author
        ? relayLists
            .get(author, over.signal)
            .then((list) => on(list ? NDKRelayList.from(list).writeRelayUrls : [], 4))
        : Promise.resolve(null),
    ]));
  try {
    const own = notes.get(id, over.signal, () => void lookElsewhere());
    return await firstFound([own, own.then((event) => event ?? lookElsewhere())]);
  } finally {
    signal?.removeEventListener('abort', stop);
    stop();
  }
}
