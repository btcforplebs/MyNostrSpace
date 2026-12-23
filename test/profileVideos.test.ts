// A profile's Videos tab and its list use one rule (src/lib/content/profileVideos.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { profileVideos, videoEmbed } from '../src/lib/content/profileVideos.ts';

const note = (content: string) => ({ kind: 1, content, tags: [] });
const urls = (content: string) => profileVideos(note(content)).map((v) => v.url);

test('Vimeo, Streamable and YouTube links are videos, and open the right player', () => {
  for (const [link, player] of [
    ['https://vimeo.com/1250274654', 'https://player.vimeo.com/video/1250274654'],
    ['https://player.vimeo.com/video/12', 'https://player.vimeo.com/video/12'],
    ['https://streamable.com/p9cln4', 'https://streamable.com/e/p9cln4'],
    ['https://streamable.com/e/p9cln4', 'https://streamable.com/e/p9cln4'],
    ['https://www.youtube.com/watch?v=a_B-1', 'https://www.youtube.com/embed/a_B-1'],
    ['https://m.youtube.com/watch?app=x&v=a_B-1&t=3', 'https://www.youtube.com/embed/a_B-1'],
    ['https://youtu.be/a_B-1?si=x', 'https://www.youtube.com/embed/a_B-1'],
    ['https://youtube.com/shorts/a_B-1', 'https://www.youtube.com/embed/a_B-1'],
    ['https://www.youtube.com/live/a_B-1?feature=share', 'https://www.youtube.com/embed/a_B-1'],
    ['https://vimeo.com/12/ab34ef', 'https://player.vimeo.com/video/12?h=ab34ef'],
  ]) {
    assert.equal(videoEmbed(link), player);
    assert.deepEqual(urls(`look ${link}\nnice`), [link]);
  }
});

test('a video link in a note is a player on a thread too, by the same rule', () => {
  const renderer = readFileSync(
    join(import.meta.dirname, '../src/components/Shared/RichTextRenderer.tsx'),
    'utf8'
  );
  assert.match(renderer, /videoEmbed\(url\)/);
});

test('video files still count, with or without a query', () => {
  assert.deepEqual(urls('https://a.b/c.mp4 https://a.b/d.MOV?x=1 https://a.b/e.webm#t=2'), [
    'https://a.b/c.mp4',
    'https://a.b/d.MOV?x=1',
    'https://a.b/e.webm#t=2',
  ]);
});

test('what no player can open keeps the tab hidden', () => {
  assert.deepEqual(
    urls(
      'https://youtube.com/@someone https://vimeo.com/about https://a.b/c.jpg vimeo.com/12 ' +
        'https://streamable.com/login https://a.b/?u=https://vimeo.com/12 https://notvimeo.com/12'
    ),
    []
  );
});

test('hidden words and sensitive posts give no video, as in the note cards', () => {
  const link = 'https://vimeo.com/12';
  const post = (tags: string[][], text = link) => profileVideos({ kind: 1, content: text, tags });
  assert.equal(post([]).length, 1);
  assert.equal(post([['content-warning', 'nsfw']], `nsfw ${link}`).length, 0);
  assert.equal(post([], `nsfw ${link}`).length, 0);
  assert.equal(post([], `My OnlyFans ${link}`).length, 0);
  assert.equal(post([], `a class in glass ${link}`).length, 1);
  assert.equal(post([['t', 'NSFW']]).length, 0);
  assert.equal(post([], `Porn ${link}`).length, 0);
  const file = (...more: string[][]) =>
    profileVideos({
      kind: 1063,
      content: '',
      tags: [['url', 'https://a.b/1.mp4'], ['m', 'video/mp4'], ...more],
    });
  assert.equal(file().length, 1);
  assert.equal(file(['content-warning']).length, 0);
  assert.equal(file(['alt', 'xxx']).length, 0);
});

test('a kind 1063 file counts only when it is a video', () => {
  const file = (m: string) =>
    profileVideos({
      kind: 1063,
      content: '',
      tags: [
        ['url', 'https://a.b/1'],
        ['m', m],
      ],
    });
  assert.equal(file('video/mp4').length, 1);
  assert.equal(file('image/png').length, 0);
});

test('the tab check keeps listening while relays connect, instead of one early answer', () => {
  const page = readFileSync(
    join(import.meta.dirname, '../src/components/Profile/ProfilePage.tsx'),
    'utf8'
  );
  assert.match(page, /ndk\.subscribe\(filters, \{ closeOnEose: false/);
  assert.doesNotMatch(page, /fetchEventsSettled/);
});

test('the tab and the list both ask this rule', () => {
  for (const f of ['ProfilePage.tsx', 'ProfileVideos.tsx'])
    assert.match(
      readFileSync(join(import.meta.dirname, '../src/components/Profile', f), 'utf8'),
      /profileVideos\(e/
    );
});
