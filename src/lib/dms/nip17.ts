// NIP-17 private messages (NIP-59 gift wraps), ported from Nostr Vault web-vault net/dms.js. The message (a kind 14
// "rumor", never signed) is sealed (kind 13, NIP-44 to the other person, SIGNED by the user through their signer),
// then wrapped (kind 1059, NIP-44 again, signed by a throwaway key) for each recipient: the other person, and the
// user for their own copy. Relays see only a throwaway key and the recipient. Pure: the user's crypto and signing
// are passed in, so `node --test` runs it with throwaway keys.
import {
  finalizeEvent,
  generateSecretKey,
  getEventHash,
  verifyEvent,
  type Event,
} from 'nostr-tools/pure';
import * as nip44 from 'nostr-tools/nip44';

const HEX64 = /^[0-9a-f]{64}$/;
const now = () => Math.floor(Date.now() / 1000);
/** NIP-59: a seal's and a wrap's created_at is up to two days in the past, so timing says nothing. */
export const randomPast = (at = now()) => at - Math.floor(Math.random() * 2 * 86400);
/** verifyEvent on the event's own fields only: nostr-tools trusts a "verified" mark an object carries (finalizeEvent
 *  sets one, and `{ ...event }` copies it), so a copy of a signed event with another sig would pass. */
const verifiedCopy = (e: Event) =>
  verifyEvent({
    id: e.id,
    pubkey: e.pubkey,
    created_at: e.created_at,
    kind: e.kind,
    tags: e.tags,
    content: e.content,
    sig: e.sig,
  });
const pTag = (tags: string[][] | undefined, not?: string) =>
  (tags ?? []).find((t) => t[0] === 'p' && HEX64.test(t[1] ?? '') && t[1] !== not)?.[1] ?? null;

/** The user's side: NIP-44 with their key, and signing as them. */
export interface UserCrypto {
  me: string;
  encrypt(peer: string, text: string): Promise<string>;
  decrypt(peer: string, ciphertext: string): Promise<string>;
  sign(template: {
    kind: number;
    created_at: number;
    tags: string[][];
    content: string;
  }): Promise<Event>;
}

export interface Rumor {
  id: string;
  kind: 14;
  pubkey: string;
  created_at: number;
  tags: string[][];
  content: string;
}

/** The kind 14 the other person reads: unsigned, its id computed like any event's. */
export function rumorFor(me: string, peer: string, content: string, created_at = now()): Rumor {
  const rumor = { kind: 14 as const, pubkey: me, created_at, tags: [['p', peer]], content };
  return { ...rumor, id: getEventHash(rumor) };
}

/** The seal signed by the user, checked: the template asked for, by the user's key, validly signed. */
function checkedSeal(
  signed: Event,
  template: { kind: number; created_at: number; content: string },
  me: string
) {
  const ok =
    signed?.kind === template.kind &&
    signed.created_at === template.created_at &&
    signed.content === template.content &&
    signed.pubkey === me &&
    verifiedCopy(signed);
  if (!ok) throw new Error("Your signer didn't sign the message as asked, so it wasn't sent.");
  return signed;
}

/**
 * Seal `rumor` for `peer` (signed by the user) and wrap it for `recipient` with a throwaway key. `peer` is who the
 * seal is encrypted to: the other person for their copy, the user for the self-copy. -> the signed kind 1059
 */
export async function wrapFor(
  rumor: Rumor,
  user: UserCrypto,
  peer: string,
  recipient = peer
): Promise<Event> {
  const sealTemplate = {
    kind: 13,
    created_at: randomPast(),
    tags: [] as string[][],
    content: await user.encrypt(peer, JSON.stringify(rumor)),
  };
  const seal = checkedSeal(await user.sign(sealTemplate), sealTemplate, user.me);
  const sk = generateSecretKey();
  const key = nip44.getConversationKey(sk, recipient);
  return finalizeEvent(
    {
      kind: 1059,
      created_at: randomPast(),
      tags: [['p', recipient]],
      content: nip44.encrypt(JSON.stringify(seal), key),
    },
    sk
  );
}

export interface OpenedMessage {
  /** The wrap's id: what a relay holds and what dedupes copies. */
  id: string;
  from: string;
  peer: string;
  content: string;
  at: number;
}

/** A signer failure (refused, unreachable, wrong account): the message isn't open yet, so it may be asked again. */
export class SignerDidNotOpen extends Error {}

/**
 * Open a wrap addressed to `me`. -> the message, or null when it isn't one for this user: a bad seal signature, a
 * rumor claiming another sender than the seal's signer, one that doesn't name the user, a layer that isn't JSON.
 * Throws SignerDidNotOpen when the signer didn't decrypt it.
 */
export async function unwrap(
  wrap: Event,
  user: Pick<UserCrypto, 'me' | 'decrypt'>
): Promise<OpenedMessage | null> {
  const me = user.me;
  if (wrap?.kind !== 1059 || !HEX64.test(wrap.pubkey ?? '')) return null;
  const open = async (peer: string, ct: string) => {
    try {
      return await user.decrypt(peer, ct);
    } catch (e) {
      throw new SignerDidNotOpen(String((e as Error)?.message ?? e));
    }
  };
  try {
    const seal = JSON.parse(await open(wrap.pubkey, wrap.content));
    if (seal?.kind !== 13 || !verifiedCopy(seal)) return null;
    const rumor = JSON.parse(await open(seal.pubkey, seal.content));
    if (rumor?.kind !== 14 || rumor.pubkey !== seal.pubkey || typeof rumor.content !== 'string')
      return null;
    if (!Number.isFinite(rumor.created_at)) return null;
    const names = (rumor.tags ?? []).some((t: string[]) => t[0] === 'p' && t[1] === me);
    // Mine: the other person is the p tag (or me, a note to self). Theirs: a rumor that doesn't name me isn't mine.
    const peer =
      rumor.pubkey === me
        ? (pTag(rumor.tags, me) ?? (names ? me : null))
        : names
          ? rumor.pubkey
          : null;
    if (!peer) return null;
    return { id: wrap.id, from: rumor.pubkey, peer, content: rumor.content, at: rumor.created_at };
  } catch (e) {
    if (e instanceof SignerDidNotOpen) throw e;
    return null; // not JSON, or not shaped as a message
  }
}

/** Relays a person's DMs go to: their kind 10050 `relay` tags, else their kind 10002 read relays, else `fallback`. */
export function dmRelaysFrom(
  events: Array<{ kind: number; created_at?: number; tags: string[][] }>,
  fallback: string[]
): string[] {
  const newest = (k: number) =>
    events.filter((e) => e.kind === k).sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
  const ok = (u: string) => /^wss:\/\//i.test(u ?? '') && !/\/\/(localhost|127\.|\[?::1)/i.test(u);
  const norm = (u: string) => u.trim().replace(/\/+$/, '');
  const inbox = (newest(10050)?.tags ?? [])
    .filter((t) => t[0] === 'relay' && ok(t[1]))
    .map((t) => norm(t[1]));
  if (inbox.length) return [...new Set(inbox)];
  const read = (newest(10002)?.tags ?? [])
    .filter((t) => t[0] === 'r' && ok(t[1]) && t[2] !== 'write')
    .map((t) => norm(t[1]));
  if (read.length) return [...new Set(read)];
  return fallback;
}
