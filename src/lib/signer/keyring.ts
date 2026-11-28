// Seals the bunker session's client key for localStorage (Nostr Vault web-vault signer/keyring.js). The client key is
// not the user's key (the bunker holds that and can revoke this one), but it can ask the bunker to sign, so it is never
// stored as plain hex: it is encrypted with AES-GCM under a key generated non-extractable and kept in IndexedDB. A copy
// of localStorage alone (a synced profile, a log, a backup) can't use it. Script running in this page can still ask
// the browser to unseal it, as it could ask the bunker to sign: this guards the stored copy, not a compromised page.

const DB = 'mynostrspace-keyring';
const STORE = 'keys';
const WRAP = 'wrap';

export interface KeyStore {
  get(name: string): Promise<CryptoKey | undefined>;
  /** Never replaces a key already there (rejects instead). */
  add(name: string, key: CryptoKey): Promise<unknown>;
}

export interface Sealed {
  iv: string;
  ct: string;
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function idbKeyStore(idb: IDBFactory = globalThis.indexedDB): KeyStore {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const req = idb.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  const run = <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) =>
    open().then(
      (db) =>
        new Promise<T>((resolve, reject) => {
          const tx = db.transaction(STORE, mode);
          const req = fn(tx.objectStore(STORE));
          tx.oncomplete = () => {
            db.close();
            resolve(req.result);
          };
          tx.onerror = tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        })
    );
  return {
    get: (name) => run('readonly', (s) => s.get(name) as IDBRequest<CryptoKey | undefined>),
    add: (name, key) => run('readwrite', (s) => s.add(key, name)),
  };
}

let defaultStore: KeyStore | undefined;
const store = (ks?: KeyStore) => ks ?? (defaultStore ??= idbKeyStore());

/** Why nothing can be sealed: crypto.subtle exists only on https pages and localhost. */
export const INSECURE =
  'Signing in with a bunker needs a secure page: open MyNostrSpace over https (or on localhost), not plain http.';
export const LOST_KEY =
  'This browser no longer has the key for your bunker connection (its site data was partly cleared). Sign out, then connect your bunker again.';

const subtle = () => {
  if (!globalThis.crypto?.subtle) throw new Error(INSECURE);
  return globalThis.crypto.subtle;
};

async function wrappingKey(ks: KeyStore, create: boolean): Promise<CryptoKey | undefined> {
  const have = await ks.get(WRAP);
  if (have || !create) return have;
  const key = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  // Two tabs signing in at once could both make one: only the first is stored, and both seal with it.
  await ks.add(WRAP, key).catch(() => {});
  return ks.get(WRAP);
}

/** hex secret -> { iv, ct } (base64). */
export async function seal(hex: string, ks?: KeyStore): Promise<Sealed> {
  subtle();
  const key = await wrappingKey(store(ks), true);
  if (!key) throw new Error(LOST_KEY);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await subtle().encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(hex))
  );
  return { iv: b64(iv), ct: b64(ct) };
}

/** { iv, ct } -> hex secret. Throws LOST_KEY when the wrapping key is gone or doesn't open it. */
export async function unseal(sealed: Sealed | null | undefined, ks?: KeyStore): Promise<string> {
  subtle();
  const key = await wrappingKey(store(ks), false);
  if (!key || !sealed?.iv || !sealed?.ct) throw new Error(LOST_KEY);
  try {
    return new TextDecoder().decode(
      await subtle().decrypt({ name: 'AES-GCM', iv: unb64(sealed.iv) }, key, unb64(sealed.ct))
    );
  } catch {
    throw new Error(LOST_KEY);
  }
}

const HEX64 = /^[0-9a-f]{64}$/;

/**
 * The stored client key -> its hex, sealing a plain one an earlier version stored (and writing the sealed form
 * back), or null when there is none. `save` writes the stored value.
 */
export async function loadClientKey(
  stored: string | null,
  save: (value: string) => void,
  ks?: KeyStore
): Promise<string | null> {
  if (!stored) return null;
  if (HEX64.test(stored)) {
    save(JSON.stringify(await seal(stored, ks))); // a plain key from before: sealed now
    return stored;
  }
  let sealed: Sealed | null = null;
  try {
    sealed = JSON.parse(stored);
  } catch {
    throw new Error(LOST_KEY);
  }
  const hex = await unseal(sealed, ks);
  if (!HEX64.test(hex)) throw new Error(LOST_KEY);
  return hex;
}

/** A new client key, stored sealed. -> hex */
export async function storeClientKey(
  hex: string,
  save: (value: string) => void,
  ks?: KeyStore
): Promise<string> {
  save(JSON.stringify(await seal(hex, ks)));
  return hex;
}
