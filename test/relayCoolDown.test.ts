// Failure cool-down (src/lib/relays/coolDown.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coolDowns, COOL_DOWN_MS } from '../src/lib/relays/coolDown.ts';

const R = 'wss://relay.example';

test('steps are 60/120/300/600 s and stay at the last', () => {
  assert.deepEqual(COOL_DOWN_MS, [60_000, 120_000, 300_000, 600_000]);
  const now = 1_000_000;
  const c = coolDowns({ now: () => now });
  const waits = [1, 2, 3, 4, 5].map(() => c.failed(R) - now);
  assert.deepEqual(waits, [60_000, 120_000, 300_000, 600_000, 600_000]);
});

test('a relay may open again once its cool-down is over', () => {
  let now = 0;
  const c = coolDowns({ now: () => now });
  assert.equal(c.until(R), 0);
  c.failed(R);
  assert.equal(c.until(R), 60_000);
  now = 60_000;
  assert.equal(c.until(R), 0);
});

test('a connect that opens ends it and resets the steps', () => {
  const now = 0;
  const c = coolDowns({ now: () => now });
  c.failed(R);
  c.failed(R);
  c.connected(R);
  assert.equal(c.until(R), 0);
  assert.equal(c.failed(R) - now, 60_000);
});

test('online ends every cool-down', () => {
  const c = coolDowns({ now: () => 0 });
  c.failed(R);
  c.failed('wss://other');
  c.online();
  assert.equal(c.until(R), 0);
  assert.equal(c.until('wss://other'), 0);
});
