// The inbox kept on this device is encrypted at rest (Nostr Vault web-vault net/dm-cache.js keeps it encrypted to the
// user's own key, so only their signer can open it). Asking the signer per message would prompt on every reload, so
// here the signer opens ONE thing per reload: a random AES-GCM key, stored encrypted to the user's own key (NIP-44,
// as a self-copy's seal is; NIP-04 when the signer has no NIP-44). Each message's text is then sealed with that key.
// A copy of this browser's storage alone can't read the messages; signing out removes the key (it lives under the
// account's `mns:<pubkey>:` keys) and the messages.

export interface SelfCrypto {
  encrypt(text: string): Promise<string>; // to the user's own key
  decrypt(ciphertext: string): Promise<string>;
}

export interface Cipher {
  seal(text: string): Promise<string>;
  open(sealed: string): Promise<string>;
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const HEX64 = /^[0-9a-f]{64}$/;
const hexToBytes = (h: string) => new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16)));
const bytesToHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

export function cipherFromKey(raw: Uint8Array<ArrayBuffer>): Promise<Cipher> {
  return crypto.subtle
    .importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
    .then((key) => ({
      async seal(text) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = new Uint8Array(
          await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text))
        );
        return `v1:${b64(iv)}:${b64(ct)}`;
      },
      async open(sealed) {
        const [v, iv, ct] = sealed.split(':');
        if (v !== 'v1' || !iv || !ct) throw new Error('not a sealed message');
        return new TextDecoder().decode(
          await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct))
        );
      },
    }));
}

export type Scheme = 'nip44' | 'nip04';

/**
 * The account's cache cipher: the stored key opened by the signer, or a new one made and stored (encrypted to the
 * user) when there is none. The stored value names the scheme it was sealed with (Tron, PR 11): a key sealed with
 * NIP-04 by a signer that later gains NIP-44 still opens with NIP-04. A new key uses `prefer`. -> null when the
 * signer won't open the stored key (then nothing is cached this visit, and the stored key is kept).
 */
export async function openCacheCipher(
  stored: string | null,
  save: (value: string) => void,
  self: Partial<Record<Scheme, SelfCrypto>>,
  prefer: Scheme
): Promise<{ cipher: Cipher; fresh: boolean } | null> {
  if (stored) {
    let parsed: { v?: number; s?: Scheme; k?: string } | null = null;
    try {
      parsed = JSON.parse(stored);
    } catch {
      return null;
    }
    const open =
      parsed?.v === 1 && parsed.s && typeof parsed.k === 'string' ? self[parsed.s] : undefined;
    if (!open) return null;
    let hex: string;
    try {
      hex = await open.decrypt(parsed!.k!);
    } catch {
      return null;
    }
    if (!HEX64.test(hex)) return null;
    return { cipher: await cipherFromKey(hexToBytes(hex)), fresh: false };
  }
  const seal = self[prefer];
  if (!seal) return null;
  const raw = crypto.getRandomValues(new Uint8Array(32));
  let k: string;
  try {
    k = await seal.encrypt(bytesToHex(raw));
  } catch {
    return null;
  }
  save(JSON.stringify({ v: 1, s: prefer, k }));
  return { cipher: await cipherFromKey(raw), fresh: true };
}
