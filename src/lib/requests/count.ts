// NIP-45 COUNT through NDK's own relay connections (so the Phase 1 gate and damus budget apply). A relay that doesn't
// support COUNT answers CLOSED or NOTICE, which NDK drops, so every ask is raced against a timeout and its pending
// entry removed (a stuck entry would also keep the relay from being parked while the tab is hidden).
import type NDK from '@nostr-dev-kit/ndk';
import { NDKRelaySet, type NDKFilter, type NDKRelay } from '@nostr-dev-kit/ndk';
import { asidePool, isOwnRelay, relayForAsk } from '../relays/asidePool.ts';
import { bestCount, withinOrNull } from './countBest.ts';

export const COUNT_WAIT_MS = 4000;

interface CountConnectivity {
  count(filters: NDKFilter[], params: { id?: string }): Promise<number>;
  openCountRequests?: Map<string, unknown>;
}

const ready = (relay: NDKRelay, ms: number) =>
  relay.status >= 5
    ? Promise.resolve(true)
    : withinOrNull(new Promise<boolean>((res) => relay.once('ready', () => res(true))), ms).then(
        (ok) => !!ok
      );

/** Subscription options for the first of `urls` that is connected (`countOn` has just tried them), else the first. */
export function onFirstUp(ndk: NDK, urls: string[]) {
  const relays = urls.map((url) => relayForAsk(ndk, url)).filter((r) => r !== null);
  const relay = relays.find((r) => r.status >= 5) ?? relays[0];
  if (!relay) return {};
  const pool = isOwnRelay(ndk, relay.url) ? ndk.pool : asidePool(ndk);
  return { relaySet: new NDKRelaySet(new Set([relay]), ndk, pool), pool };
}

let serial = 0;

/** The highest COUNT any of `urls` answered for `filter`, or null when none supports it (caller counts events). */
export async function countOn(
  ndk: NDK,
  urls: string[],
  filter: NDKFilter,
  ms = COUNT_WAIT_MS
): Promise<number | null> {
  const answers = await Promise.all(
    urls.map(async (url) => {
      const relay = relayForAsk(ndk, url);
      if (!relay || !(await ready(relay, ms))) return null;
      const c = (relay as unknown as { connectivity: CountConnectivity }).connectivity;
      const id = `mns-count-${++serial}`;
      try {
        return await withinOrNull(c.count([filter], { id }), ms);
      } finally {
        c.openCountRequests?.delete(id);
      }
    })
  );
  return bestCount(answers);
}
