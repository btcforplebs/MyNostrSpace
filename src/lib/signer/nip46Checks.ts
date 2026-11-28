// What the NIP-46 client accepts from the network. Pure, so `node --test` covers it.
import { verifyEvent, type Event } from 'nostr-tools/pure';

const HEX64 = /^[0-9a-f]{64}$/;

/** A response counts only when the remote signer sent it: anyone can p-tag the client key (it is public) and
 *  NIP-44-encrypt to it, so a reply from another key could otherwise answer a pending request (a forged signature,
 *  a forged pubkey). */
export const isFromSigner = (ev: { pubkey?: string; kind?: number }, signerPubkey: string) =>
  ev.kind === 24133 && !!signerPubkey && ev.pubkey === signerPubkey;

/** get_public_key's answer must be a hex key. */
export function checkedPubkey(pk: unknown): string {
  if (typeof pk !== 'string' || !HEX64.test(pk))
    throw new Error('The bunker answered with something that is not a public key.');
  return pk;
}

interface Unsigned {
  kind?: number;
  created_at?: number;
  tags: string[][];
  content: string;
  pubkey?: string;
}

/**
 * sign_event's answer -> its signature, only when it is the event asked for, signed by the user's key: same kind,
 * time, tags and content, the user's pubkey, a valid id and signature. A bunker (or anyone answering for it) can't
 * hand back a different event to be published under the user's name.
 */
export function checkedSignature(
  requested: Unsigned,
  signedJson: string,
  userPubkey: string
): string {
  let signed: Event;
  try {
    signed = JSON.parse(signedJson);
  } catch {
    throw new Error('The bunker answered with something that is not a signed event.');
  }
  const same =
    signed?.kind === requested.kind &&
    signed.created_at === requested.created_at &&
    signed.content === requested.content &&
    JSON.stringify(signed.tags) === JSON.stringify(requested.tags) &&
    signed.pubkey === userPubkey;
  if (!same)
    throw new Error(
      'The bunker signed a different event than the one asked for, so it was not used.'
    );
  // Its own fields only: verifyEvent trusts a "verified" mark an object carries, and `{ ...event }` would copy it.
  const fresh = {
    id: signed.id,
    pubkey: signed.pubkey,
    created_at: signed.created_at,
    kind: signed.kind,
    tags: signed.tags,
    content: signed.content,
    sig: signed.sig,
  };
  if (!verifyEvent(fresh))
    throw new Error('The bunker returned an event whose signature does not check out.');
  return signed.sig;
}
