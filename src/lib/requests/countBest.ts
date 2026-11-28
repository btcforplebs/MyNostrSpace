// NIP-45 COUNT across relays: each relay counts what it holds, so the best answer is the highest; a relay that
// doesn't support COUNT (CLOSED, NOTICE, or silence) gives null. All null -> null: the caller falls back to
// counting events itself.

/** The highest count any relay answered, or null when none did. */
export function bestCount(answers: Array<number | null | undefined>): number | null {
  const ok = answers.filter(
    (n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
  );
  return ok.length ? Math.max(...ok) : null;
}

/** `ask` raced against `ms`: a relay that never answers gives null. `cancel` runs on timeout. */
export function withinOrNull<T>(
  ask: Promise<T>,
  ms: number,
  cancel?: () => void
): Promise<T | null> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    ask.catch(() => null),
    new Promise<null>((resolve) => {
      t = setTimeout(() => {
        cancel?.();
        resolve(null);
      }, ms);
      (t as { unref?: () => void })?.unref?.();
    }),
  ]).finally(() => clearTimeout(t));
}
