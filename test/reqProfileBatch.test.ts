// Batched profile lookups (src/lib/requests/profileBatch.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileBatcher, MAX_AUTHORS } from '../src/lib/requests/profileBatch.ts';

function manual() {
  const timers: Array<() => void> = [];
  return {
    setTimer: (fn: () => void) => {
      timers.push(fn);
      return 0 as unknown as ReturnType<typeof setTimeout>;
    },
    fire: () => timers.splice(0).forEach((f) => f()),
    count: () => timers.length,
  };
}
const pk = (i: number) => i.toString(16).padStart(64, '0');

test('every pubkey asked within the window goes out in one lookup', async () => {
  const t = manual();
  const calls: string[][] = [];
  const b = profileBatcher({ fetch: async (pks) => void calls.push(pks), setTimer: t.setTimer });
  const done = [b.want(pk(1)), b.want(pk(2)), b.want(pk(3)), b.want(pk(2))];
  assert.equal(t.count(), 1); // one timer for the whole window
  assert.equal(b.pending(), 3);
  t.fire();
  await Promise.all(done);
  assert.deepEqual(calls, [[pk(1), pk(2), pk(3)]]);
});

test('more than MAX_AUTHORS split into lookups of at most MAX_AUTHORS', async () => {
  const t = manual();
  const calls: string[][] = [];
  const b = profileBatcher({ fetch: async (pks) => void calls.push(pks), setTimer: t.setTimer });
  const all = Array.from({ length: MAX_AUTHORS * 2 + 5 }, (_, i) => b.want(pk(i + 1)));
  t.fire();
  await Promise.all(all);
  assert.deepEqual(
    calls.map((c) => c.length),
    [MAX_AUTHORS, MAX_AUTHORS, 5]
  );
});

test('a profile already held is never asked; one in flight is shared', async () => {
  const t = manual();
  const calls: string[][] = [];
  let release!: () => void;
  const b = profileBatcher({
    fetch: (pks) => {
      calls.push(pks);
      return new Promise<void>((r) => (release = r));
    },
    has: (p) => p === pk(9),
    setTimer: t.setTimer,
  });
  await b.want(pk(9)); // resolves at once
  const first = b.want(pk(1));
  t.fire();
  const again = b.want(pk(1)); // in flight: joins it, no new batch
  assert.equal(b.pending(), 0);
  assert.equal(t.count(), 0);
  release();
  await Promise.all([first, again]);
  assert.deepEqual(calls, [[pk(1)]]);
});

test('a failed lookup still settles everyone waiting on it', async () => {
  const t = manual();
  const b = profileBatcher({
    fetch: async () => {
      throw new Error('relays down');
    },
    setTimer: t.setTimer,
  });
  const p = b.want(pk(1));
  t.fire();
  const joined = b.want(pk(1)); // joins the failing lookup while it is in flight
  await p; // resolves, never rejects
  await joined;
});
