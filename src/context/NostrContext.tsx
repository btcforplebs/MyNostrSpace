import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import NDK, { NDKUser, NDKNip07Signer } from '@nostr-dev-kit/ndk';
import NDKCacheAdapterDexie from '@nostr-dev-kit/ndk-cache-dexie';
import { NIP46Client } from '../lib/nip46-client';
import { guardExtensionSigner } from '../lib/signer/nip07Guard';

interface NostrContextType {
  ndk: NDK;
  user: NDKUser | null;
  isLoading: boolean;
  isConnecting: boolean;
  isFirstLoad: boolean;
  /** ndk.signer is set (the extension or bunker answered). `user` can be set before it, for a returning visitor. */
  signerReady: boolean;
  login: () => Promise<void>;
  loginWithNip46: (connectionString: string, opts?: { resume?: boolean }) => Promise<void>;
  logout: () => void;
  relays: string[];
  updateRelays: (relays: string[]) => void;
}

import { filterRelays, ALL_INITIAL_RELAYS, APP_RELAYS } from '../utils/relay';
import { attachRelayPlumbing } from '../lib/relays/ndkPlumbing';
import { attachOutboxLite } from '../lib/requests/outboxLite';
import { forgetAccount, onSignedOutElsewhere } from '../lib/account/session';
import { accountEvents } from '../lib/account/accountBoot';
import { installEventVerifier } from '../lib/verify/ndkVerify';

import { dropWaitingSnapshots } from '../lib/requests/snapshotNdk';
import { clearAllMessages } from '../services/messageCache';

const NostrContext = createContext<NostrContextType | undefined>(undefined);

export const NostrProvider = ({ children }: { children: ReactNode }) => {
  const [relays, setRelays] = useState<string[]>(() => {
    const saved = localStorage.getItem('mynostrspace_relays');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        return filterRelays(parsed);
      } catch (e) {
        console.warn('Failed to parse saved relays', e);
      }
    }
    return ALL_INITIAL_RELAYS;
  });

  // We need to keep the NDK instance construction stable or we loop.
  // So we just use the initial state for the constructor.
  const [ndk] = useState(() => {
    const cacheAdapter = new NDKCacheAdapterDexie({ dbName: 'mynostrspace-ndk-cache' });
    const n = new NDK({
      explicitRelayUrls: relays,
      cacheAdapter: cacheAdapter as import('@nostr-dev-kit/ndk').NDKCacheAdapter,
      outboxRelayUrls: APP_RELAYS.OUTBOX,
    });
    // Connect gate (dead hosts, cool-downs, damus budget), hidden-tab parking, resume, AUTH once per connection.
    attachRelayPlumbing(n);
    // Outbox lookups ask for kind 10002 only, not every author's 50-100 KB follow list (lib/requests/outboxLite.ts).
    attachOutboxLite(n);
    // Every relay event: id recomputed and signature checked (wasm when loaded), repeats known by id + sig.
    installEventVerifier(n);
    return n;
  });

  // A returning visitor is shown as signed in on the first frame (read-only until the extension or bunker answers),
  // so `/` paints their home and its feeds start at once instead of after the signer round trip and a profile fetch.
  const [user, setUser] = useState<NDKUser | null>(() => {
    const saved = localStorage.getItem('mynostrspace_pubkey');
    return saved && /^[0-9a-f]{64}$/.test(saved) ? ndk.getUser({ pubkey: saved }) : null;
  });
  // The same account again keeps the same object: effects keyed on `user` don't restart their subscriptions.
  const keepUser = useCallback(
    (next: NDKUser) => setUser((prev) => (prev && prev.pubkey === next.pubkey ? prev : next)),
    []
  );
  const [isLoading, setIsLoading] = useState(true);
  const [isConnecting, setIsConnecting] = useState(true);
  const [isFirstLoad, setIsFirstLoad] = useState(true);
  const [signerReady, setSignerReady] = useState(false);

  const updateRelays = useCallback(
    (newRelays: string[]) => {
      const deduplicated = filterRelays(Array.from(new Set(newRelays.map((r) => r.trim()))));
      setRelays(deduplicated);
      localStorage.setItem('mynostrspace_relays', JSON.stringify(deduplicated));

      // Add any new ones immediately
      deduplicated.forEach((url) => {
        try {
          ndk.addExplicitRelay(url);
        } catch (e) {
          console.warn('Error adding relay', e);
        }
      });

      // Note: Removing relays from a live NDK instance is complex.
      // We'll rely on the localStorage update taking full effect on the next reload.
    },
    [ndk]
  );

  useEffect(() => {
    const connect = async () => {
      try {
        // Wait for relay connections with a reasonable timeout
        await ndk.connect(5000);

        // Wait a bit for at least one relay to actually connect
        let attempts = 0;
        while (ndk.pool.connectedRelays().length === 0 && attempts < 20) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          attempts++;
        }

        console.log('NDK Connected, relays:', ndk.pool.connectedRelays().length);
      } catch (e) {
        console.warn('NDK connection warning:', e);
      } finally {
        setIsConnecting(false);
        // Only set not loading if we are NOT waiting for auto-login
        // If there's a saved pubkey or bunker config, we let the auth effect handle turning off loading
        if (
          !localStorage.getItem('mynostrspace_pubkey') &&
          !localStorage.getItem('mynostrspace_semiconnected_bunker')
        ) {
          setIsLoading(false);
        }
        setIsFirstLoad(false);
      }
    };

    // Initial connect
    connect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // ndk is stable from useState

  // `resume`: the auto-login of a returning visitor (already shown as signed in).
  const loginWith = useCallback(
    async (resume: boolean) => {
      if (!window.nostr) {
        alert('Nostr extension not found! Please install Alby, nos2x, or similar.');
        return;
      }

      try {
        const signer = new NDKNip07Signer();
        ndk.signer = signer;

        // Fetch User Relays if available
        if (window.nostr.getRelays) {
          try {
            const extRelays = await window.nostr.getRelays();
            // relays is usually { "url": { read: boolean, write: boolean } }
            const relayUrls = filterRelays(Object.keys(extRelays));
            console.log('Found extension relays (filtered):', relayUrls);
            relayUrls.forEach((url) => ndk.addExplicitRelay(url));
          } catch (err) {
            console.warn('Failed to get relays from extension', err);
          }
        }

        const user = await signer.user();
        // Every sign / encrypt / decrypt first checks the extension is still on this account (nip07Guard.ts).
        ndk.signer = guardExtensionSigner(signer, user.pubkey);
        setSignerReady(true);
        keepUser(user);
        // The profile fills in when it lands; the screens don't wait for it.
        user.fetchProfile().catch(() => {});
        accountEvents(ndk, user.pubkey);
        localStorage.setItem('mynostrspace_pubkey', user.pubkey);
        // Clear any previous remote signing sessions
        localStorage.removeItem('mynostrspace_semiconnected_bunker');
        localStorage.removeItem('mynostrspace_local_key');
      } catch (error) {
        console.error('Login failed:', error);
        // A returning visitor shown at once is not kept when the extension refuses. A user signed in another way who
        // tries the extension keeps their session.
        if (resume) setUser(null);
      }
    },
    [ndk, keepUser]
  );

  const login = useCallback(() => loginWith(false), [loginWith]);

  const loginWithNip46 = useCallback(
    async (connectionString: string, { resume = false } = {}) => {
      try {
        console.log('=== Starting NIP-46 login ===');
        console.log('Connection string:', connectionString);

        // Clear previous state (a resumed session keeps showing its account while the bunker reconnects)
        if (!resume) {
          localStorage.removeItem('mynostrspace_pubkey');
          setUser(null);
        }
        // Do NOT clear the bunker string yet, in case we fail transiently and want to retry on reload
        // localStorage.removeItem('mynostrspace_semiconnected_bunker');
        localStorage.removeItem('mynostrspace_local_key');
        ndk.signer = undefined;
        setSignerReady(false);

        // Ensure NDK is connected
        console.log('Connecting to NDK relays...');
        await ndk.connect(2000).catch((e) => console.warn('NDK connect:', e));

        // Create NIP46 client and connect
        console.log('Creating NIP46Client...');
        const nip46Client = await NIP46Client.create(ndk);
        nip46Client.onAuthUrl = (url) => {
          console.log('🔗 NIP-46 Auth URL received:', url);
          window.open(url, 'signet-auth', 'width=450,height=700');
        };
        await nip46Client.connect(connectionString);
        console.log('✅ NIP-46 connection established!');

        // Wrap as NDKSigner and set user
        ndk.signer = nip46Client.asSigner();
        const user = await ndk.signer.user();
        setSignerReady(true);

        keepUser(user);
        user.fetchProfile().catch((err) => {
          console.warn('Failed to fetch profile during login, proceeding anyway:', err);
        });
        accountEvents(ndk, user.pubkey);
        localStorage.setItem('mynostrspace_pubkey', user.pubkey);

        // Save bunker URI *without* secret for future auto-logins
        // The secret is likely one-time use; future logins rely on the established Client Key trust
        try {
          const urlObj = new URL(connectionString);
          urlObj.searchParams.delete('secret');
          localStorage.setItem('mynostrspace_semiconnected_bunker', urlObj.toString());
        } catch (e) {
          console.warn('Failed to parse/clean bunker string, saving raw:', e);
          localStorage.setItem('mynostrspace_semiconnected_bunker', connectionString);
        }

        console.log('NIP-46 login complete for:', user.pubkey);
      } catch (error) {
        console.error('NIP-46 Login failed:', error);
        if (resume) {
          // Same end state as before: the resumed account isn't kept without its signer.
          localStorage.removeItem('mynostrspace_pubkey');
          setUser(null);
        }
        alert(
          'Failed to connect to remote signer: ' +
            (error instanceof Error ? error.message : String(error))
        );
        throw error;
      }
    },
    [ndk, keepUser]
  );

  const logout = useCallback(() => {
    const pubkey = ndk.activeUser?.pubkey ?? localStorage.getItem('mynostrspace_pubkey');
    ndk.signer = undefined;
    setSignerReady(false);
    setUser(null);
    dropWaitingSnapshots();
    // The session keys (removing them is also what tells this app's other tabs to reload), the signer keys incl.
    // the NIP-46 client secret (else the bunker session survives logout), and every key of the account.
    forgetAccount(pubkey, localStorage);
    // Purge decrypted DM plaintext so the next account on this browser can't read it. Another tab still running
    // may write a key back while it stops: drop them again once the purge is done.
    clearAllMessages()
      .catch((err) => console.error('Failed to clear message cache:', err))
      .finally(() => forgetAccount(pubkey, localStorage));
  }, [ndk]);

  // Signed out (or signed in as someone else) in another tab: this tab drops what it holds and reloads, instead of
  // writing the old account's data back.
  useEffect(() => {
    if (!user?.pubkey) return;
    return onSignedOutElsewhere(
      user.pubkey,
      () => {
        ndk.signer = undefined;
        setSignerReady(false);
        dropWaitingSnapshots();
        clearAllMessages()
          .catch(() => {})
          .finally(() => window.location.reload());
      },
      window
    );
  }, [ndk, user?.pubkey]);

  // Auto-login if previously logged in
  useEffect(() => {
    const savedPubkey = localStorage.getItem('mynostrspace_pubkey');
    const savedBunker = localStorage.getItem('mynostrspace_semiconnected_bunker');
    // Account first: the account's profile, follows, relays and blocked relays are asked now, in one REQ, while the
    // extension or bunker is still waking up; the feed and profile screens share that answer.
    if (savedPubkey) accountEvents(ndk, savedPubkey);

    if (savedBunker) {
      // Handle NIP-46 Reconnection
      const reconnectNip46 = async () => {
        try {
          await loginWithNip46(savedBunker, { resume: true });
        } catch (err) {
          console.error('Auto-login w/ NIP-46 failed:', err);
        } finally {
          setIsLoading(false);
        }
      };
      reconnectNip46();
    } else if (savedPubkey) {
      let attempts = 0;
      const maxAttempts = 20;

      const checkAndLogin = async () => {
        if (window.nostr) {
          try {
            await loginWith(true);
          } catch (err) {
            console.error('Auto-login failed:', err);
          } finally {
            setIsLoading(false);
          }
        } else {
          attempts++;
          if (attempts < maxAttempts) {
            setTimeout(checkAndLogin, 250);
          } else {
            console.warn('Nostr extension not found after polling.');
            // Same end state as before: no extension, no signed-in screen.
            setUser(null);
            setIsLoading(false);
          }
        }
      };

      checkAndLogin();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Memoized: a new object on every render re-rendered every consumer of the context (the whole app).
  const value = useMemo(
    () => ({
      ndk,
      user,
      isLoading,
      isConnecting,
      isFirstLoad,
      signerReady,
      login,
      loginWithNip46,
      logout,
      relays,
      updateRelays,
    }),
    [
      ndk,
      user,
      isLoading,
      isConnecting,
      isFirstLoad,
      signerReady,
      login,
      loginWithNip46,
      logout,
      relays,
      updateRelays,
    ]
  );

  return <NostrContext.Provider value={value}>{children}</NostrContext.Provider>;
};

// eslint-disable-next-line react-refresh/only-export-components
export const useNostr = () => {
  const context = useContext(NostrContext);
  if (!context) {
    throw new Error('useNostr must be used within a NostrProvider');
  }
  return context;
};
