// Safe-list rules for the account's own replaceable lists: kind 3 (follows), 10000 (mutes), 10002 (NIP-65 relays)
// and 10050 (NIP-17 DM inbox relays). A replaceable event replaces the whole list, so a stale or missing base
// wipes it. Ported from Nostr Vault's web-vault (src/net/follows.js + src/net/list-edit.js), the same rule its
// iPhone and Android apps use. Pure functions only: no NDK, no sockets, so `node --test` can run them as-is.

/** The smallest shape of a signed event these rules read. */
export interface ListEvent {
  id: string;
  pubkey: string;
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
}

/** How far ahead of this clock a copy may be dated and still count. A copy dated later is skipped, and a new
 *  list is never dated later than this, so one bad clock can't pin the list in the future for every other app. */
export const MAX_SKEW = 15 * 60;

/** The index relay that may stand in as the second answer for an account that lists exactly one relay (kind 3). */
export const INDEX_RELAY = 'wss://purplepag.es';

/** Above this many entries, a write that keeps fewer than half of the most ever seen is refused. */
export const SHRINK_FLOOR = 10;

const HEX = /^[0-9a-f]{64}$/;
const RELAY_URL = /^wss?:\/\//i;

/** Which tag holds a list's entries. */
export const LIST_TAG: Record<number, string> = { 3: 'p', 10000: 'p', 10002: 'r', 10050: 'relay' };

/** Lists whose size rule applies (people lists; a relay list legitimately shrinks a lot). */
const SIZE_GUARDED = new Set([3, 10000]);

export const nowSeconds = () => Math.floor(Date.now() / 1000);

export const normalizeRelay = (url: string) => url.trim().replace(/\/+$/, '');

const uniq = <T>(xs: T[]) => [...new Set(xs)];

/** A list's entries in order, once each: hex pubkeys for p lists, relay URLs for r/relay lists. */
export function listEntries(kind: number, tags: string[][] | undefined): string[] {
  const tag = LIST_TAG[kind];
  if (!tag) return [];
  const rows = (tags ?? []).filter((t) => t[0] === tag && typeof t[1] === 'string');
  if (tag === 'p') return uniq(rows.map((t) => t[1]).filter((v) => HEX.test(v)));
  return uniq(
    rows
      .map((t) => t[1])
      .filter((v) => RELAY_URL.test(v))
      .map(normalizeRelay)
  );
}

/** NIP-17 DM inbox relays from a kind 10050: its `relay` tags (the spec), not JSON content. */
export const dmRelaysOf = (ev: Pick<ListEvent, 'tags'> | null | undefined) =>
  listEntries(10050, ev?.tags);

/** The relays a kind 10002 names, every marker (read, write, both). */
export const relayListUrls = (ev: Pick<ListEvent, 'tags'> | null | undefined) =>
  listEntries(10002, ev?.tags);

/** The relays a kind 10002 marks for writing (no marker, or "write"). */
export const writeRelaysOf = (ev: Pick<ListEvent, 'tags'> | null | undefined) =>
  uniq(
    (ev?.tags ?? [])
      .filter((t) => t[0] === 'r' && RELAY_URL.test(t[1] ?? '') && t[2] !== 'read')
      .map((t) => normalizeRelay(t[1]))
  );

/**
 * The newest copy of `kind` by `pubkey` (ties: the lower id, as NIP-01 replaceable events). Copies dated MAX_SKEW
 * or more ahead of `at` are skipped.
 */
export function newestOf(
  events: ListEvent[],
  pubkey: string,
  kind: number,
  at = nowSeconds()
): ListEvent | undefined {
  let best: ListEvent | undefined;
  for (const ev of events) {
    if (ev?.kind !== kind || ev.pubkey !== pubkey || ev.created_at >= at + MAX_SKEW) continue;
    if (
      !best ||
      ev.created_at > best.created_at ||
      (ev.created_at === best.created_at && ev.id < best.id)
    )
      best = ev;
  }
  return best;
}

/** Every own relay answered (a real EOSE): what "you have no list" needs. None asked is never known. */
export const allOwnAnswered = ({ asked, answered }: { asked: number; answered: number }) =>
  asked > 0 && answered === asked;

/** More than half of the own relays answered, and at least two relays in all (`heard`). One answer never is. */
export const ownMajority = ({
  asked,
  answered,
  heard = answered,
}: {
  asked: number;
  answered: number;
  heard?: number;
}) => asked > 0 && answered * 2 > asked && heard >= 2;

/** A list edit's rule (list-edit.js): a found copy needs ownMajority, "no list" needs allOwnAnswered. */
export const editKnown = (o: { asked: number; answered: number; heard: number; found: boolean }) =>
  o.found ? ownMajority(o) : allOwnAnswered(o);

/**
 * The follow list's rule (follows.js followListKnown): own relays that never connected drop out (`reached`); at
 * least 2 own relays must answer, more than half of the reached ones for a found list, every own relay for "no
 * list". An account listing exactly one relay may count purplepag.es as its second answer.
 */
export const followListKnown = (o: {
  asked: number;
  reached: number;
  answered: number;
  found: boolean;
  indexAnswered: boolean;
}) =>
  o.answered + (o.asked === 1 && o.indexAnswered ? 1 : 0) >= 2 &&
  (o.found ? o.answered * 2 > o.reached : allOwnAnswered(o));

/** What a relay read of one list found. */
export interface ListRead {
  /** The newest verified copy among the answers (MAX_SKEW-ahead copies skipped). */
  base?: ListEvent;
  /** Every verified copy seen that counts (not dated ahead). */
  seen: ListEvent[];
  /** Own relays asked (those the account's 10002 names). 0 = own relays unknown. */
  asked: number;
  /** Own relays that connected (answered or slow). */
  reached: number;
  /** Own relays that sent a real EOSE. */
  answered: number;
  /** Relays of any kind that sent a real EOSE. */
  heard: number;
  /** purplepag.es sent its EOSE (and is not itself an own relay). */
  indexAnswered: boolean;
  /** A copy exists but is dated too far ahead to count: a list exists somewhere. */
  ahead: boolean;
}

/** Whether `read` is enough to build a write on, by the kind's rule. */
export const readKnown = (kind: number, read: ListRead) =>
  kind === 3
    ? followListKnown({ ...read, found: !!read.base })
    : editKnown({ ...read, found: !!read.base });

export interface Refusal {
  code:
    | 'noOwnRelays'
    | 'noAnswer'
    | 'oneAnswer'
    | 'relays'
    | 'changed'
    | 'older'
    | 'ahead'
    | 'notLoaded'
    | 'empty'
    | 'noRead'
    | 'noWrite'
    | 'shrink';
  text: string;
}

const NAMES: Record<number, string> = {
  0: 'profile',
  3: 'follow list',
  10000: 'mute list',
  10002: 'relay list',
  10050: 'DM relay list',
  10063: 'media server list',
  // Only written with one `d` each here: d=top8, d=mynostrspace_v1, d=mynostrspace_layout (utils/addressableWrite.ts).
  30000: 'Top 8',
  30001: 'extended profile details',
  30078: 'page design',
};
export const listName = (kind: number) => NAMES[kind] ?? `kind ${kind} list`;

/**
 * Whether the read is fresh enough to write on, or why not. Shared by every list and the profile (kind 0).
 * `previous`: the copy the page loaded and the edit was made on. `undefined` = the caller doesn't track one (an
 * add-one-entry edit rebuilt on the fresh copy); `null` = the page loaded "no copy". When tracked and the relays
 * now hold a different copy, the write is refused: another app saved meanwhile.
 */
export function readRefusal(
  kind: number,
  read: ListRead,
  previous?: Pick<ListEvent, 'id'> | null
): Refusal | null {
  const name = listName(kind);
  const no = (code: Refusal['code'], text: string): Refusal => ({ code, text });
  if (!read.asked)
    return no(
      'noOwnRelays',
      `Your relay list (kind 10002) couldn't be found, so your newest ${name} can't be checked. Nothing was changed.`
    );
  if (!readKnown(kind, read)) {
    if (!read.answered)
      return no(
        'noAnswer',
        `None of your relays answered, so your newest ${name} isn't known and nothing was changed. Try again when they're reachable.`
      );
    if (read.answered < 2 && !(kind === 3 && read.asked === 1 && read.indexAnswered))
      return no(
        'oneAnswer',
        `Only one relay answered, so your newest ${name} isn't known (another may hold a newer copy) and nothing was changed. Try again shortly.`
      );
    if (read.base)
      return no(
        'relays',
        `Only ${read.answered} of your ${read.asked} relays answered, so your newest ${name} isn't known and nothing was changed. Try again when more are reachable.`
      );
    return no(
      'relays',
      `${read.answered} of your ${read.asked} relays answered and none had your ${name}. A first one needs every relay to answer, so nothing was changed. Try again shortly.`
    );
  }
  // Even with a found copy: relays keep the future-dated one over ours, so the write would look done but lose.
  if (read.ahead)
    return no(
      'ahead',
      `Your ${name} has a copy dated in the future, so nothing was changed. Check your device clock and try again.`
    );
  if (previous !== undefined && (read.base?.id ?? null) !== (previous?.id ?? null))
    return no(
      'changed',
      `Your ${name} changed in another app since this page loaded. It has been reloaded; make your change again. Nothing was changed.`
    );
  return null;
}

/**
 * Why this list write may not be signed, or null if it may. In order: the read rule (readRefusal); never an empty
 * list (one exception: removing the last single entry of a people list, 1 -> 0); a relay list needs a read and a
 * write relay; a people list may not drop below half of the most entries ever seen when that is over SHRINK_FLOOR
 * (catches a relay serving an old or truncated copy newer-dated than the real one).
 */
export function listRefusal(o: {
  kind: number;
  read: ListRead;
  tags: string[][];
  content?: string;
  previous?: Pick<ListEvent, 'id'> | null;
  /** How many entries the app shows for this list (its own loaded copy). */
  appCount?: number;
}): Refusal | null {
  const { kind, read, tags } = o;
  const name = listName(kind);
  const no = (code: Refusal['code'], text: string): Refusal => ({ code, text });
  const r = readRefusal(kind, read, o.previous);
  if (r) return r;
  // A first follow/mute list needs no app-side count; a list the app shows but the relays don't have is a read gap.
  if (!read.base && (o.appCount ?? 0) > 0)
    return no(
      'relays',
      `Your ${name} wasn't found on your relays, but this page shows ${o.appCount} entries, so nothing was changed. Try again shortly.`
    );
  const before = listEntries(kind, read.base?.tags);
  const after = listEntries(kind, tags);
  const privateEntries = kind === 10000 && !!(o.content ?? '').trim();
  const singleRemoval = SIZE_GUARDED.has(kind) && before.length === 1 && after.length === 0;
  if (!after.length && !privateEntries && !singleRemoval)
    return no('empty', `This would publish an empty ${name}, so it wasn't published.`);
  if (kind === 10002) {
    const rows = tags.filter((t) => t[0] === 'r' && RELAY_URL.test(t[1] ?? ''));
    if (!rows.some((t) => t[2] !== 'write'))
      return no(
        'noRead',
        'Your relay list needs at least one relay to read from. Nothing was changed.'
      );
    if (!rows.some((t) => t[2] !== 'read'))
      return no(
        'noWrite',
        'Your relay list needs at least one relay to write to. Nothing was changed.'
      );
  }
  if (SIZE_GUARDED.has(kind)) {
    const most = Math.max(
      o.appCount ?? 0,
      ...read.seen.map((ev) => listEntries(kind, ev.tags).length)
    );
    if (most > SHRINK_FLOOR && after.length < most / 2)
      return no(
        'shrink',
        `Your newest ${name} has ${before.length} entries but you had ${most}. Publishing would drop most of them, so nothing was changed.`
      );
  }
  return null;
}

/** The new copy's time: after the old one's, so no relay keeps the old list on a same-second tie. */
export const nextCreatedAt = (base: Pick<ListEvent, 'created_at'> | undefined, at = nowSeconds()) =>
  Math.max(at, (base?.created_at ?? 0) + 1);

/** `base`'s tags with one entry added or removed. Every other tag is kept as it was, in order. */
export function editedTags(
  base: Pick<ListEvent, 'tags'> | undefined,
  tag: string,
  value: string,
  add: boolean
): string[][] {
  const tags = (base?.tags ?? [])
    .filter((t) => !(t[0] === tag && t[1] === value))
    .map((t) => [...t]);
  if (add) tags.push([tag, value]);
  return tags;
}

/** Thrown instead of signing. `latest` is the newest copy found, to reload the page from. */
export class ListNotSaved extends Error {
  code: Refusal['code'];
  latest?: ListEvent;
  constructor(refusal: Refusal, latest?: ListEvent) {
    super(refusal.text);
    this.name = 'ListNotSaved';
    this.code = refusal.code;
    this.latest = latest;
  }
}
