// Profile save (utils/profileContent.ts): a spec kind 0 built from the raw copy plus the form's changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedFields, serializeProfile } from '../src/utils/profileContent.ts';

const raw = JSON.stringify({
  name: 'alice',
  display_name: 'Alice',
  picture: 'https://p/old.png',
  about: 'hi',
  bot: false,
  pronouns: 'she/her',
  lud16: 'alice@example.com',
});

test('only changed fields are written, unknown raw fields are kept', () => {
  const out = JSON.parse(serializeProfile(raw, { display_name: 'Alice B' }));
  assert.equal(out.display_name, 'Alice B');
  assert.equal(out.pronouns, 'she/her');
  assert.equal(out.bot, false);
  assert.equal(out.lud16, 'alice@example.com');
  assert.equal(out.displayName, undefined);
});

test('never writes NDK-only keys; repairs a camelCase displayName from earlier saves', () => {
  const damaged = JSON.stringify({
    name: 'bob',
    displayName: 'Bob',
    profileEvent: JSON.stringify({ id: 'x', content: '{"profileEvent":"..."}' }),
    created_at: 1700000000,
  });
  const out = JSON.parse(serializeProfile(damaged, {}));
  assert.deepEqual(out, { name: 'bob', display_name: 'Bob' });
});

test('changedFields maps the NDK-shaped form to spec keys and skips unchanged', () => {
  const loaded = {
    name: 'alice',
    displayName: 'Alice',
    image: 'https://p/old.png',
    picture: 'https://p/old.png',
    profileEvent: '{}',
    created_at: 5,
  };
  const form = { ...loaded, displayName: 'Alice B', image: 'https://p/new.png' };
  assert.deepEqual(changedFields(loaded, form), {
    display_name: 'Alice B',
    picture: 'https://p/new.png',
  });
  assert.deepEqual(changedFields(loaded, { ...loaded }), {});
});

test('a changed picture updates a legacy image key too', () => {
  const out = JSON.parse(
    serializeProfile(JSON.stringify({ image: 'old', picture: 'old' }), { picture: 'new' })
  );
  assert.deepEqual(out, { image: 'new', picture: 'new' });
});

test('clearing a field writes an empty string rather than dropping it', () => {
  const out = JSON.parse(serializeProfile(raw, changedFields({ about: 'hi' }, { about: '' })));
  assert.equal(out.about, '');
});

test('no raw copy (a first profile) or a broken one starts from an empty object', () => {
  assert.deepEqual(JSON.parse(serializeProfile(undefined, { name: 'new' })), { name: 'new' });
  assert.deepEqual(JSON.parse(serializeProfile('not json', { name: 'new' })), { name: 'new' });
});
