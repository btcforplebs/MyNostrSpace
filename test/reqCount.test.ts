// NIP-45 COUNT best-of (src/lib/requests/countBest.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestCount, withinOrNull } from '../src/lib/requests/countBest.ts';

test('the highest answer wins; relays without COUNT give null', () => {
  assert.equal(bestCount([5280, null, 14952, undefined]), 14952);
  assert.equal(bestCount([0, null]), 0);
  assert.equal(bestCount([null, null]), null);
  assert.equal(bestCount([]), null);
  assert.equal(bestCount([NaN, -1, null]), null);
});

test('a relay that never answers gives null and its ask is cancelled', async () => {
  let cancelled = 0;
  const never = new Promise<number>(() => {});
  assert.equal(await withinOrNull(never, 10, () => cancelled++), null);
  assert.equal(cancelled, 1);
  assert.equal(await withinOrNull(Promise.resolve(7), 1000, () => cancelled++), 7);
  assert.equal(await withinOrNull(Promise.reject(new Error('closed')), 1000), null);
  assert.equal(cancelled, 1);
});
