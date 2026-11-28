// Settle-early (src/lib/relays/settle.ts): a screen's answer without waiting on the slowest relay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settleWatch, SETTLE_GRACE_MS } from '../src/lib/relays/settle.ts';

/** Manual timers: run(ms) fires what is due. */
function clock() {
  let now = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let id = 0;
  return {
    timer: (fn: () => void, ms: number) => {
      timers.set(++id, { at: now + ms, fn });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clear: (t: ReturnType<typeof setTimeout>) => void timers.delete(t as unknown as number),
    run(ms: number) {
      now += ms;
      for (const [k, t] of [...timers])
        if (t.at <= now) {
          timers.delete(k);
          t.fn();
        }
    },
    pending: () => timers.size,
  };
}

test('settles when half the relays (rounded up) answered', () => {
  const c = clock();
  let fired = 0;
  const w = settleWatch(5, () => fired++, c);
  w.answered();
  w.answered();
  assert.equal(fired, 0);
  w.answered(); // 3 of 5
  assert.equal(fired, 1);
  w.answered();
  w.answered();
  assert.equal(fired, 1); // once only
  assert.equal(c.pending(), 0); // the grace timer is cleared
});

test('settles the grace period after the first answer, not before', () => {
  const c = clock();
  let fired = 0;
  const w = settleWatch(10, () => fired++, c);
  c.run(5000); // no answer yet: waits
  assert.equal(fired, 0);
  w.answered();
  c.run(SETTLE_GRACE_MS - 1);
  assert.equal(fired, 0);
  c.run(1);
  assert.equal(fired, 1);
});

test('failures are not answers, but every relay done settles', () => {
  const c = clock();
  let fired = 0;
  const w = settleWatch(3, () => fired++, c);
  w.failed();
  w.failed();
  assert.equal(fired, 0);
  w.failed();
  assert.equal(fired, 1);
  assert.equal(w.settled(), true);
});

test('half needs answers: failures never count toward it', () => {
  const c = clock();
  let fired = 0;
  const w = settleWatch(4, () => fired++, c);
  w.failed();
  w.failed();
  w.answered(); // 1 answered of 4, 3 done
  assert.equal(fired, 0);
  w.answered(); // 2 of 4 = half
  assert.equal(fired, 1);
});

test('no relays at all: settled at once', () => {
  let fired = 0;
  settleWatch(0, () => fired++, clock());
  assert.equal(fired, 1);
});
