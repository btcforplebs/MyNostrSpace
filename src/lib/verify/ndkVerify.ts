// Puts verifyRelayEvent in front of NDK's own check (NDK 2.18). Every relay event goes through
// ndk.subManager.dispatchEvent before any subscription sees it: a copy that fails is dropped there (it is never even
// recorded as seen on that relay, so a forged copy can't make the real one look like a duplicate), and a copy that
// passes is handed on marked verified, so NDK doesn't check it again with its slower, id-blind check. Events from the
// cache and optimistic publishes are not re-checked, as before. (NDKEvent.verifySignature is a per-instance bound
// function in NDK 2.18, so patching the prototype does nothing: test/verifyRelayEvent.test.ts guards this path.)
import type NDK from '@nostr-dev-kit/ndk';
import { NDKEvent, type NDKRelay } from '@nostr-dev-kit/ndk';
import type { Event } from 'nostr-tools/pure';
import { loadWasmVerifier, verifyRelayEvent } from './verifyRelayEvent.ts';

type Dispatch = (event: Event | NDKEvent, relay?: NDKRelay, optimisticPublish?: boolean) => void;
const installed = new WeakSet<NDK>();
let wasm: Promise<boolean> | null = null;

/** -> false when NDK's internals aren't where this expects them (nothing is changed then). */
export function installEventVerifier(ndk: NDK): boolean {
  if (installed.has(ndk)) return true;
  const manager = (ndk as unknown as { subManager?: { dispatchEvent?: Dispatch } }).subManager;
  if (!manager?.dispatchEvent) return false;
  installed.add(ndk);
  wasm ??= loadWasmVerifier();
  const dispatch = manager.dispatchEvent.bind(manager);
  manager.dispatchEvent = (event, relay, optimisticPublish = false) => {
    if (!relay || optimisticPublish || event instanceof NDKEvent)
      return dispatch(event, relay, optimisticPublish);
    if (!verifyRelayEvent(event)) {
      (
        ndk as unknown as { reportInvalidSignature?: (e: NDKEvent, r?: NDKRelay) => void }
      ).reportInvalidSignature?.(new NDKEvent(ndk, event), relay);
      return;
    }
    const checked = new NDKEvent(ndk, event) as NDKEvent & { signatureVerified?: boolean };
    checked.signatureVerified = true;
    return dispatch(checked, relay, optimisticPublish);
  };
  return true;
}
