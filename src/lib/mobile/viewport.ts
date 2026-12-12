// The part of the page the reader can see right now. On iOS Safari the on-screen keyboard covers the page
// without resizing it (100dvh stays the full height), so a bottom-pinned composer would sit under the keyboard.
// window.visualViewport shrinks with the keyboard; mirroring it into --vv-height / --vv-top lets CSS size the
// full-screen chat to the visible part (styles/mobile.css). Chrome on Android resizes the page itself
// (interactive-widget=resizes-content in index.html), and the numbers then agree.

export interface VisibleArea {
  height: number;
  offsetTop: number;
}

/** CSS custom properties for a visible area; null when there is nothing sane to write. */
export function viewportVars(area: VisibleArea | null | undefined): Record<string, string> | null {
  if (!area) return null;
  const { height, offsetTop } = area;
  if (!Number.isFinite(height) || height <= 0) return null;
  const top = Number.isFinite(offsetTop) && offsetTop > 0 ? offsetTop : 0;
  return { '--vv-height': `${Math.round(height)}px`, '--vv-top': `${Math.round(top)}px` };
}

interface StyleTarget {
  style: { setProperty(name: string, value: string): void };
}

interface ViewportSource extends VisibleArea {
  addEventListener(type: 'resize' | 'scroll', fn: () => void): void;
  removeEventListener(type: 'resize' | 'scroll', fn: () => void): void;
}

/** Keeps the vars in step with the visual viewport; returns the stop function. A browser without one: no-op. */
export function trackVisualViewport(
  vv: ViewportSource | null | undefined,
  target: StyleTarget,
  schedule: (fn: () => void) => unknown = (fn) => fn()
): () => void {
  if (!vv) return () => {};
  let queued = false;
  // A custom property changed on <html> restyles the whole document, and visualViewport fires on every
  // scroll frame; write only when the rounded numbers actually move.
  let last = '';
  const write = () => {
    queued = false;
    const vars = viewportVars(vv);
    if (!vars) return;
    const key = `${vars['--vv-height']} ${vars['--vv-top']}`;
    if (key === last) return;
    last = key;
    for (const [k, v] of Object.entries(vars)) target.style.setProperty(k, v);
  };
  const onChange = () => {
    if (queued) return;
    queued = true;
    schedule(write);
  };
  write();
  vv.addEventListener('resize', onChange);
  vv.addEventListener('scroll', onChange);
  return () => {
    vv.removeEventListener('resize', onChange);
    vv.removeEventListener('scroll', onChange);
  };
}
