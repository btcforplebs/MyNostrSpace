// Lists that stay right whatever order the relays answer in (src/lib/content/newest.ts): Marketplace, streams and the
// logged-out front page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  addressOf,
  applyChanges,
  NewestByAddress,
  withNewest,
  type Addressed,
  type Change,
} from '../src/lib/content/newest.ts';

const page = (p: string) => readFileSync(join(import.meta.dirname, '../src/components', p), 'utf8');
const listing = (d: string, created_at: number, id = `${d}@${created_at}`): Addressed => ({
  id,
  kind: 30402,
  pubkey: 'a'.repeat(64),
  created_at,
  tags: [['d', d]],
});

test('an edited listing replaces the old copy, in either order', () => {
  for (const order of [
    [listing('x', 1), listing('x', 2)],
    [listing('x', 2), listing('x', 1)],
  ]) {
    const newest = new NewestByAddress();
    const changes: Change<{ event: Addressed }>[] = order
      .filter((e) => newest.offer(e))
      .map((event) => ({ address: addressOf(event), item: { event } }));
    assert.deepEqual(
      applyChanges([], changes).map((i) => i.event.id),
      ['x@2']
    );
  }
  const newest = new NewestByAddress();
  assert.equal(newest.offer(listing('t', 5, 'b')), true);
  assert.equal(newest.offer(listing('t', 5, 'c')), false); // a tie: the lower id
  assert.equal(newest.offer(listing('t', 5, 'a')), true);
});

test('a sold copy takes the listing off, and an older active copy does not bring it back', () => {
  const newest = new NewestByAddress();
  const [active, sold] = [listing('x', 1), listing('x', 2)];
  const shown = [{ event: active }, { event: listing('y', 1) }];
  assert.equal(newest.offer(sold), true);
  const after = applyChanges(shown, [{ address: addressOf(sold), item: null }]);
  assert.deepEqual(
    after.map((i) => i.event.id),
    ['y@1']
  );
  assert.equal(newest.offer(active), false);
});

test('a batch is copied before its buffer is emptied (React may run the update later)', () => {
  // What the page does, with an updater that runs after the buffer was cleared.
  let buffer = [1, 2, 3].map((n) => {
    const event = listing(`l${n}`, n);
    return { address: addressOf(event), item: { event } };
  });
  const batch = buffer;
  const later = () => applyChanges([], batch);
  buffer = [];
  assert.equal(buffer.length, 0);
  assert.equal(later().length, 3);
  for (const p of ['Marketplace/MarketplacePage.tsx', 'Film/FilmPage.tsx']) {
    const src = page(p);
    const flush = src.slice(src.indexOf('const flushBuffer'), src.indexOf("sub.on('event'"));
    const updater = flush.slice(flush.search(/set(Products|Movies)\(/));
    assert.match(flush, /const batch = eventBuffer;/, p);
    assert.doesNotMatch(updater, /eventBuffer/, p);
  }
});

test('the front page keeps the newest posts, whatever order they come in', () => {
  const now = 1000;
  const posts = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, created_at: now - i }));
  const want = posts.slice(0, 10).map((p) => p.id);
  for (const order of [posts, [...posts].reverse()]) {
    const got = order.reduce<typeof posts>((list, p) => withNewest(list, p, 10, now), []);
    assert.deepEqual(
      got.map((p) => p.id),
      want
    );
  }
  assert.equal(withNewest(posts, posts[3], 10, now), posts); // a repeat changes nothing
});

test('a post dated in the future never sits on top, but still beats an empty page', () => {
  const now = 1000;
  const ahead = { id: 'ahead', created_at: now + 2700 };
  const skew = { id: 'skew', created_at: now + 30 };
  const old = { id: 'old', created_at: now - 500 };
  const got = [ahead, old, skew].reduce<Array<typeof old>>((l, p) => withNewest(l, p, 10, now), []);
  assert.deepEqual(
    got.map((p) => p.id),
    ['skew', 'old', 'ahead']
  );
  assert.deepEqual(
    withNewest(got.slice(0, 2), ahead, 2, now).map((p) => p.id),
    ['skew', 'old']
  );
});

test('Film keeps reading after quick relays without films have answered', () => {
  const src = page('Film/FilmPage.tsx');
  assert.match(src, /closeOnEose: false/);
  assert.doesNotMatch(src, /closeOnEose: true/);
  assert.match(src, /if \(sub\) sub\.stop\(\)/); // and stops when the page is left
});
