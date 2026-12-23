// Live streams (src/lib/content/streams.ts): what counts as on, and which copy a stream page shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { betterCopy, isLiveNow, STREAM_STALE_S, withStream } from '../src/lib/content/streams.ts';
import { NewestByAddress, type Addressed } from '../src/lib/content/newest.ts';

const NOW = 1_800_000_000;
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const stream = (status: string | null, age: number, d = 'x', pubkey = A): Addressed => ({
  id: `${d}-${status}-${age}`,
  kind: 30311,
  pubkey,
  created_at: NOW - age,
  tags: [
    ['d', d],
    ['streaming', 'https://s.example/x.m3u8'],
    ...(status ? [['status', status]] : []),
  ],
});
const page = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');

test('live, ended, and live but silent for a day', () => {
  assert.equal(isLiveNow(stream('live', 60), NOW), true);
  assert.equal(isLiveNow(stream('LIVE', 60), NOW), true);
  assert.equal(isLiveNow(stream(null, 60), NOW), true);
  assert.equal(isLiveNow(stream('ended', 60), NOW), false);
  assert.equal(isLiveNow(stream('planned', 60), NOW), false);
  assert.equal(isLiveNow(stream('live', STREAM_STALE_S + 1), NOW), false);
});

test('an ended stream leaves the list, whichever copy arrives first', () => {
  const [live, ended, other] = [stream('live', 90), stream('ended', 30), stream('live', 10, 'y')];
  for (const order of [
    [live, other, ended],
    [ended, live, other],
  ]) {
    const newest = new NewestByAddress();
    const list = order
      .filter((e) => newest.offer(e))
      .reduce<Addressed[]>((l, e) => withStream(l, e, B, NOW), []);
    assert.deepEqual(
      list.map((e) => e.id),
      [other.id]
    );
  }
});

test('one entry per stream, the pinned account first, then the newest', () => {
  const pinned = stream('live', 500, 'p', B);
  const list = [stream('live', 90), stream('live', 20), stream('live', 40, 'y'), pinned].reduce<
    Addressed[]
  >((l, e) => withStream(l, e, B, NOW), []);
  assert.deepEqual(
    list.map((e) => e.id),
    [pinned.id, 'x-live-20', 'y-live-40']
  );
});

test("a stream page: the newest copy wins, and nobody else's beats the person's own", () => {
  const [old, now] = [stream('live', 90), stream('ended', 30)];
  assert.equal(betterCopy(null, old, A), old);
  assert.equal(betterCopy(old, now, A), now);
  assert.equal(betterCopy(now, old, A), now);
  const fake = stream('live', 1, 'x', B); // newer, but only names A
  assert.equal(betterCopy(old, fake, A), old);
  assert.equal(betterCopy(fake, old, A), old);
});

test('stream and room pages ask at once, for the id exactly as linked', () => {
  const hook = page('hooks/useLiveEvent.ts');
  assert.match(hook, /'#d': \[identifier\]/);
  for (const p of ['components/Live/LiveStreamPage.tsx', 'components/Rooms/RoomPage.tsx']) {
    assert.match(page(p), /useLiveEvent\(/, p);
    assert.doesNotMatch(page(p), /isLoading|identifier\.toLowerCase|dTag\.toLowerCase/, p);
  }
});
