// NIP-07: before the extension encrypts, decrypts or signs for the signed-in account, check it is still ON that
// account (Nostr Vault web-vault signer/nip07.js onAccount). Switching accounts in the extension is one click, and
// then a decrypt fails, an encrypt seals to the wrong key, and a signature is the wrong account's. Asked once per
// focus: switching in the extension's own popup takes the page's focus, so coming back asks again.

export const WRONG_ACCOUNT =
  'Your extension is signed in as another account. Switch it back to this one, then try again.';

interface Ext {
  getPublicKey(): Promise<string>;
}

/** An answer is reused at most this long: a switch in an extension popup may not fire a focus event on the page. */
export const ACCOUNT_CHECK_TTL_MS = 30_000;

let lastCheck: { expected: string; ok: Promise<boolean>; at: number } | null = null;
/** Forget the last answer (on focus, and for tests). */
export function forgetAccountCheck() {
  lastCheck = null;
}
if (typeof globalThis.addEventListener === 'function') {
  globalThis.addEventListener('focus', forgetAccountCheck);
  globalThis.document?.addEventListener?.('visibilitychange', () => {
    if (globalThis.document.visibilityState === 'visible') forgetAccountCheck();
  });
}

/** Whether `ext` is on `expected` (once per focus). A getPublicKey that fails isn't cached. */
export function onAccount(ext: Ext, expected: string, now = Date.now()): Promise<boolean> {
  if (lastCheck?.expected !== expected || now - lastCheck.at >= ACCOUNT_CHECK_TTL_MS) {
    const ok = Promise.resolve()
      .then(() => ext.getPublicKey())
      .then((pk) => pk === expected);
    lastCheck = { expected, ok, at: now };
    ok.catch(() => {
      if (lastCheck?.ok === ok) lastCheck = null;
    });
  }
  return lastCheck.ok;
}

const GUARDED = new Set([
  'sign',
  'encrypt',
  'decrypt',
  'nip44Encrypt',
  'nip44Decrypt',
  'nip04Encrypt',
  'nip04Decrypt',
]);

/** `signer` with every sign / encrypt / decrypt preceded by the account check. Everything else passes through. */
export function guardExtensionSigner<T extends object>(
  signer: T,
  expected: string,
  ext: () => Ext | undefined = () => (globalThis as { nostr?: Ext }).nostr
): T {
  return new Proxy(signer, {
    get(target, prop) {
      // `this` stays the real signer, for getters and methods alike (a class's private fields don't work through a proxy).
      const v = Reflect.get(target, prop);
      if (typeof prop !== 'string' || !GUARDED.has(prop) || typeof v !== 'function')
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      return async (...args: unknown[]) => {
        const e = ext();
        if (!e)
          throw new Error(
            "Your browser's Nostr extension isn't answering. Reload the page and try again."
          );
        let ok: boolean;
        try {
          ok = await onAccount(e, expected);
        } catch {
          throw new Error(
            "Your extension wouldn't say which account it's on, so nothing was done. Open it and try again."
          );
        }
        if (!ok) throw Object.assign(new Error(WRONG_ACCOUNT), { wrongAccount: true });
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}
