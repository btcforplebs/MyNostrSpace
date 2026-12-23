// A Wavlake artist's page fills in as albums arrive (src/lib/music/artistTracks.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { artistTracks } from '../src/lib/music/artistTracks.ts';

const artist = { name: 'Ann', artistArtUrl: 'https://x.example/ann.png' };
const album = (...ids: string[]) => ({
  albumArtUrl: 'https://x.example/album.png',
  tracks: ids.map((id) => ({ id, title: `song ${id}` })),
});
const ids = (albums: unknown[]) => artistTracks(artist, albums).map((t) => t.id);

test('the albums that arrived are listed in the artist’s order, a track once', () => {
  assert.deepEqual(ids([null, null]), []);
  assert.deepEqual(ids([null, album('c', 'd')]), ['c', 'd']);
  assert.deepEqual(ids([album('a', 'c'), album('c', 'd')]), ['a', 'c', 'd']);
  assert.deepEqual(ids([{ error: 'gone' }, album('c')]), ['c']);
});

test('without albums the artist’s own tracks are used; pictures fall back to the album, then the artist', () => {
  const [own] = artistTracks({ ...artist, tracks: [{ id: 'a', title: 'A' }] });
  assert.equal(own.albumArtUrl, 'https://x.example/ann.png');
  assert.equal(own.artist, 'Ann');
  assert.equal(artistTracks(artist, [album('b')])[0].albumArtUrl, 'https://x.example/album.png');
});
