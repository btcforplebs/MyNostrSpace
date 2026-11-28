// One REQ, many filters, split back (src/lib/requests/queryMany.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitByFilter } from '../src/lib/requests/queryMany.ts';

const ME = 'a'.repeat(64),
  OTHER = 'b'.repeat(64);
const ev = (id: string, o: Record<string, unknown>) => ({
  id,
  kind: 1,
  pubkey: OTHER,
  created_at: 100,
  tags: [] as string[][],
  content: '',
  ...o,
});

test('each filter gets the events it matches; one event can be in several', () => {
  const mention = ev('m', { tags: [['p', ME]] });
  const mine = ev('o', { pubkey: ME });
  const both = ev('b', { pubkey: ME, tags: [['p', ME]] });
  const recipe = ev('r', { kind: 30023, pubkey: ME, tags: [['t', 'recipe']] });
  const [mentions, posts, recipes] = splitByFilter(
    [mention, mine, both, recipe],
    [
      { kinds: [1], '#p': [ME], limit: 20 },
      { kinds: [1], authors: [ME], limit: 20 },
      { kinds: [30023], authors: [ME], '#t': ['recipe'], limit: 1 },
    ]
  );
  assert.deepEqual(
    mentions.map((e) => e.id),
    ['m', 'b']
  );
  assert.deepEqual(
    posts.map((e) => e.id),
    ['o', 'b']
  );
  assert.deepEqual(
    recipes.map((e) => e.id),
    ['r']
  );
});

test('limit is not a match condition', () => {
  const [all] = splitByFilter([ev('1', {}), ev('2', {})], [{ kinds: [1], limit: 1 }]);
  assert.equal(all.length, 2);
});
