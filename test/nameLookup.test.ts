// /p/<name> opens the person with that name, never a near match (src/lib/profile/nameLookup.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { personNamed } from '../src/lib/profile/nameLookup.ts';

const p = (pubkey: string, profile: unknown, created_at = 1) => ({
  pubkey,
  created_at,
  content: typeof profile === 'string' ? profile : JSON.stringify(profile),
});

test('only an exact name or display name counts, whatever its capitals', () => {
  const people = [
    p('a', 'not json'),
    p('b', { name: 'tommy', about: 'tom' }),
    p('c', { name: 'x', display_name: ' Tom ' }),
    p('d', { name: 'tom' }),
  ];
  assert.equal(personNamed(people, 'tom'), 'c');
  assert.equal(personNamed(people, 'TOMMY'), 'b');
  assert.equal(personNamed(people, 'to'), null);
  assert.equal(personNamed(people, ' '), null);
  assert.equal(personNamed([p('a', 'null'), p('b', { name: 5 })], 'nobody'), null);
});

test('a name someone gave up no longer finds them', () => {
  const people = [p('a', { name: 'new' }, 9), p('a', { name: 'tom' }, 2)];
  assert.equal(personNamed(people, 'tom'), null);
});
