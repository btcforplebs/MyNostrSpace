// Signing and sending one of the account's own whole-event addressable saves (Top 8, extended profile details, media servers) by
// the rule in addressable.ts: re-read from the relays right before signing, refuse when the read isn't trustworthy
// or the relays hold a copy other than the one the page loaded, date it after the old copy, and send it to the
// account's write relays plus the app's relays (where earlier saves went).
import { NDKEvent, NDKRelaySet, type NDKKind } from '@nostr-dev-kit/ndk';
import type NDK from '@nostr-dev-kit/ndk';
import {
  listName,
  ListNotSaved,
  nextCreatedAt,
  readRefusal,
  type ListEvent,
  type Refusal,
} from './listSafety.ts';
import { readOwnList, type AskRelay } from './listRead.ts';
import { addressableRefusal, loadedFrom, type Loaded } from './addressable.ts';

export interface AddressableSave {
  kind: number;
  /** Left out for a plain replaceable kind (10063). */
  d?: string;
  /** The copy the page loaded (null: it loaded "none"; undefined: it never finished loading). */
  loaded: Loaded | undefined;
  /** Builds the new event from the fresh copy (the one the page loaded). */
  build: (base: ListEvent | undefined) => { tags: string[][]; content: string };
  ask?: AskRelay;
}

/**
 * The account's own copy as its relays hold it now, for a page to fill its form from. `loaded` is set only when
 * enough of the account's own relays really answered (the same rule a save uses), so a page that keeps Save off
 * without it can't save over a list it never saw. Otherwise `refusal` says why; `event` may still be shown. `missed`
 * is set beside `loaded` when some of the account's relays didn't answer: one of them may hold a newer copy.
 */
export async function loadOwnAddressable(
  ndk: NDK,
  pubkey: string,
  { kind, d, ask }: { kind: number; d?: string; ask?: AskRelay }
): Promise<{ loaded?: Loaded; event?: ListEvent; refusal?: Refusal; missed?: string }> {
  const { read } = await readOwnList(pubkey, kind, { ask, lookup: [...ndk.explicitRelayUrls], d });
  const refusal = readRefusal(kind, read);
  if (refusal) return { event: read.base, refusal };
  const missed =
    read.answered < read.asked
      ? `Only ${read.answered} of your ${read.asked} relays answered, so this may be an older copy of your ${listName(kind)}. Check it before you save.`
      : undefined;
  return { event: read.base, loaded: loadedFrom(read.base), missed };
}

/**
 * -> the signed and sent event. Throws ListNotSaved (nothing signed) when refused. `.latest` is set only when the page
 * should show the relays' copy instead: enough relays answered and theirs is newer than the loaded one. In every other
 * case the page keeps what it has; refilling it from an older copy would let the next save publish that.
 */
export async function saveOwnAddressable(ndk: NDK, opts: AddressableSave): Promise<NDKEvent> {
  const pubkey = ndk.activeUser?.pubkey;
  if (!pubkey) throw new Error('Not logged in.');
  const { read, writeRelays } = await readOwnList(pubkey, opts.kind, {
    ask: opts.ask,
    lookup: [...ndk.explicitRelayUrls],
    d: opts.d,
  });
  const refusal = addressableRefusal(opts.kind, read, opts.loaded);
  if (refusal) {
    const reload =
      refusal.code === 'changed' || (refusal.code === 'notLoaded' && !readRefusal(opts.kind, read));
    throw new ListNotSaved(refusal, reload ? read.base : undefined);
  }

  const { tags, content } = opts.build(read.base);
  const event = new NDKEvent(ndk);
  event.kind = opts.kind as NDKKind;
  event.tags = tags;
  event.content = content;
  event.created_at = nextCreatedAt(read.base);
  await event.sign();
  if (event.pubkey !== pubkey)
    throw new Error('Your signer signed with a different key. Nothing was sent.');

  const urls = [...new Set([...writeRelays, ...ndk.explicitRelayUrls])];
  const published = await event.publish(NDKRelaySet.fromRelayUrls(urls, ndk));
  if (!published.size) throw new Error(`No relay took it (0 of ${urls.length}).`);
  return event;
}
