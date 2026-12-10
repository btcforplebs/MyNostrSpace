// The signed-in account's data in this browser, and signing out of every tab at once (Nostr Vault web-vault
// haven/vault.js forgetAccountKeys + onSignedOutElsewhere). Account data lives under `mns:<pubkey>:` (plus the older
// keys listed in LEGACY_ACCOUNT_KEYS); sign-out removes all of it, and every other tab of the app sees the session key
// change and reloads instead of writing the old account's data back. Pure: storage and the event target are passed in.

import { forgetSnapshots } from '../requests/screenSnapshot.ts';

export interface StorageLike {
  readonly length: number;
  key(i: number): string | null;
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

/** The keys that say who is signed in. A change to either from another tab means this tab's account is over. */
export const SESSION_KEYS = ['mynostrspace_pubkey', 'mynostrspace_semiconnected_bunker'];

/** Signed-in-only keys that are not per account: removed at sign-out too. */
export const SESSION_ONLY_KEYS = [
  'mynostrspace_local_key',
  'mynostrspace_nip46_client_key',
  'mynostrspace_notifications_last_seen',
];

/** A per-account key. */
export const accountKey = (pubkey: string, name: string) => `mns:${pubkey}:${name}`;

/** Keys earlier versions wrote for one account. */
const LEGACY_ACCOUNT_KEYS = (pubkey: string) => [`mynostrspace_follows_${pubkey}`];

/** Every key this browser holds for `pubkey`. */
export function accountKeys(pubkey: string, storage: StorageLike): string[] {
  const prefix = accountKey(pubkey, '');
  const out: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith(prefix)) out.push(k);
  }
  for (const k of LEGACY_ACCOUNT_KEYS(pubkey)) if (storage.getItem(k) !== null) out.push(k);
  return out;
}

/** Sign-out: the session keys, the signer keys and every key of the account. */
export function forgetAccount(pubkey: string | null | undefined, storage: StorageLike): void {
  for (const k of [...SESSION_KEYS, ...SESSION_ONLY_KEYS]) storage.removeItem(k);
  if (pubkey) for (const k of accountKeys(pubkey, storage)) storage.removeItem(k);
  forgetSnapshots(storage);
}

interface StorageEventLike {
  key: string | null;
  newValue: string | null;
}
interface TargetLike {
  addEventListener(type: 'storage', f: (e: StorageEventLike) => void): void;
  removeEventListener(type: 'storage', f: (e: StorageEventLike) => void): void;
}

/**
 * Calls `onGone` once when another tab signs out, or signs in as someone else (the storage event only reaches the
 * OTHER tabs), so this tab can drop what it holds and reload. -> unsubscribe
 */
export function onSignedOutElsewhere(
  pubkey: string,
  onGone: () => void,
  target: TargetLike
): () => void {
  let fired = false;
  const f = (e: StorageEventLike) => {
    if (fired) return;
    if (e.key !== null && !SESSION_KEYS.includes(e.key)) return; // key null: storage.clear()
    // A bunker session being saved for this same account is not a change of account.
    if (e.key === 'mynostrspace_semiconnected_bunker' && e.newValue !== null) return;
    if (e.key === 'mynostrspace_pubkey' && e.newValue === pubkey) return;
    fired = true;
    onGone();
  };
  target.addEventListener('storage', f);
  return () => target.removeEventListener('storage', f);
}
