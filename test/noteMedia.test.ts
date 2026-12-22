// What a note's links and imeta attachments are drawn as (src/lib/content/noteMedia.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachedMedia, linkKind } from '../src/lib/content/noteMedia.ts';

const PIC = 'https://blossom.example/abc.jpg';
const urls = (ev: { content: string; tags: string[][] }) => {
  const m = attachedMedia(ev);
  return { images: m.images.map((i) => i.url), videos: m.videos.map((v) => v.url) };
};

test('links: pictures, videos and .mp3 are media, the rest stay links', () => {
  assert.equal(linkKind(PIC), 'image');
  assert.equal(linkKind('https://x.example/A.PNG?w=1'), 'image');
  assert.equal(linkKind('https://x.example/a.mp4'), 'video');
  assert.equal(linkKind('https://x.example/song.mp3'), 'audio');
  assert.equal(linkKind('https://x.example/song.MP3?dl=1'), 'audio');
  assert.equal(linkKind('https://x.example/song.mp3#t=10'), 'audio');
  for (const u of [
    'https://x.example/',
    'https://x.example/song.mp3.html',
    'https://x.example/mp3',
    'javascript:alert(1)//a.mp3',
    'data:audio/mpeg;base64,AA.mp3',
    'song.mp3',
  ])
    assert.equal(linkKind(u), null, u);
});

test('a kind 20 picture whose text is only a caption shows its imeta pictures, in order, once each', () => {
  const second = 'https://blossom.example/def';
  const ev = {
    content: 'Story',
    tags: [
      ['imeta', `url ${PIC}`, 'm image/jpeg', 'alt a bee'],
      ['imeta', 'url', second, 'm', 'image/webp'],
      ['imeta', `url ${PIC}`, 'm image/jpeg'],
    ],
  };
  assert.deepEqual(urls(ev), { images: [PIC, second], videos: [] });
  assert.equal(attachedMedia(ev).images[0].alt, 'a bee');
});

test('a picture the text already shows is not drawn twice; one it only links to is drawn', () => {
  const tags = [['imeta', `url ${PIC}`, 'm image/jpeg']];
  assert.deepEqual(urls({ content: `look\n${PIC} wow`, tags }).images, []);
  assert.deepEqual(urls({ content: `look:${PIC}`, tags }).images, [PIC]); // not a link of its own: not drawn
  const bare = 'https://blossom.example/abc';
  assert.deepEqual(
    urls({ content: bare, tags: [['imeta', `url ${bare}`, 'm image/png']] }).images,
    [bare]
  );
});

test('imeta videos are videos; audio and unknown types are not drawn as pictures', () => {
  const v = 'https://x.example/v';
  assert.deepEqual(
    urls({
      content: '',
      tags: [
        ['imeta', `url ${v}`, 'm video/mp4'],
        ['imeta', 'url https://x.example/a', 'm audio/mpeg'],
        ['imeta', 'url https://x.example/file'],
      ],
    }),
    { images: [], videos: [v] }
  );
});

test('only https attachments, and none from a post marked sensitive', () => {
  for (const u of ['http://x.example/a.jpg', 'javascript:alert(1)', 'data:image/png;base64,AA'])
    assert.deepEqual(
      urls({ content: '', tags: [['imeta', `url ${u}`, 'm image/jpeg']] }).images,
      []
    );
  const pic = ['imeta', `url ${PIC}`, 'm image/jpeg'];
  assert.deepEqual(urls({ content: '', tags: [pic, ['content-warning', '']] }).images, []);
  assert.deepEqual(urls({ content: '', tags: [pic, ['t', 'NSFW']] }).images, []);
  assert.deepEqual(urls({ content: '', tags: [['imeta'], ['t']] }).images, []);
});

test('the hidden words apply to an attachment, in its address and its description', () => {
  const hidden = 'https://cdn.pornhub.test/abc';
  for (const content of ['', hidden])
    assert.deepEqual(
      urls({
        content,
        tags: [
          ['imeta', `url ${hidden}`, 'm image/jpeg'],
          ['imeta', `url ${PIC}`, 'm image/jpeg', 'alt XXX pics'],
          ['imeta', 'url https://x.example/porn.mp4', 'm video/mp4'],
        ],
      }),
      { images: [], videos: [] }
    );
});

test("a repost's malformed tags never throw, and don't hide the good ones", () => {
  const tags = [
    ['imeta', 7, { toString: 1 }],
    ['imeta', null, 'm image/png'],
    ['t', { toString: 1 }],
    ['t', 5],
    ['imeta', `url ${PIC}`, 'm image/jpeg'],
  ] as unknown as string[][];
  assert.deepEqual(urls({ content: '', tags }).images, [PIC]);
  const warned = [...tags, ['content-warning', 1]] as unknown as string[][];
  assert.deepEqual(urls({ content: '', tags: warned }).images, []);
});
