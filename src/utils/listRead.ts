// Reading the account's own list straight from its relays, counting only real answers. NDK's fetchEvent can't be
// used for a write's base: it serves the IndexedDB cache, and it turns a relay that is down or times out into the
// same empty answer as "you have no list", which is the difference the safe-list rule needs (listSafety.ts).
import { Relay } from 'nostr-tools/relay';
import { verifyEvent } from 'nostr-tools/pure';
import {
  INDEX_RELAY,
  MAX_SKEW,
  newestOf,
  normalizeRelay,
  nowSeconds,
  relayListUrls,
  writeRelaysOf,
  type ListEvent,
  type ListRead,
} from './listSafety.ts';

export interface RelayAnswer {
  events: ListEvent[];
  /** The relay sent its own EOSE. */
  answered: boolean;
  /** False only when the socket failed to connect (then it drops out of `reached`). */
  connected: boolean;
}
export type ListFilter = { kinds: number[]; authors: string[]; '#d'?: string[] };
export type AskRelay = (url: string, filter: ListFilter) => Promise<RelayAnswer>;

const ASK_MS = 6000;

/** One relay's answer to `filter`, on its own socket, closed afterwards. A timeout is not an answer. */
export async function askRelay(url: string, filter: ListFilter, ms = ASK_MS): Promise<RelayAnswer> {
  const relay = new Relay(url);
  try {
    await relay.connect({ timeout: ms });
  } catch {
    try {
      relay.close();
    } catch {
      /* already closed */
    }
    return { events: [], answered: false, connected: false };
  }
  return new Promise((resolve) => {
    const events: ListEvent[] = [];
    let finished = false;
    let sub: { close: () => void } | null = null;
    const done = (answered: boolean) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try {
        sub?.close();
        relay.close();
      } catch {
        /* closing a dead socket */
      }
      resolve({ events, answered, connected: true });
    };
    const timer = setTimeout(() => done(false), ms);
    try {
      // Its own EOSE timeout far past ours, so only a real EOSE calls oneose before our timer does.
      sub = relay.subscribe([filter], {
        eoseTimeout: ms * 10,
        onevent: (ev) => events.push(ev as ListEvent),
        oneose: () => done(true),
        onclose: () => done(false),
      });
    } catch {
      done(false);
    }
  });
}

/** verifyEvent on a fresh copy: it trusts a "verified" flag an event object may carry. */
const verifiedCopy = (e: ListEvent) => {
  try {
    const { id, pubkey, created_at, kind, tags, content } = e;
    const sig = (e as ListEvent & { sig: string }).sig;
    return verifyEvent({ id, pubkey, created_at, kind, tags, content, sig });
  } catch {
    return false;
  }
};

const uniq = <T>(xs: T[]) => [...new Set(xs)];

export interface ReadOptions {
  ask?: AskRelay;
  /** Where the account's kind 10002 is looked for (the app's relays). */
  lookup: string[];
  /** For kind 10002 itself: the relays that count as the account's own. Defaults to `lookup`. */
  ownFor10002?: string[];
  verify?: (e: ListEvent) => boolean;
  at?: number;
  /** For an addressable kind (30000-39999): only the copy with this `d` tag (asked with `#d`, checked again here). */
  d?: string;
}

/** The newest kind 10002 of `pubkey` from `lookup` and purplepag.es (only decides which relays are "own"). */
export async function findRelayList(
  pubkey: string,
  { ask = askRelay, lookup, verify = verifiedCopy, at = nowSeconds() }: ReadOptions
): Promise<ListEvent | undefined> {
  const filter = { kinds: [10002], authors: [pubkey] };
  const urls = uniq([...lookup.map(normalizeRelay), INDEX_RELAY]);
  const replies = await Promise.all(
    urls.map((u) => ask(u, filter).catch(() => ({ events: [], answered: false, connected: false })))
  );
  return newestOf(replies.flatMap((r) => r.events).filter(verify), pubkey, 10002, at);
}

/**
 * The newest `kind` copy `pubkey` signed, read from the account's own relays (those its 10002 names) plus
 * purplepag.es. Own relays decide whether the copy is known; purplepag.es only counts toward `heard` (and, for a
 * kind 3 on a one-relay account, as the second answer). Returns the read plus the account's write relays.
 */
export async function readOwnList(
  pubkey: string,
  kind: number,
  opts: ReadOptions
): Promise<{ read: ListRead; writeRelays: string[] }> {
  const { ask = askRelay, verify = verifiedCopy, at = nowSeconds() } = opts;
  let own: string[];
  let writeRelays: string[];
  if (kind === 10002) {
    own = uniq((opts.ownFor10002 ?? opts.lookup).map(normalizeRelay));
    writeRelays = own;
  } else {
    const relayList = await findRelayList(pubkey, opts);
    own = relayListUrls(relayList);
    writeRelays = writeRelaysOf(relayList);
  }
  const filter: ListFilter = { kinds: [kind], authors: [pubkey] };
  if (opts.d !== undefined) filter['#d'] = [opts.d];
  const hasD = (e: ListEvent) =>
    opts.d === undefined || e.tags?.some((t) => t[0] === 'd' && (t[1] ?? '') === opts.d);
  // The app's relays are asked too, as extra sources for the base only (they never count as own answers): a list
  // published through the app's default pool may live only there, and "no list" must not be decided without them.
  const urls = uniq([...own, ...opts.lookup.map(normalizeRelay), INDEX_RELAY]);
  const replies = await Promise.all(
    urls.map((u) => ask(u, filter).catch(() => ({ events: [], answered: false, connected: false })))
  );
  const isOwn = (i: number) => own.includes(urls[i]);
  const mine = replies
    .flatMap((r) => r.events)
    .filter((e) => e?.kind === kind && e.pubkey === pubkey && hasD(e) && verify(e));
  const seen = mine.filter((e) => e.created_at < at + MAX_SKEW);
  const read: ListRead = {
    base: newestOf(seen, pubkey, kind, at),
    seen,
    asked: own.length,
    reached: replies.filter((r, i) => isOwn(i) && (r.answered || r.connected !== false)).length,
    answered: replies.filter((r, i) => isOwn(i) && r.answered).length,
    heard: replies.filter((r) => r.answered).length,
    indexAnswered: replies.some((r, i) => urls[i] === INDEX_RELAY && !isOwn(i) && r.answered),
    ahead: mine.length > seen.length,
  };
  return { read, writeRelays };
}
