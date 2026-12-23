// Nostr Nests can't be shown in a frame: its rooms get an "Open in Nests" link that really opens the room.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nip19 } from 'nostr-tools';
import { nestsRoomUrl } from '../src/lib/content/nests.ts';

const page = (p: string) =>
  readFileSync(join(import.meta.dirname, '../src/components/Rooms', p), 'utf8');

test('the link names the room by naddr, on nostrnests.com whatever the id says', () => {
  const room = (d: string) => ({
    id: '1',
    kind: 30312,
    pubkey: 'a'.repeat(64),
    tags: [['d', d]],
  });
  for (const d of ['Room-1', '../../evil?x=#y', '']) {
    const url = new URL(nestsRoomUrl(room(d)));
    assert.equal(url.origin, 'https://nostrnests.com');
    assert.equal(url.search + url.hash, '');
    const decoded = nip19.decode(url.pathname.replace('/room/', ''));
    assert.equal(decoded.type, 'naddr');
    assert.deepEqual(decoded.data, {
      kind: 30312,
      pubkey: 'a'.repeat(64),
      identifier: d,
      relays: [],
    });
  }
});

test('no Nests frame is left', () => {
  assert.doesNotMatch(page('RoomPage.tsx'), /<iframe|useNip07Proxy/);
  assert.match(page('RoomAppPlayer.tsx'), /app\.id === NESTS_ID \? \(\s*<NestsButton/);
  assert.match(page('NestsButton.tsx'), /Open in Nests/);
});
