// NIP-57 zaps checked at every step (src/lib/zaps/). Throwaway keys; the network is a fake fetch; nothing is paid.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import NDK, { NDKPrivateKeySigner } from '@nostr-dev-kit/ndk';
import {
  bech32Decode,
  bolt11AmountMsats,
  bolt11DescriptionHash,
  checkInvoice,
  invoiceCommits,
  checkPayInfo,
  encodeLnurl,
  payEndpoint,
  readReceipt,
  sha256Hex,
  walletPubkeyOf,
  zapRequestTemplate,
} from '../src/lib/zaps/zaps.ts';
import { requestZapInvoice } from '../src/lib/zaps/requestZap.ts';

// ---- a BOLT11 encoder for tests (amount + description hash; the signature words are filler) ----
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function polymod(v: number[]) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let c = 1;
  for (const x of v) {
    const b = c >> 25;
    c = ((c & 0x1ffffff) << 5) ^ x;
    for (let i = 0; i < 5; i++) if ((b >> i) & 1) c ^= G[i];
  }
  return c;
}
const expand = (h: string) => [
  ...[...h].map((c) => c.charCodeAt(0) >> 5),
  0,
  ...[...h].map((c) => c.charCodeAt(0) & 31),
];
const toWords = (bytes: Uint8Array) => {
  let acc = 0,
    bits = 0;
  const out: number[] = [];
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out.push((acc >> bits) & 31);
    }
  }
  if (bits) out.push((acc << (5 - bits)) & 31);
  return out;
};
const hexBytes = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));
function invoice(hrpAmount: string, descHashHex: string): string {
  const hrp = `lnbc${hrpAmount}`;
  const ts = Array.from({ length: 7 }, (_, i) => (1_800_000_000 >> (5 * (6 - i))) & 31);
  const field = (type: number, data: number[]) => [
    type,
    data.length >> 5,
    data.length & 31,
    ...data,
  ];
  const words = [
    ...ts,
    ...field(1, toWords(hexBytes('11'.repeat(32)))),
    ...field(23, toWords(hexBytes(descHashHex))),
    ...Array(104).fill(3),
  ];
  const mod = polymod([...expand(hrp), ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  const chk = Array.from({ length: 6 }, (_, i) => (mod >> (5 * (5 - i))) & 31);
  return hrp + '1' + [...words, ...chk].map((w) => CHARSET[w]).join('');
}

const zapper = generateSecretKey();
const wallet = generateSecretKey();
const WALLET = getPublicKey(wallet);
const RECIPIENT = getPublicKey(generateSecretKey());
const NOTE = 'e'.repeat(64);

test('where to pay: lud16, lud06 (bech32 LNURL), https only', () => {
  assert.deepEqual(
    payEndpoint({ lud16: 'Alice@Example.com' })?.url,
    'https://example.com/.well-known/lnurlp/alice'
  );
  const lnurl = encodeLnurl('https://pay.example/lnurlp/bob');
  assert.equal(
    new TextDecoder().decode(
      Uint8Array.from(
        (() => {
          const d = bech32Decode(lnurl)!;
          let a = 0,
            b = 0;
          const o: number[] = [];
          for (const w of d.words) {
            a = (a << 5) | w;
            b += 5;
            while (b >= 8) {
              b -= 8;
              o.push((a >> b) & 255);
            }
          }
          return o;
        })()
      )
    ),
    'https://pay.example/lnurlp/bob'
  );
  assert.equal(payEndpoint({ lud06: lnurl })?.url, 'https://pay.example/lnurlp/bob');
  assert.equal(
    payEndpoint({ lud06: `lightning:${lnurl.toUpperCase()}` })?.url,
    'https://pay.example/lnurlp/bob'
  );
  assert.equal(payEndpoint({ lud06: encodeLnurl('http://pay.example/x') }), null);
  assert.equal(payEndpoint({ lud06: encodeLnurl('https://127.0.0.1/x') }), null);
  assert.equal(
    payEndpoint({ lud06: lnurl.slice(0, -1) + (lnurl.endsWith('q') ? 'p' : 'q') }),
    null
  ); // bad checksum
  assert.equal(payEndpoint({ lud16: 'not an address' }), null);
  assert.equal(payEndpoint({}), null);
});

test('the wallet must take zaps and this amount', () => {
  const ok = {
    tag: 'payRequest',
    callback: 'https://pay.example/cb',
    allowsNostr: true,
    nostrPubkey: WALLET,
    minSendable: 1000,
    maxSendable: 1e9,
  };
  assert.deepEqual(checkPayInfo(ok, 21000), { callback: ok.callback, nostrPubkey: WALLET });
  assert.throws(() => checkPayInfo({ ...ok, allowsNostr: false }, 21000), /doesn't support zaps/);
  assert.throws(() => checkPayInfo({ ...ok, nostrPubkey: 'x' }, 21000), /doesn't support zaps/);
  assert.throws(
    () => checkPayInfo({ ...ok, callback: 'http://pay.example/cb' }, 21000),
    /payment endpoint/
  );
  assert.throws(() => checkPayInfo(ok, 500), /smallest/);
  assert.throws(() => checkPayInfo(ok, 2e9), /largest/);
  assert.throws(() => checkPayInfo({ status: 'ERROR', reason: 'nope' }, 1000), /nope/);
  assert.equal(walletPubkeyOf(ok), WALLET);
  assert.equal(walletPubkeyOf({ ...ok, allowsNostr: false }), null);
});

test('bolt11 amounts', () => {
  const h = 'aa'.repeat(32);
  assert.equal(bolt11AmountMsats(invoice('210n', h)), 21_000);
  assert.equal(bolt11AmountMsats(invoice('1m', h)), 100_000_000);
  assert.equal(bolt11AmountMsats(invoice('25u', h)), 2_500_000);
  assert.equal(bolt11AmountMsats(invoice('10p', h)), 1);
  assert.equal(bolt11AmountMsats(invoice('1p', h)), null); // sub-msat
  assert.equal(bolt11AmountMsats(invoice('', h)), null); // no amount
  assert.equal(bolt11DescriptionHash(invoice('210n', h)), h);
  assert.equal(bolt11AmountMsats('lnbc210n1garbage'), null);
});

test('the invoice must be for exactly this amount; the description hash is reported, not required', () => {
  const zr = '{"kind":9734}';
  const h = sha256Hex(zr);
  assert.equal(checkInvoice(invoice('210n', h), 21_000), invoice('210n', h));
  assert.throws(() => checkInvoice(invoice('2100n', h), 21_000), /210 sats, not 21/);
  assert.throws(() => checkInvoice(invoice('', h), 21_000), /no set amount/);
  assert.throws(() => checkInvoice(undefined, 21_000), /didn't send an invoice/);
  // primal.net-style: an h that isn't our request's hash is still payable at the right amount
  assert.equal(
    checkInvoice(invoice('210n', 'bb'.repeat(32)), 21_000),
    invoice('210n', 'bb'.repeat(32))
  );
  assert.equal(invoiceCommits(invoice('210n', h), zr), true);
  assert.equal(invoiceCommits(invoice('210n', 'bb'.repeat(32)), zr), false);
});

function receipt(
  o: {
    askMsats?: number;
    invoiceAmount?: string;
    tamper?: boolean;
    otherHash?: boolean;
    p?: string;
    e?: string;
    signer?: Uint8Array;
    amountTag?: string;
  } = {}
) {
  const zr = finalizeEvent(
    zapRequestTemplate({
      recipient: RECIPIENT,
      amountMsats: o.askMsats ?? 21_000,
      relays: ['wss://r.example'],
      lnurl: 'lnurl1x',
      eventId: o.e ?? NOTE,
      comment: 'great post',
    }),
    zapper
  );
  const zrJson = JSON.stringify(o.tamper ? { ...zr, content: 'edited' } : zr);
  const tags = [
    ['p', o.p ?? RECIPIENT],
    ['e', NOTE],
    [
      'bolt11',
      invoice(o.invoiceAmount ?? '210n', o.otherHash ? 'cc'.repeat(32) : sha256Hex(zrJson)),
    ],
    ['description', zrJson],
  ];
  if (o.amountTag) tags.push(['amount', o.amountTag]);
  return finalizeEvent({ kind: 9735, created_at: 1, tags, content: '' }, o.signer ?? wallet);
}

test('a receipt counts only when it holds up', () => {
  const W = { walletPubkey: WALLET };
  const ok = readReceipt(receipt(), { ...W, recipient: RECIPIENT, eventId: NOTE });
  assert.deepEqual(ok, {
    sender: getPublicKey(zapper),
    recipient: RECIPIENT,
    msats: 21_000,
    comment: 'great post',
    eventId: NOTE,
  });
  // the amount is the invoice's, whatever a receipt's own tag says
  assert.equal(readReceipt(receipt({ amountTag: '1000000000000' }), W)?.msats, 21_000);
  assert.equal(readReceipt(receipt({ invoiceAmount: '2100n' }), W), null); // invoice != what the request asked
  assert.equal(readReceipt(receipt({ otherHash: true }), W)?.msats, 21_000); // a wallet's own h is not required
  assert.equal(readReceipt(receipt({ tamper: true }), W), null); // the zap request's signature doesn't hold
  assert.equal(readReceipt(receipt({ signer: zapper }), W), null); // not the recipient's wallet
  assert.equal(readReceipt(receipt({ p: 'f'.repeat(64) }), W), null); // receipt p != request p
  assert.equal(readReceipt(receipt(), { ...W, recipient: 'f'.repeat(64) }), null);
  assert.equal(readReceipt(receipt(), { ...W, eventId: 'f'.repeat(64) }), null);
  assert.equal(readReceipt({ kind: 1, tags: [] }, W), null);
  // no wallet key known: nothing counts, even a genuine receipt
  assert.equal(readReceipt(receipt(), { walletPubkey: null }), null);
  assert.equal(readReceipt(receipt(), { walletPubkey: '' }), null);
});

test('a forged receipt (two throwaway keys, no amount tag, any checksummed invoice) never counts (Tron, PR 13)', () => {
  const attacker = generateSecretKey();
  const fakeWallet = generateSecretKey();
  const zr = finalizeEvent(
    {
      kind: 9734,
      created_at: 1,
      content: 'a million sats!',
      tags: [
        ['p', RECIPIENT],
        ['relays', 'wss://r.example'],
      ],
    },
    attacker
  );
  const json = JSON.stringify(zr);
  const forged = finalizeEvent(
    {
      kind: 9735,
      created_at: 1,
      content: '',
      tags: [
        ['p', RECIPIENT],
        ['bolt11', invoice('10m', sha256Hex(json))],
        ['description', json],
      ],
    },
    fakeWallet
  );
  assert.equal(bolt11AmountMsats(invoice('10m', 'aa'.repeat(32))), 1_000_000_000); // what it would have counted
  assert.equal(readReceipt(forged, { walletPubkey: null }), null);
  assert.equal(readReceipt(forged, { walletPubkey: WALLET }), null);
});

test('requestZapInvoice: refuses an invoice for another amount; accepts the right one', async () => {
  const ndk = new NDK({ signer: NDKPrivateKeySigner.generate() }); // throwaway
  ndk.activeUser = await ndk.signer!.user();
  let lie = true;
  const urls: string[] = [];
  const fetch = (async (url: string) => {
    urls.push(url);
    if (url.startsWith('https://example.com/.well-known/lnurlp/alice'))
      return {
        json: async () => ({
          tag: 'payRequest',
          callback: 'https://example.com/cb',
          allowsNostr: true,
          nostrPubkey: WALLET,
          minSendable: 1000,
          maxSendable: 1e9,
        }),
      };
    const zr = new URL(url).searchParams.get('nostr')!;
    return { json: async () => ({ pr: invoice(lie ? '2100n' : '210n', sha256Hex(zr)) }) };
  }) as unknown as typeof globalThis.fetch;
  const ask = {
    recipient: RECIPIENT,
    profile: { lud16: 'alice@example.com' },
    amountSats: 21,
    eventId: NOTE,
    relays: Array.from({ length: 20 }, (_, i) => `wss://r${i}.example`),
  };
  await assert.rejects(requestZapInvoice(ndk, ask, fetch), /210 sats, not 21/);
  lie = false;
  const { pr, zapRequest } = await requestZapInvoice(ndk, ask, fetch);
  assert.equal(bolt11AmountMsats(pr), 21_000);
  assert.equal(zapRequest.kind, 9734);
  assert.equal(zapRequest.tags.find((t) => t[0] === 'relays')!.length, 9); // at most 8 relays
  assert.match(zapRequest.tags.find((t) => t[0] === 'lnurl')![1], /^lnurl1/); // bech32, not the address
  const cb = new URL(urls.at(-1)!);
  assert.equal(cb.searchParams.get('amount'), '21000');
  await assert.rejects(requestZapInvoice(ndk, { ...ask, profile: {} }, fetch), /Lightning address/);
});

test("wallet keys: looked up once per recipient; an answer that didn't come is asked again", async () => {
  const { walletPubkeyFor } = await import('../src/lib/zaps/walletKeys.ts');
  const R = getPublicKey(generateSecretKey());
  let calls = 0;
  let up = false;
  const fakeNdk = { getUser: () => ({ profile: { lud16: 'carol@example.com' } }) } as never;
  const fetch = (async () => {
    calls++;
    if (!up) throw new Error('down');
    return { json: async () => ({ allowsNostr: true, nostrPubkey: WALLET }) };
  }) as unknown as typeof globalThis.fetch;
  assert.equal(await walletPubkeyFor(fakeNdk, R, fetch), null);
  await new Promise((r) => setImmediate(r));
  up = true;
  assert.equal(await walletPubkeyFor(fakeNdk, R, fetch), WALLET);
  assert.equal(await walletPubkeyFor(fakeNdk, R, fetch), WALLET);
  assert.equal(calls, 2);
});
