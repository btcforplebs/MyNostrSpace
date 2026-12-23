// Badge ids and recipients (src/lib/badges/badgeRules.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nip19 } from 'nostr-tools';
import { badgeId, recipientKey } from '../src/lib/badges/badgeRules.ts';

test('names in any script get their own id; Latin ones keep the id they had', () => {
  assert.equal(badgeId('Early Adopter!'), 'early-adopter');
  assert.equal(badgeId('  2026 -- Winner '), '2026-winner');
  assert.equal(badgeId('日本'), '日本');
  assert.notEqual(badgeId('日本'), badgeId('東京'));
  assert.equal(badgeId('हिन्दी'), 'हिन्दी');
  assert.equal(badgeId('Cafe\u0301'), badgeId('Café'));
  assert.equal(badgeId('🏆', 'x1'), 'x1');
  assert.match(badgeId('🏆'), /^badge-\d+$/);
});

test('a badge can go to an npub, an nprofile or a hex key, and to nothing else', () => {
  const hex = 'ab'.repeat(32);
  assert.equal(recipientKey(nip19.npubEncode(hex)), hex);
  assert.equal(recipientKey(` nostr:${nip19.nprofileEncode({ pubkey: hex })}`), hex);
  assert.equal(recipientKey(hex.toUpperCase()), hex);
  for (const bad of ['', 'npub1xyz', 'z'.repeat(64), hex + 'ab', 'tom', 'tom@example.com'])
    assert.equal(recipientKey(bad), null, bad);
});
