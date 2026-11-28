// Stats kept across scroll, capped (src/lib/requests/idleCache.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pruneIdle, touchIdle } from '../src/lib/requests/idleCache.ts';

const entry = (listening: boolean) => ({ subscribers: new Set(listening ? ['l'] : []) });

test('idle entries stay until the cap, then the oldest idle go first; ones in use never do', () => {
  const m = new Map([
    ['a', entry(false)],
    ['b', entry(true)],
    ['c', entry(false)],
    ['d', entry(false)],
  ]);
  assert.equal(pruneIdle(m, 10), 0);
  touchIdle(m, 'a'); // 'a' was just left idle: it moves to the back
  assert.equal(pruneIdle(m, 2), 2);
  assert.deepEqual([...m.keys()], ['b', 'a']);
});
