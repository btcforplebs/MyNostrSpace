// NIP-42 AUTH once per connection, and only when a relay asks for it (Nostr Vault web-vault dm-read-auth.js). A relay
// sends its challenge on connect; nothing is signed then. Only when it closes a REQ or refuses an EVENT with
// "auth-required" is an AUTH signed, at most once per connection whatever the challenge (a relay handing out a new
// challenge with every "auth-required" would otherwise prompt the signer hundreds of times), shared by every request
// on that connection. A reconnect is a new connection and may AUTH again. When the signer doesn't sign (the user
// declined, or the prompt was left open), that relay isn't asked about again until forgetDeclined().

export const AUTH_WAIT_MS = { nip46: 20_000, other: 8000 };
/** The challenge arrives on connect; a CLOSED can beat it by a moment. */
export const CHALLENGE_WAIT_MS = 300;

export interface AuthGateDeps<E> {
  /** Signs a kind 22242 for `url` and `challenge`; throws when the signer won't. */
  sign(url: string, challenge: string): Promise<E>;
  /** Sends the signed AUTH on the relay's current connection; throws when the relay refuses it. */
  send(url: string, event: E): Promise<void>;
  /** The account signing (an AUTH done as another account is never reused). */
  who(): string;
  authWait?: number;
  challengeWait?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface AuthGate {
  /** The relay's connection `conn` sent `challenge` (only its first counts). */
  challenge(url: string, conn: number, challenge: string): void;
  /** The relay said auth-required on connection `conn`. -> whether it is now AUTHed. */
  authRequired(url: string, conn: number): Promise<boolean>;
  /** Ask the signer again about relays it didn't sign for. */
  forgetDeclined(): void;
  declined(url: string): boolean;
  /** Relays that asked for AUTH while no account was signing (the screen read before the signer answered), with the
   *  connection they asked on; cleared by the call. Ask them again once the account is known. */
  takeUnsigned(): [url: string, conn: number][];
}

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      t = setTimeout(() => reject(new Error('AUTH not answered')), ms);
    }),
  ]).finally(() => clearTimeout(t));
}

export function authGate<E>(deps: AuthGateDeps<E>): AuthGate {
  const {
    authWait = AUTH_WAIT_MS.other,
    challengeWait = CHALLENGE_WAIT_MS,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = deps;
  const challenges = new Map<string, { conn: number; challenge: string }>();
  const tried = new Map<string, { conn: number; who: string; p: Promise<boolean> }>();
  const declinedUrls = new Set<string>();
  const unsigned = new Map<string, number>();

  const challengeOf = async (url: string, conn: number) => {
    for (let waited = 0; ; waited += 50) {
      const c = challenges.get(url);
      if (c?.conn === conn) return c.challenge;
      if (waited >= challengeWait) return null;
      await sleep(50);
    }
  };

  return {
    challenge(url, conn, challenge) {
      const c = challenges.get(url);
      if (c?.conn === conn) return;
      challenges.set(url, { conn, challenge });
    },
    authRequired(url, conn) {
      if (declinedUrls.has(url)) return Promise.resolve(false);
      const who = deps.who();
      if (!who) {
        unsigned.set(url, conn);
        return Promise.resolve(false);
      }
      const cached = tried.get(url);
      if (cached?.conn === conn) return cached.who === who ? cached.p : Promise.resolve(false);
      const p = (async () => {
        const challenge = await challengeOf(url, conn);
        if (!challenge) return false;
        let signed: E;
        try {
          signed = await within(authWait, deps.sign(url, challenge));
        } catch {
          declinedUrls.add(url);
          return false;
        }
        try {
          await within(authWait, deps.send(url, signed));
          return true;
        } catch {
          return false; // refused or unanswered: this connection keeps the failure
        }
      })();
      tried.set(url, { conn, who, p });
      return p;
    },
    forgetDeclined() {
      declinedUrls.clear();
      tried.clear();
    },
    declined: (url) => declinedUrls.has(url),
    takeUnsigned() {
      const out = [...unsigned];
      unsigned.clear();
      return out;
    },
  };
}
