// Asking a recipient's wallet for a zap invoice (NIP-57), every step checked by zaps.ts. Nothing is paid here: the
// caller hands the invoice to the user's wallet (window.nostr.zap / WebLN) or shows it.
import type NDK from '@nostr-dev-kit/ndk';
import { NDKEvent } from '@nostr-dev-kit/ndk';
import {
  checkInvoice,
  checkPayInfo,
  payEndpoint,
  zapRequestTemplate,
  type PayInfo,
} from './zaps.ts';

export interface ZapAsk {
  recipient: string;
  profile: { lud16?: unknown; lud06?: unknown } | undefined;
  amountSats: number;
  eventId?: string;
  aTag?: string;
  kind?: number;
  comment?: string;
  /** Where the wallet should publish the receipt (at most 8 are sent). */
  relays: string[];
}

export async function requestZapInvoice(
  ndk: NDK,
  ask: ZapAsk,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)
): Promise<{ pr: string; zapRequest: NDKEvent; payInfo: PayInfo }> {
  const amountMsats = Math.round(ask.amountSats * 1000);
  if (!Number.isInteger(amountMsats) || amountMsats <= 0) throw new Error('Invalid amount');
  const me = ndk.activeUser?.pubkey;
  if (!me) throw new Error('You need to be signed in to zap.');
  const endpoint = payEndpoint(ask.profile ?? {});
  if (!endpoint) throw new Error("This user hasn't set up a Lightning address that can be zapped.");

  const payInfo = checkPayInfo(await (await fetchImpl(endpoint.url)).json(), amountMsats);

  const zapRequest = new NDKEvent(
    ndk,
    zapRequestTemplate({ ...ask, amountMsats, lnurl: endpoint.lnurl })
  );
  await zapRequest.sign();
  if (zapRequest.pubkey !== me)
    throw new Error('Your signer signed as another account, so nothing was asked.');
  // Per NIP-57 the 9734 is not published: it goes to the wallet, which publishes the 9735 receipt.
  const zapRequestJson = JSON.stringify(zapRequest.rawEvent());

  const cb = new URL(payInfo.callback);
  cb.searchParams.set('amount', String(amountMsats));
  cb.searchParams.set('nostr', zapRequestJson);
  cb.searchParams.set('lnurl', endpoint.lnurl);
  const answer = (await (await fetchImpl(cb.toString())).json()) as {
    pr?: unknown;
    status?: string;
    reason?: string;
  };
  if (answer?.status === 'ERROR') throw new Error(`Their wallet said: ${answer.reason ?? 'error'}`);
  const pr = checkInvoice(answer?.pr, amountMsats);
  return { pr, zapRequest, payInfo };
}
