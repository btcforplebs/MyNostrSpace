// Author chunks + one feed kind set (src/lib/requests/chunks.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  authorFilters,
  chunk,
  AUTHOR_CHUNK,
  FEED_KINDS,
  isFeedReply,
} from '../src/lib/requests/chunks.ts';

const pk = (i: number) => i.toString(16).padStart(64, '0');

test('authors split into filters of AUTHOR_CHUNK, the rest of the filter kept', () => {
  const authors = Array.from({ length: 600 }, (_, i) => pk(i));
  const fs = authorFilters({ kinds: [1, 6], limit: 25, until: 100 }, authors);
  assert.equal(AUTHOR_CHUNK, 250);
  assert.deepEqual(
    fs.map((f) => f.authors!.length),
    [250, 250, 100]
  );
  for (const f of fs)
    assert.deepEqual(
      { ...f, authors: undefined },
      { kinds: [1, 6], limit: 25, until: 100, authors: undefined }
    );
  assert.deepEqual(
    fs.flatMap((f) => f.authors),
    authors
  );
});

test('duplicates dropped; no authors means no filter', () => {
  assert.deepEqual(authorFilters({ kinds: [1] }, [pk(1), pk(1), pk(2)]), [
    { kinds: [1], authors: [pk(1), pk(2)] },
  ]);
  assert.deepEqual(authorFilters({ kinds: [1] }, []), []);
  assert.throws(() => chunk([1], 0));
});

test('the feed pages the kinds it subscribes to, and a repost stays in the feed', () => {
  assert.deepEqual(FEED_KINDS, [1, 6]);
  assert.equal(isFeedReply({ kind: 1, tags: [['e', 'x']] }), true);
  assert.equal(isFeedReply({ kind: 1, tags: [['p', 'x']] }), false);
  // a kind 6 repost carries an e tag; the old paging filter dropped it as a reply
  assert.equal(
    isFeedReply({
      kind: 6,
      tags: [
        ['e', 'x'],
        ['p', 'y'],
      ],
    }),
    false
  );
});
