// The key each recipient's wallet signs zap receipts with (their LNURL-pay `nostrPubkey`), looked up once per
// recipient per page load and shared by note stats, profile totals and live chat. A receipt not signed by it isn't
// counted or shown (zaps.ts readReceipt): anyone can publish a 9735, and only the recipient's wallet key proves one.
import type NDK from '@nostr-dev-kit/ndk';
import { payEndpoint, walletPubkeyOf } from './zaps.ts';

export const WALLET_LOOKUP_MS = 4000;

const known = new Map<string, Promise<string | null>>();

/** The recipient's wallet key, or null when it can't be known (no Lightning address, no answer in time). */
export function walletPubkeyFor(
  ndk: NDK,
  recipient: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)
): Promise<string | null> {
  let p = known.get(recipient);
  if (!p) {
    p = (async () => {
      const user = ndk.getUser({ pubkey: recipient });
      if (!user.profile)
        await Promise.race([user.fetchProfile().catch(() => null), sleep(WALLET_LOOKUP_MS)]);
      const endpoint = payEndpoint(user.profile ?? {});
      if (!endpoint) return null;
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), WALLET_LOOKUP_MS);
      try {
        return walletPubkeyOf(await (await fetchImpl(endpoint.url, { signal: ctl.signal })).json());
      } catch {
        return null;
      } finally {
        clearTimeout(t);
      }
    })();
    known.set(recipient, p);
    // An answer that didn't come is asked again next time, not remembered as "no wallet".
    p.then((k) => {
      if (k === null) known.delete(recipient);
    });
  }
  return p;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
