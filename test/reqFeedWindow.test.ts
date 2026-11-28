// The feed's 500-note ceiling (src/lib/requests/feedWindow.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capNotes, capOlder, mergeNewestFirst, MAX_NOTES } from '../src/lib/requests/feedWindow.ts';

const notes = (n: number, top = 10_000) =>
  Array.from({ length: n }, (_, i) => ({ id: `n${i}`, created_at: top - i }));

test('the ceiling is 500', () => assert.equal(MAX_NOTES, 500));

test('a note joining at the top pushes the oldest out', () => {
  const out = capNotes(notes(510));
  assert.equal(out.length, 500);
  assert.equal(out[0].id, 'n0');
  assert.equal(out.at(-1)!.id, 'n499');
});

test('a load-more page pushes the newest out, so the page just read stays', () => {
  const out = capOlder(notes(510));
  assert.equal(out.length, 500);
  assert.equal(out[0].id, 'n10');
  assert.equal(out.at(-1)!.id, 'n509');
});

test('the note the reader is on is never dropped', () => {
  assert.equal(capNotes(notes(600), 500, { protect: 'n550' }).at(-1)!.id, 'n550');
  assert.equal(capOlder(notes(600), 500, { protect: 'n20' })[0].id, 'n20');
});

test('under the ceiling nothing changes', () => {
  const list = notes(10);
  assert.equal(capNotes(list), list);
  assert.equal(capOlder(list), list);
});

test('mergeNewestFirst: placed by time, each id once', () => {
  const list = [
    { id: 'a', created_at: 30 },
    { id: 'c', created_at: 10 },
  ];
  const out = mergeNewestFirst(list, [
    { id: 'b', created_at: 20 },
    { id: 'a', created_at: 30 },
    { id: 'd', created_at: 40 },
  ]);
  assert.deepEqual(
    out.map((n) => n.id),
    ['d', 'a', 'b', 'c']
  );
  assert.equal(mergeNewestFirst(list, [{ id: 'a', created_at: 30 }]), list);
});
