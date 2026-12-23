// A signer (an extension window left behind, a bunker that is off) may never answer; NDK waits for it for good.
import type { NDKEvent } from '@nostr-dev-kit/ndk';

export const SIGN_WAIT_MS = 60_000;

/**
 * Signs `event`, or throws once the signer has had `ms`. Nothing is sent here, so an answer that comes after that
 * publishes nothing; it only leaves the event signed, and signing the same event again is then done at once.
 */
export async function signWithin(event: NDKEvent, ms = SIGN_WAIT_MS): Promise<void> {
  if (event.sig) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("your signer didn't answer")), ms);
  });
  try {
    await Promise.race([event.sign(), late]);
  } catch (e) {
    // An earlier request for the same event may have been answered while this one waited.
    if (!event.sig) throw e;
  } finally {
    clearTimeout(timer);
  }
}
