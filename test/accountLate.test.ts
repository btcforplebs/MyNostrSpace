// Account-first startup and the late follow-list retry (src/lib/account/late.ts, accountBoot.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withLateRetry } from '../src/lib/account/late.ts';
import {
  accountEvents,
  ACCOUNT_KINDS,
  followsIn,
  forgetAccountEvents,
  newestByKind,
} from '../src/lib/account/accountBoot.ts';

const tick = () => new Promise((r) => setImmediate(r));

test('an answer in time is used and nothing comes late', async () => {
  let late = 0;
  const got = await withLateRetry(Promise.resolve(['x']), {
    timeoutMs: 1000,
    onLate: () => late++,
  });
  assert.deepEqual(got, ['x']);
  await tick();
  assert.equal(late, 0);
});

test('past the wait: null now, the list once it lands', async () => {
  let release!: (v: string[]) => void;
  const full = new Promise<string[]>((r) => (release = r));
  const lates: string[][] = [];
  const got = await withLateRetry(full, { timeoutMs: 5, onLate: (l) => lates.push(l) });
  assert.equal(got, null);
  release(['a', 'b']);
  await tick();
  assert.deepEqual(lates, [['a', 'b']]);
});

test('an empty answer, early or late, opens nothing again; a failure is an empty answer', async () => {
  let late = 0;
  assert.equal(
    await withLateRetry(Promise.resolve([]), { timeoutMs: 1000, onLate: () => late++ }),
    null
  );
  let release!: (v: string[]) => void;
  const full = new Promise<string[]>((r) => (release = r));
  assert.equal(await withLateRetry(full, { timeoutMs: 5, onLate: () => late++ }), null);
  release([]);
  assert.equal(
    await withLateRetry(Promise.reject(new Error('x')), { timeoutMs: 1000, onLate: () => late++ }),
    null
  );
  await tick();
  assert.equal(late, 0);
});

test('the account is asked once per page load, every kind in one ask', async () => {
  const asks: unknown[] = [];
  const ev = (kind: number, created_at: number, tags: string[][] = []) => ({
    kind,
    created_at,
    tags,
  });
  const ndk = {
    fetchEvents: async (f: unknown) => {
      asks.push(f);
      return new Set([
        ev(3, 1, [['p', 'c'.repeat(64)]]),
        ev(3, 2, [
          ['p', 'd'.repeat(64)],
          ['p', 'bad'],
        ]),
        ev(0, 5),
      ]);
    },
  } as never;
  const [a, b] = await Promise.all([accountEvents(ndk, 'me'), accountEvents(ndk, 'me')]);
  assert.equal(asks.length, 1);
  assert.deepEqual(asks[0], { kinds: ACCOUNT_KINDS, authors: ['me'] });
  assert.deepEqual(ACCOUNT_KINDS, [0, 3, 10002, 10006]);
  assert.equal(a, b);
  assert.deepEqual(followsIn(a.find((e) => e.kind === 3)), ['d'.repeat(64)]); // newest kind 3, valid keys only
  forgetAccountEvents(ndk, 'me');
  await accountEvents(ndk, 'me');
  assert.equal(asks.length, 2);
});

test('newestByKind keeps the newest of each kind', () => {
  const out = newestByKind([
    { kind: 3, created_at: 9 },
    { kind: 3, created_at: 1 }, // an older copy arriving later never wins
    { kind: 0, created_at: 2 },
  ]);
  assert.deepEqual(
    out.map((e) => [e.kind, e.created_at]),
    [
      [3, 9],
      [0, 2],
    ]
  );
});
