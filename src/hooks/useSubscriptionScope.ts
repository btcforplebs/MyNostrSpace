import { useCallback, useEffect, useRef } from 'react';

interface Stoppable {
  stop(): void;
}

/**
 * Subscriptions a component opens outside an effect (a "load more" click, a stats button) are stopped when it
 * unmounts: `track(ndk.subscribe(...))`. Without it a closeOnEose subscription whose relay never sends EOSE stays open
 * for good and keeps calling setState on an unmounted component. test/subscriptions.test.ts checks that every
 * ndk.subscribe in src is either tracked or stopped.
 */
export function useSubscriptionScope() {
  const subs = useRef(new Set<Stoppable>());
  useEffect(() => {
    const open = subs.current;
    return () => {
      for (const s of open) {
        try {
          s.stop();
        } catch {
          /* already stopped */
        }
      }
      open.clear();
    };
  }, []);
  return useCallback(<T extends Stoppable>(sub: T): T => {
    subs.current.add(sub);
    (sub as unknown as { on?: (e: string, f: () => void) => void }).on?.('close', () =>
      subs.current.delete(sub)
    );
    return sub;
  }, []);
}
