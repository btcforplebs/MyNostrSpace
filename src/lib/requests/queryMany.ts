// Several filters asked as ONE REQ per relay (NIP-01 allows many filters in a REQ; Nostr Vault web-vault
// query-many.js), then the answer split back by filter. Each REQ counts against a relay's subscription cap, and
// asking one after another adds a round trip per filter: the profile page's six tab checks were six sequential REQs.
import { matchFilter, type Filter } from 'nostr-tools/filter';

interface EventLike {
  id: string;
  kind: number;
  pubkey: string;
  created_at: number;
  tags: string[][];
  content: string;
}

/** The events matching each filter, in filter order. An event matching several filters is in each of them. A
 *  filter's `limit`/`since`/`until` are the relay's business; only what it can be checked on is checked here. */
export function splitByFilter<E>(events: Iterable<E>, filters: Filter[]): E[][] {
  const out = filters.map(() => [] as E[]);
  for (const e of events) {
    filters.forEach((f, i) => {
      const checkable: Filter & { search?: string } = { ...f };
      delete checkable.limit;
      delete checkable.search;
      if (matchFilter(checkable, e as unknown as EventLike as never)) out[i].push(e);
    });
  }
  return out;
}
