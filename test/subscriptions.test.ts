// Every ndk.subscribe in src is closed: tracked by useSubscriptionScope, or stopped (directly or through the ref it
// is kept in) somewhere after it is opened. A bare, unassigned subscribe fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

export function unclosed(source: string): number[] {
  const re = /(?:([\w.]+)\s*=\s*)?(track\()?\s*(?:this\.)?ndk\.subscribe\(/g;
  const bad: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    const line = source.slice(0, m.index).split('\n').length;
    if (m[2]) continue;
    const name = m[1]?.split('.').pop();
    if (!name) {
      bad.push(line);
      continue;
    }
    const after = source.slice(m.index);
    const stopped = (v: string) =>
      new RegExp(`\\b${v.replace(/\./g, '\\.')}\\??\\.stop\\(`).test(after);
    // kept in a ref or field and stopped through it: `subRef.current = sub` ... `subRef.current.stop()`
    const kept = [...after.matchAll(new RegExp(`([\\w.]+)\\s*=\\s*${name}\\b`, 'g'))].map(
      (k) => k[1]
    );
    if (!stopped(name) && !kept.some(stopped)) bad.push(line);
  }
  return bad;
}

test('no subscription in src is left open', () => {
  const found: string[] = [];
  for (const f of walk(join(ROOT, 'src'))) {
    if (!/\.(ts|tsx)$/.test(f)) continue;
    for (const line of unclosed(readFileSync(f, 'utf8')))
      found.push(`${f.slice(ROOT.length + 1)}:${line}`);
  }
  assert.deepEqual(found, []);
});

test('the scan can fail: an unstopped load-more and a bare subscribe are caught', () => {
  const effect = `useEffect(() => { const sub = ndk.subscribe(a); return () => sub.stop(); });`;
  const loadMore = `const more = () => { const sub = ndk.subscribe(b, { closeOnEose: true }); sub.on('eose', f); };`;
  assert.deepEqual(unclosed(effect), []);
  assert.deepEqual(unclosed(effect + '\n' + loadMore), [2]);
  assert.deepEqual(unclosed(`ndk.subscribe(c);`), [1]);
  assert.deepEqual(unclosed(`const s = track(ndk.subscribe(d));`), []);
  assert.deepEqual(
    unclosed(`const sub = ndk.subscribe(e); subRef.current = sub; subRef.current?.stop();`),
    []
  );
});

test('the Nostr context value is memoized', () => {
  const ctx = readFileSync(join(ROOT, 'src/context/NostrContext.tsx'), 'utf8');
  assert.match(ctx, /const value = useMemo\(/);
  assert.match(ctx, /value=\{value\}/);
  for (const fn of ['login', 'loginWithNip46', 'logout', 'updateRelays'])
    assert.match(ctx, new RegExp(`const ${fn} = useCallback\\(`));
});
