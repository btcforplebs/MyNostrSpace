// NIP-57 zaps, checked at every step. Pure (no NDK, no network), tested with `node --test` and throwaway keys.
// - Where to pay: lud16 (name@domain) or lud06 (a bech32 LNURL, which was fetched as if it were a URL), https only.
// - The LNURL-pay answer must say it takes zaps (allowsNostr + a nostrPubkey) and allow the amount.
// - The invoice must be for exactly the amount asked: a service can't hand back a bigger invoice.
// - A zap receipt (kind 9735) counts only when it was signed by the recipient's LNURL wallet key (REQUIRED: without
//   it anyone can make a receipt of any size with two throwaway keys and a checksummed fake invoice; Tron, PR 13),
//   its description is a validly signed zap request for that recipient, and its invoice's amount matches what that
//   request asked. Its own "amount" tag is never read.
// NIP-57 also says the invoice's description hash is sha256(zap request). That is NOT required here: measured
// 2026-11-28, primal.net's wallet (the largest zap provider) answers fresh invoices with an h that doesn't match,
// zaps.lol and others send no h at all, and of 150 real receipts on primal only 61 had a matching h. Requiring it
// would refuse to zap their users and drop most real zaps from counts. `committed` reports it instead.
import { sha256 } from '@noble/hashes/sha2.js';
import { verifyEvent, type Event } from 'nostr-tools/pure';

const HEX64 = /^[0-9a-f]{64}$/;

// ---- bech32 (BIP-173), enough for LNURL and BOLT11 ----
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function polymod(values: number[]) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= G[i];
  }
  return chk;
}
const hrpExpand = (hrp: string) => [
  ...[...hrp].map((c) => c.charCodeAt(0) >> 5),
  0,
  ...[...hrp].map((c) => c.charCodeAt(0) & 31),
];

/** -> { hrp, words } (checksum checked, checksum words dropped), or null. */
export function bech32Decode(s: string): { hrp: string; words: number[] } | null {
  const str = s.trim();
  if (str !== str.toLowerCase() && str !== str.toUpperCase()) return null;
  const lower = str.toLowerCase();
  const pos = lower.lastIndexOf('1');
  if (pos < 1 || pos + 7 > lower.length) return null;
  const hrp = lower.slice(0, pos);
  const words: number[] = [];
  for (const c of lower.slice(pos + 1)) {
    const v = CHARSET.indexOf(c);
    if (v < 0) return null;
    words.push(v);
  }
  if (polymod([...hrpExpand(hrp), ...words]) !== 1) return null;
  return { hrp, words: words.slice(0, -6) };
}

/** 5-bit words -> bytes (incomplete trailing bits dropped). */
export function fromWords(words: number[]): Uint8Array {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const w of words) {
    acc = (acc << 5) | w;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

// ---- where to pay ----
const loopback = (h: string) =>
  h === 'localhost' || h === '[::1]' || /^127\./.test(h) || /^(10|192\.168)\./.test(h);
const httpsOk = (url: string) => {
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' && !!u.hostname && !loopback(u.hostname) && !u.username && !u.password
    );
  } catch {
    return false;
  }
};

/** The LNURL-pay endpoint for a profile's lud16 or lud06, https only. -> { url, lnurl (bech32 to put in the request) } */
export function payEndpoint(profile: {
  lud16?: unknown;
  lud06?: unknown;
}): { url: string; lnurl: string } | null {
  const lud16 = typeof profile.lud16 === 'string' ? profile.lud16.trim() : '';
  if (lud16) {
    const m = /^([a-z0-9\-_.+]+)@([a-z0-9\-.]+\.[a-z]{2,})$/i.exec(lud16);
    if (m) {
      const url = `https://${m[2].toLowerCase()}/.well-known/lnurlp/${m[1].toLowerCase()}`;
      if (httpsOk(url)) return { url, lnurl: encodeLnurl(url) };
    }
  }
  const lud06 = typeof profile.lud06 === 'string' ? profile.lud06.trim() : '';
  if (lud06) {
    const d = bech32Decode(lud06.replace(/^lightning:/i, ''));
    if (d?.hrp === 'lnurl') {
      const url = new TextDecoder().decode(fromWords(d.words));
      if (httpsOk(url)) return { url, lnurl: lud06.replace(/^lightning:/i, '').toLowerCase() };
    }
  }
  return null;
}

function toWords(bytes: Uint8Array): number[] {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out.push((acc >> bits) & 31);
    }
  }
  if (bits > 0) out.push((acc << (5 - bits)) & 31);
  return out;
}
/** A URL as a bech32 LNURL (the `lnurl` tag of a zap request). */
export function encodeLnurl(url: string): string {
  const words = toWords(new TextEncoder().encode(url));
  const values = [...hrpExpand('lnurl'), ...words, 0, 0, 0, 0, 0, 0];
  const mod = polymod(values) ^ 1;
  const checksum = Array.from({ length: 6 }, (_, i) => (mod >> (5 * (5 - i))) & 31);
  return 'lnurl1' + [...words, ...checksum].map((w) => CHARSET[w]).join('');
}

// ---- the LNURL-pay answer ----
export interface PayInfo {
  callback: string;
  nostrPubkey: string;
}

/** The LNURL-pay answer, checked for a zap of `amountMsats`. Throws a sentence saying why it can't be zapped. */
export function checkPayInfo(data: unknown, amountMsats: number): PayInfo {
  const d = (data ?? {}) as Record<string, unknown>;
  if (d.status === 'ERROR') throw new Error(`Their wallet said: ${String(d.reason ?? 'error')}`);
  if (d.tag !== 'payRequest' || typeof d.callback !== 'string' || !httpsOk(d.callback))
    throw new Error("Their Lightning address didn't answer as a payment endpoint.");
  if (d.allowsNostr !== true || typeof d.nostrPubkey !== 'string' || !HEX64.test(d.nostrPubkey))
    throw new Error("Their Lightning address doesn't support zaps (NIP-57).");
  const min = Number(d.minSendable),
    max = Number(d.maxSendable);
  if (Number.isFinite(min) && amountMsats < min)
    throw new Error(`The smallest zap they take is ${Math.ceil(min / 1000)} sats.`);
  if (Number.isFinite(max) && amountMsats > max)
    throw new Error(`The largest zap they take is ${Math.floor(max / 1000)} sats.`);
  return { callback: d.callback, nostrPubkey: d.nostrPubkey };
}

/** The key that signs this address's zap receipts (its LNURL-pay nostrPubkey), or null. */
export function walletPubkeyOf(data: unknown): string | null {
  const d = (data ?? {}) as Record<string, unknown>;
  return d.allowsNostr === true && typeof d.nostrPubkey === 'string' && HEX64.test(d.nostrPubkey)
    ? d.nostrPubkey
    : null;
}

/** The kind 9734 to sign. `relays`: where the receipt should go (at most 8). */
export function zapRequestTemplate(o: {
  recipient: string;
  amountMsats: number;
  relays: string[];
  lnurl: string;
  eventId?: string;
  aTag?: string;
  kind?: number;
  comment?: string;
  now?: number;
}) {
  const tags: string[][] = [
    ['p', o.recipient],
    ['amount', String(o.amountMsats)],
    ['relays', ...o.relays.filter((r) => /^wss:\/\//i.test(r)).slice(0, 8)],
    ['lnurl', o.lnurl],
  ];
  if (o.eventId) tags.push(['e', o.eventId]);
  if (o.aTag) tags.push(['a', o.aTag]);
  if (o.kind !== undefined) tags.push(['k', String(o.kind)]);
  return {
    kind: 9734,
    created_at: o.now ?? Math.floor(Date.now() / 1000),
    content: o.comment ?? '',
    tags,
  };
}

// ---- BOLT11 ----
const MULT: Record<string, number> = { m: 1e8, u: 1e5, n: 100 }; // msats per unit of BTC/1000, /1e6, /1e9

/** An invoice's amount in msats, or null when it has none (or isn't one). */
export function bolt11AmountMsats(pr: string): number | null {
  const d = bech32Decode(pr.replace(/^lightning:/i, ''));
  if (!d) return null;
  const m = /^ln(?:bc|tb|bcrt|sb)(\d+)([munp]?)$/.exec(d.hrp);
  if (!m) return null;
  const n = Number(m[1]);
  if (!m[2]) return n * 1e11;
  if (m[2] === 'p') return n % 10 === 0 ? n / 10 : null;
  return n * MULT[m[2]];
}

/** The invoice's description hash (tag h), hex, or null. */
export function bolt11DescriptionHash(pr: string): string | null {
  const d = bech32Decode(pr.replace(/^lightning:/i, ''));
  if (!d) return null;
  const w = d.words.slice(0, -104); // the 65-byte signature is the last 104 words
  for (let i = 7; i + 3 <= w.length; ) {
    const type = w[i],
      len = (w[i + 1] << 5) | w[i + 2];
    const data = w.slice(i + 3, i + 3 + len);
    if (type === 23 && len === 52)
      return [...fromWords(data)].map((b) => b.toString(16).padStart(2, '0')).join('');
    i += 3 + len;
  }
  return null;
}

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
export const sha256Hex = (text: string) => hex(sha256(new TextEncoder().encode(text)));

/** Whether the invoice commits to this zap request (NIP-57's description hash). Informational: see the top. */
export const invoiceCommits = (pr: string, zapRequestJson: string) =>
  bolt11DescriptionHash(pr) === sha256Hex(zapRequestJson);

/** The invoice the wallet sent, checked against what was asked: exactly the amount. Throws a sentence otherwise. */
export function checkInvoice(pr: unknown, amountMsats: number): string {
  if (typeof pr !== 'string') throw new Error("Their wallet didn't send an invoice.");
  const amt = bolt11AmountMsats(pr);
  if (amt !== amountMsats)
    throw new Error(
      `Their wallet sent an invoice for ${amt === null ? 'no set amount' : `${amt / 1000} sats`}, not ${amountMsats / 1000}. It wasn't paid.`
    );
  return pr;
}

// ---- receipts ----
const fields = (e: Event): Event => ({
  id: e.id,
  pubkey: e.pubkey,
  created_at: e.created_at,
  kind: e.kind,
  tags: e.tags,
  content: e.content,
  sig: e.sig,
});

export interface ZapReceipt {
  /** Who zapped (the zap request's signer). */
  sender: string;
  recipient: string;
  msats: number;
  comment: string;
  eventId?: string;
}

/**
 * A kind 9735 as a zap, or null when it doesn't hold up. `walletPubkey`: the recipient's LNURL nostrPubkey
 * (walletKeys.ts). Required: when it isn't known nothing counts (null -> null).
 */
export function readReceipt(
  receipt: { kind?: number; pubkey?: string; tags: string[][] },
  {
    walletPubkey,
    recipient,
    eventId,
  }: { walletPubkey: string | null; recipient?: string; eventId?: string }
): ZapReceipt | null {
  if (receipt?.kind !== 9735) return null;
  if (!walletPubkey || !HEX64.test(walletPubkey) || receipt.pubkey !== walletPubkey) return null;
  const tag = (k: string) => receipt.tags.find((t) => t[0] === k)?.[1];
  const description = tag('description');
  const pr = tag('bolt11');
  if (!description || !pr) return null;
  let zr: Event;
  try {
    zr = JSON.parse(description);
  } catch {
    return null;
  }
  try {
    if (zr?.kind !== 9734 || !verifyEvent(fields(zr))) return null;
  } catch {
    return null;
  }
  const zrTag = (k: string) => zr.tags.find((t) => t[0] === k)?.[1];
  const p = zrTag('p');
  if (!p || !HEX64.test(p) || tag('p') !== p) return null;
  if (recipient && p !== recipient) return null;
  const e = zrTag('e');
  if (eventId && e !== eventId) return null;
  const msats = bolt11AmountMsats(pr);
  if (!msats) return null;
  const asked = zrTag('amount');
  if (asked !== undefined && Number(asked) !== msats) return null;
  return { sender: zr.pubkey, recipient: p, msats, comment: zr.content ?? '', eventId: e };
}
