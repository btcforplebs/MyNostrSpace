// Phone layout guarantees (styles/mobile.css, lib/mobile/viewport.ts, index.html's viewport tag).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { trackVisualViewport, viewportVars } from '../src/lib/mobile/viewport.ts';

const ROOT = join(import.meta.dirname, '..');
const SRC = join(ROOT, 'src');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

test('every 100vh is followed by a 100dvh line (the browser bar on a phone hides the bottom of 100vh)', () => {
  const bad: string[] = [];
  for (const f of walk(SRC).filter((p) => /\.(css|tsx|ts)$/.test(p))) {
    const lines = readFileSync(f, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (/\b100vh\b/.test(line) && !/\b100dvh\b/.test(lines[i + 1] ?? '')) {
        bad.push(`${relative(ROOT, f)}:${i + 1}`);
      }
    });
  }
  assert.deepEqual(bad, []);
});

test('the viewport tag lets the page use the notch area and shrink for the Android keyboard', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const content = html.match(/<meta\s+name="viewport"\s+content="([^"]*)"/)?.[1] ?? '';
  assert.match(content, /width=device-width/);
  assert.match(content, /viewport-fit=cover/);
  assert.match(content, /interactive-widget=resizes-content/);
  // Pinch zoom stays available.
  assert.doesNotMatch(content, /user-scalable=no|maximum-scale=1(\.0)?\b/);
});

test('mobile.css has no rule outside its max-width media query (desktop gets none of it)', () => {
  const css = stripComments(readFileSync(join(SRC, 'styles/mobile.css'), 'utf8'));
  // Remove every top-level @media (max-width: ...) { ... } block by brace matching; nothing else may remain.
  let rest = '';
  let i = 0;
  while (i < css.length) {
    const at = css.indexOf('@media', i);
    if (at < 0) {
      rest += css.slice(i);
      break;
    }
    rest += css.slice(i, at);
    const open = css.indexOf('{', at);
    assert.match(css.slice(at, open), /^@media \(max-width: 768px\)\s*$/);
    let depth = 0;
    let j = open;
    for (; j < css.length; j++) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}' && --depth === 0) break;
    }
    i = j + 1;
  }
  assert.equal(rest.trim(), '');
});

test('mobile.css is loaded, after index.css', () => {
  const main = readFileSync(join(SRC, 'main.tsx'), 'utf8');
  const a = main.indexOf("import './index.css'");
  const b = main.indexOf("import './styles/mobile.css'");
  assert.ok(a >= 0 && b > a);
});

test('text inputs are 16px on phones, so Safari does not zoom in on focus', () => {
  const css = stripComments(readFileSync(join(SRC, 'index.css'), 'utf8'));
  const block = css.match(/@media \(max-width: 768px\)\s*{([\s\S]*?)\n}/)?.[1] ?? '';
  assert.match(block, /input,\s*textarea,\s*select\s*{\s*font-size:\s*16px !important;/);
});

test('viewportVars: the visible area in px, rounded; nothing for a missing or empty area', () => {
  assert.deepEqual(viewportVars({ height: 512.4, offsetTop: 88.6 }), {
    '--vv-height': '512px',
    '--vv-top': '89px',
  });
  assert.deepEqual(viewportVars({ height: 844, offsetTop: -3 }), {
    '--vv-height': '844px',
    '--vv-top': '0px',
  });
  assert.equal(viewportVars({ height: 0, offsetTop: 0 }), null);
  assert.equal(viewportVars({ height: NaN, offsetTop: 0 }), null);
  assert.equal(viewportVars(null), null);
});

test('trackVisualViewport follows the keyboard opening and closing, and stops cleanly', () => {
  const listeners = new Map<string, () => void>();
  const vv = {
    height: 844,
    offsetTop: 0,
    addEventListener: (t: string, fn: () => void) => listeners.set(t, fn),
    removeEventListener: (t: string) => listeners.delete(t),
  };
  const written: Record<string, string> = {};
  const target = { style: { setProperty: (k: string, v: string) => (written[k] = v) } };
  const stop = trackVisualViewport(vv, target);
  assert.equal(written['--vv-height'], '844px');
  vv.height = 508; // keyboard up
  vv.offsetTop = 120;
  listeners.get('resize')!();
  assert.equal(written['--vv-height'], '508px');
  assert.equal(written['--vv-top'], '120px');
  vv.height = 844; // keyboard down
  vv.offsetTop = 0;
  listeners.get('scroll')!();
  assert.equal(written['--vv-height'], '844px');
  stop();
  assert.equal(listeners.size, 0);
  // A browser without visualViewport: no-op.
  assert.doesNotThrow(() => trackVisualViewport(undefined, target)());
});

test('trackVisualViewport skips the write when the rounded numbers have not moved', () => {
  const listeners = new Map<string, () => void>();
  const vv = {
    height: 844,
    offsetTop: 0,
    addEventListener: (t: string, fn: () => void) => listeners.set(t, fn),
    removeEventListener: (t: string) => listeners.delete(t),
  };
  let writes = 0;
  const target = { style: { setProperty: () => void writes++ } };
  trackVisualViewport(vv, target);
  assert.equal(writes, 2); // first paint: both vars
  vv.height = 844.3; // sub-pixel jitter while scrolling: same rounded value
  listeners.get('scroll')!();
  listeners.get('resize')!();
  assert.equal(writes, 2);
  vv.height = 508;
  listeners.get('resize')!();
  assert.equal(writes, 4);
});

test('Navbar links mark the current page (NavLink, Home matched exactly)', () => {
  const nav = readFileSync(join(SRC, 'components/Shared/Navbar.tsx'), 'utf8');
  const bar = nav.slice(nav.indexOf('<nav className="navbar-container">'), nav.indexOf('</nav>'));
  assert.doesNotMatch(bar, /<Link\b/);
  assert.match(bar, /<NavLink to="\/" end>\s*Home\s*<\/NavLink>/);
});
