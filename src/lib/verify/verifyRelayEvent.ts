// Every relay event is checked before the app sees it: well-formed, its id the hash of its fields, its signature its
// pubkey's (Nostr Vault web-vault pool.js verifyRelayEvent). NDK 2.18 did less: its validate() only type-checks, the
// signature is checked over the recomputed hash but the claimed id never is, and its cache of verified ids answers
// "valid" for any later copy that reuses a known id. So a relay could send a real event under another event's id
// (NDK then drops the real one as already seen) or altered content under a known id. Here:
// - the id is always recomputed; the signature is checked with libsecp256k1 in wasm (nostr-wasm via nostr-tools/wasm)
//   once that has loaded, pure JS until then and wherever it can't;
// - an id whose signature checked out is remembered with that signature (VERIFIED_MAX, oldest out). A later copy with
//   the same id AND the same sig skips only the schnorr step: it is still validated and hashed, so other content under
//   a known id fails in full. Only small events are remembered (a 50-100 KB follow list re-hashed costs more than a
//   full check).
import {
  getEventHash,
  validateEvent,
  verifyEvent as verifyInJs,
  type Event,
} from 'nostr-tools/pure';

export const VERIFIED_MAX = 10_000;
const HEX = /^[0-9a-f]*$/;

type Verify = (ev: Event) => boolean;
let wasmVerify: Verify | null = null;

/** Loads the wasm verifier (browser: on startup). Until it resolves the JS check runs. -> whether wasm is in use */
export async function loadWasmVerifier(): Promise<boolean> {
  try {
    if (
      !globalThis.WebAssembly ||
      !(globalThis as { DecompressionStream?: unknown }).DecompressionStream
    )
      return false;
    const [{ initNostrWasm }, wasm] = await Promise.all([
      import('nostr-wasm/gzipped'),
      import('nostr-tools/wasm'),
    ]);
    wasm.setNostrWasm(await initNostrWasm());
    wasmVerify = wasm.verifyEvent as Verify;
    return true;
  } catch {
    return false;
  }
}

const verified = new Map<string, string>(); // id -> sig
const small = (ev: Event) =>
  Array.isArray(ev.tags) &&
  ev.tags.length <= 50 &&
  typeof ev.content === 'string' &&
  ev.content.length <= 16_384;
// Compared with ===: a sig sent as an array holding the real sig is not a repeat.
const seenBefore = (ev: Event) =>
  typeof ev.sig === 'string' && verified.get(ev.id) === ev.sig && small(ev);
function remember(ev: Event) {
  if (verified.has(ev.id)) verified.delete(ev.id);
  else if (verified.size >= VERIFIED_MAX) verified.delete(verified.keys().next().value as string);
  verified.set(ev.id, ev.sig);
}

/** Tests: forget what was checked, and count. */
export const forgetVerified = () => verified.clear();
export const verifyCounts = { full: 0, repeat: 0 };

/** A fresh copy of the event's own fields: verifyEvent trusts a "verified" flag an object may carry. */
const fieldsOf = (ev: Event): Event => ({
  id: ev.id,
  pubkey: ev.pubkey,
  created_at: ev.created_at,
  kind: ev.kind,
  tags: ev.tags,
  content: ev.content,
  sig: ev.sig,
});

function checkInFull(ev: Event): boolean {
  if (
    !validateEvent(ev) ||
    typeof ev.id !== 'string' ||
    ev.id.length !== 64 ||
    typeof ev.sig !== 'string' ||
    ev.sig.length !== 128 ||
    !HEX.test(ev.id) ||
    !HEX.test(ev.sig)
  )
    return false;
  try {
    // nostr-wasm's heap can't grow: a valid event over ~946 KB fails there, so a "no" from wasm is asked again in JS.
    if (wasmVerify && wasmVerify(fieldsOf(ev))) return true;
    return verifyInJs(fieldsOf(ev));
  } catch {
    return false;
  }
}

/** True when `ev` is well formed, its id is the hash of its fields and its signature is its pubkey's. */
export function verifyRelayEvent(ev: Event): boolean {
  try {
    if (
      typeof ev?.id === 'string' &&
      seenBefore(ev) &&
      validateEvent(ev) &&
      getEventHash(ev) === ev.id
    ) {
      verifyCounts.repeat++;
      return true;
    }
  } catch {
    return false;
  }
  verifyCounts.full++;
  const ok = checkInFull(ev);
  if (ok && small(ev)) remember(ev);
  return ok;
}
