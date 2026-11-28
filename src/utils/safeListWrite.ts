// Signing and sending one of the account's own lists (kind 3 / 10000 / 10002 / 10050) by the safe-list rule:
// re-read from the relays right before signing, refuse when the read isn't trustworthy or the edit would wipe the
// list, date it after the old copy, and send it to the account's write relays plus purplepag.es.
import { NDKEvent, NDKRelaySet, type NDKKind } from '@nostr-dev-kit/ndk';
import type NDK from '@nostr-dev-kit/ndk';
import {
  INDEX_RELAY,
  ListNotSaved,
  listRefusal,
  nextCreatedAt,
  type ListEvent,
  type ListRead,
} from './listSafety.ts';
import { readOwnList, type AskRelay } from './listRead.ts';

export interface SafeListEdit {
  tags: string[][];
  content: string;
}

export interface SafeListOptions {
  kind: 3 | 10000 | 10002 | 10050;
  /** Builds the new list from the fresh copy (undefined = none on the relays). Return null when there is nothing
   *  to change (e.g. already following): nothing is signed. */
  edit: (base: ListEvent | undefined) => SafeListEdit | null;
  /** The copy the page loaded and the edit was made on, when the page tracks one (see readRefusal). */
  previous?: Pick<ListEvent, 'id'> | null;
  /** How many entries the app shows for this list. */
  appCount?: number;
  ask?: AskRelay;
}

export type SafeListResult =
  | { status: 'published'; event: NDKEvent; read: ListRead }
  | { status: 'unchanged'; read: ListRead };

/** Throws ListNotSaved (nothing signed) when the rule refuses; other errors when signing or sending fails. */
export async function writeSafeList(ndk: NDK, opts: SafeListOptions): Promise<SafeListResult> {
  const pubkey = ndk.activeUser?.pubkey;
  if (!pubkey) throw new Error('Not logged in.');
  const { read, writeRelays } = await readOwnList(pubkey, opts.kind, {
    ask: opts.ask,
    lookup: [...ndk.explicitRelayUrls],
  });
  const edit = opts.edit(read.base);
  if (!edit) return { status: 'unchanged', read };
  const refusal = listRefusal({
    kind: opts.kind,
    read,
    tags: edit.tags,
    content: edit.content,
    previous: opts.previous,
    appCount: opts.appCount,
  });
  if (refusal) throw new ListNotSaved(refusal, read.base);

  const event = new NDKEvent(ndk);
  event.kind = opts.kind as NDKKind;
  event.tags = edit.tags;
  event.content = edit.content;
  event.created_at = nextCreatedAt(read.base);
  await event.sign();
  if (event.pubkey !== pubkey)
    throw new Error('Your signer signed with a different key. Nothing was sent.');

  const urls = [...new Set([...writeRelays, INDEX_RELAY])];
  const published = await event.publish(NDKRelaySet.fromRelayUrls(urls, ndk));
  if (!published.size) throw new Error(`No relay took it (0 of ${urls.length}).`);
  return { status: 'published', event, read };
}
