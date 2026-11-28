// The signed-in user's crypto for messages, from NDK's signer (NIP-07 extension or the NIP-46 bunker client).
import type NDK from '@nostr-dev-kit/ndk';
import { NDKEvent, NDKUser, type NDKSigner } from '@nostr-dev-kit/ndk';
import type { Event } from 'nostr-tools/pure';
import type { UserCrypto } from './nip17';
import type { SelfCrypto } from './cacheCipher';

type Scheme = 'nip04' | 'nip44';
type AnySigner = NDKSigner & {
  nip44Encrypt?: (u: NDKUser, t: string) => Promise<string>;
  nip44Decrypt?: (u: NDKUser, t: string) => Promise<string>;
  encrypt: (u: NDKUser, t: string, scheme?: Scheme) => Promise<string>;
  decrypt: (u: NDKUser, t: string, scheme?: Scheme) => Promise<string>;
};

/** Whether the signer can do NIP-44 (NIP-17 needs it). */
export async function signerHasNip44(ndk: NDK): Promise<boolean> {
  const s = ndk.signer as AnySigner | undefined;
  if (!s) return false;
  if (typeof s.nip44Encrypt === 'function') return true; // the bunker client
  try {
    return (await s.encryptionEnabled?.('nip44'))?.includes('nip44') ?? false;
  } catch {
    return false;
  }
}

export interface DmCrypto extends UserCrypto {
  /** NIP-04, for legacy kind 4 messages only. */
  decrypt04(peer: string, ciphertext: string): Promise<string>;
  encrypt04(peer: string, text: string): Promise<string>;
}

export function dmCryptoFor(ndk: NDK, me: string): DmCrypto | null {
  const s = ndk.signer as AnySigner | undefined;
  if (!s) return null;
  const u = (pubkey: string) => new NDKUser({ pubkey });
  return {
    me,
    encrypt: (peer, text) =>
      s.nip44Encrypt ? s.nip44Encrypt(u(peer), text) : s.encrypt(u(peer), text, 'nip44'),
    decrypt: (peer, ct) =>
      s.nip44Decrypt ? s.nip44Decrypt(u(peer), ct) : s.decrypt(u(peer), ct, 'nip44'),
    encrypt04: (peer, text) => s.encrypt(u(peer), text, 'nip04'),
    decrypt04: (peer, ct) => s.decrypt(u(peer), ct, 'nip04'),
    sign: async (template) => {
      const e = new NDKEvent(ndk, template);
      await e.sign();
      return e.rawEvent() as unknown as Event;
    },
  };
}

/** Encrypting to the user's own key, for the message cache's key: NIP-44 when the signer has it, else NIP-04. */
export function selfCryptoFor(c: DmCrypto, nip44: boolean): SelfCrypto {
  return nip44
    ? { encrypt: (t) => c.encrypt(c.me, t), decrypt: (ct) => c.decrypt(c.me, ct) }
    : { encrypt: (t) => c.encrypt04(c.me, t), decrypt: (ct) => c.decrypt04(c.me, ct) };
}
