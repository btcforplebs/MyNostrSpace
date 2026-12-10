// Route chunks that can be loaded before React renders. React.lazy always suspends on its first render, even when
// the chunk is already in, and React 19 then holds the revealed route back until 300 ms after the Suspense fallback
// showed (its fallback throttle): every first paint cost ~300 ms with every chunk cached. A lazyRoute whose chunk
// was preloaded (main.tsx awaits the current route's chunk before the first render) renders at once, with no
// fallback; one that wasn't suspends like React.lazy.
import { createElement, type ComponentType } from 'react';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComponent = ComponentType<any>;

export interface LazyRoute<C extends AnyComponent> {
  (props: React.ComponentProps<C>): React.ReactElement;
  preload: () => Promise<unknown>;
}

export function lazyRoute<C extends AnyComponent>(
  load: () => Promise<{ default: C }>
): LazyRoute<C> {
  let mod: C | undefined;
  let failed: unknown;
  let pending: Promise<unknown> | undefined;
  const preload = () =>
    (pending ??= load().then(
      (m) => {
        mod = m.default;
      },
      (err) => {
        failed = err; // the render throws it to the ErrorBoundary, as React.lazy does
      }
    ));
  const Route = ((props: React.ComponentProps<C>) => {
    if (mod) return createElement(mod, props);
    if (failed) throw failed;
    // Not in yet: suspend (the nearest Suspense shows its fallback), as React.lazy does.
    throw preload();
  }) as LazyRoute<C>;
  Route.preload = preload;
  return Route;
}
