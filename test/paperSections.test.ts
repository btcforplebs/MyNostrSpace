// Relays page: which section each event kind is printed in, and what a story is made of (lib/paper/sections.ts),
// plus the relay address rules (lib/paper/relayUrl.ts) and the masthead's NIP-11 read (lib/paper/nip11.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SECTIONS,
  PAPER_KINDS,
  imetaMedia,
  noteStory,
  parseCalendar,
  parseClassified,
  parseRecipe,
  sectionOf,
  storyImage,
  storyKey,
  storyVideo,
  type PaperEvent,
} from '../src/lib/paper/sections.ts';
import { paperRelayUrl, relayInfoUrl } from '../src/lib/paper/relayUrl.ts';
import { fetchRelayInfo, parseRelayInfo } from '../src/lib/paper/nip11.ts';

let n = 0;
const ev = (kind: number, tags: string[][] = [], content = 'Hello world'): PaperEvent => ({
  id: (++n).toString(16).padStart(64, '0'),
  pubkey: 'a'.repeat(64),
  kind,
  created_at: 1_700_000_000 + n,
  tags,
  content,
});

test('each kind lands in its section', () => {
  assert.equal(sectionOf(ev(1)), 'news');
  assert.equal(
    sectionOf(
      ev(30023, [
        ['d', 'x'],
        ['title', 'Long read'],
      ])
    ),
    'features'
  );
  assert.equal(
    sectionOf(
      ev(30023, [
        ['d', 'x'],
        ['t', 'zapcooking'],
      ])
    ),
    'recipes'
  );
  assert.equal(
    sectionOf(
      ev(30023, [
        ['d', 'x'],
        ['t', 'NostrCooking'],
      ])
    ),
    'recipes'
  );
  assert.equal(
    sectionOf(
      ev(30402, [
        ['d', 'x'],
        ['title', 'Bike'],
      ])
    ),
    'classifieds'
  );
  assert.equal(
    sectionOf(ev(20, [['imeta', 'url https://img.example/a.jpg', 'm image/jpeg']])),
    'photos'
  );
  assert.equal(
    sectionOf(ev(21, [['imeta', 'url https://v.example/a.mp4', 'm video/mp4']])),
    'video'
  );
  assert.equal(
    sectionOf(
      ev(34235, [
        ['d', 'v'],
        ['imeta', 'url', 'https://v.example/b.webm'],
      ])
    ),
    'video'
  );
  assert.equal(
    sectionOf(
      ev(31922, [
        ['d', 'e'],
        ['start', '2026-12-24'],
      ])
    ),
    'events'
  );
  assert.equal(
    sectionOf(
      ev(31923, [
        ['d', 'e'],
        ['start', '1796900000'],
      ])
    ),
    'events'
  );
});

test('a note with a picture is a photo, with a video is video', () => {
  assert.equal(sectionOf(ev(1, [], 'Sunset\nhttps://img.example/s.png')), 'photos');
  assert.equal(
    sectionOf(ev(1, [['imeta', 'url https://cdn.example/x', 'm image/webp']], 'Look')),
    'photos'
  );
  assert.equal(sectionOf(ev(1, [], 'Clip https://v.example/c.mp4')), 'video');
  // HLS isn't playable in a plain <video>: stays a note.
  assert.equal(
    sectionOf(ev(1, [['imeta', 'url https://v.example/live.m3u8', 'm video/mp4']], 'Stream')),
    'news'
  );
});

test('not printed: replies, empty notes, unknown kinds, media-less media kinds, blocked', () => {
  assert.equal(sectionOf(ev(1, [['e', 'b'.repeat(64), '', 'reply']])), null);
  assert.equal(sectionOf(ev(1, [['e', 'b'.repeat(64)]])), null);
  assert.equal(sectionOf(ev(1, [['e', 'b'.repeat(64), '', 'mention']])), 'news');
  assert.equal(sectionOf(ev(1, [], '   ')), null);
  assert.equal(sectionOf(ev(7, [], '+')), null);
  assert.equal(sectionOf(ev(20, [], 'no picture')), null);
  assert.equal(sectionOf(ev(21, [], 'no video')), null);
  assert.equal(sectionOf(ev(31923, [['d', 'e']])), null);
  assert.equal(sectionOf(ev(1, [['t', 'NSFW']])), null);
  assert.equal(sectionOf(ev(1, [['content-warning', '']])), null);
  assert.equal(sectionOf(ev(1, [], 'buy this memecoin now')), null);
});

test('a note that is mostly a blob (base64, keys) is not printed as news', () => {
  const blob =
    'ddIj35G9XNKY0ithu4i6mUVq2UF5jWGqOm2geQ+hlbL00/SzXL17qmx0HCIz9cDM4n3Ke0LqyXlWg7Zx/13Jd6oimQ4GX7Vv';
  assert.equal(sectionOf(ev(1, [], blob)), null);
  assert.equal(sectionOf(ev(1, [], `${blob}\n${blob}`)), null);
  assert.equal(sectionOf(ev(1, [], `Short words around a key ${blob}`)), null);
  assert.equal(sectionOf(ev(1, [], 'Read this https://example.com/' + 'x'.repeat(80))), 'news');
  assert.equal(
    sectionOf(
      ev(
        1,
        [],
        `Here is my new key, please follow it from now on, thank you all: ${blob.slice(0, 45)}`
      )
    ),
    'news'
  );
});

test('every section is asked for and printed in a fixed order', () => {
  assert.deepEqual(
    SECTIONS.map((s) => s.id),
    ['news', 'features', 'classifieds', 'recipes', 'photos', 'video', 'events']
  );
  for (const k of [1, 20, 21, 22, 30023, 30402, 31922, 31923, 34235, 34236])
    assert.ok(PAPER_KINDS.includes(k), `kind ${k}`);
});

test('imeta: both tag forms, https only', () => {
  assert.deepEqual(
    imetaMedia([
      ['imeta', 'url https://a.example/1.jpg', 'm image/jpeg', 'alt A cat'],
      [
        'imeta',
        'url',
        'https://a.example/2.mp4',
        'm',
        'video/mp4',
        'image',
        'https://a.example/2.jpg',
      ],
      ['imeta', 'url http://plain.example/3.jpg'],
      ['p', 'x'],
    ]),
    [
      { url: 'https://a.example/1.jpg', mime: 'image/jpeg', alt: 'A cat' },
      { url: 'https://a.example/2.mp4', mime: 'video/mp4', thumb: 'https://a.example/2.jpg' },
    ]
  );
});

test('picture and video: tag, then imeta, then a link in the text', () => {
  assert.equal(
    storyImage(ev(30023, [['image', 'https://i.example/cover.jpg']], 'x https://i.example/b.png'))
      ?.url,
    'https://i.example/cover.jpg'
  );
  assert.equal(
    storyImage(ev(1, [], 'x https://i.example/b.png?w=2'))?.url,
    'https://i.example/b.png?w=2'
  );
  assert.equal(storyImage(ev(1, [['image', 'javascript:alert(1)']], 'x')), undefined);
  assert.equal(
    storyVideo(ev(1, [], 'see https://v.example/a.webm'))?.url,
    'https://v.example/a.webm'
  );
});

test('a note story: first line of words is the headline, links left out', () => {
  assert.deepEqual(
    noteStory('https://img.example/a.jpg\n\n# Big news today\nMore here.\nnostr:note1abc'),
    {
      headline: 'Big news today',
      body: 'More here.',
    }
  );
  const long = 'word '.repeat(40).trim();
  const s = noteStory(long);
  assert.ok(s.headline.length <= 110 && s.headline.endsWith('…'));
  assert.ok(s.body.length > 0, 'the rest of a long first line goes to the body');
  assert.deepEqual(noteStory('https://only.example/a.png'), { headline: '', body: '' });
});

test('classified, recipe and calendar fields', () => {
  assert.deepEqual(
    parseClassified(
      ev(30402, [
        ['title', 'Road bike'],
        ['price', '50000', 'sats'],
        ['location', 'Austin'],
        ['summary', 'Fast'],
      ])
    ),
    {
      title: 'Road bike',
      summary: 'Fast',
      price: '50000',
      currency: 'SATS',
      location: 'Austin',
      image: undefined,
    }
  );
  assert.equal(parseClassified(ev(30402, [['title', 'Free couch']])).price, undefined);
  const r = parseRecipe(
    ev(30023, [
      ['d', 'r'],
      ['title', 'Chili'],
      ['preptime', '10 min'],
      ['servings', '4'],
    ])
  );
  assert.equal(r.title, 'Chili');
  assert.equal(r.prepTime, '10 min');
  assert.equal(r.servings, '4');
  assert.equal(
    parseCalendar(
      ev(31922, [
        ['start', '2026-12-24'],
        ['title', 'Eve'],
      ])
    ).start,
    Date.UTC(2026, 11, 24)
  );
  assert.equal(parseCalendar(ev(31923, [['start', '1796900000']])).start, 1796900000 * 1000);
  assert.equal(parseCalendar(ev(31923, [['start', 'tomorrow']])).start, null);
});

test('story key: one per addressable event, one per id otherwise', () => {
  const a = ev(30023, [['d', 'post']]);
  const b = { ...ev(30023, [['d', 'post']]), pubkey: a.pubkey };
  assert.equal(storyKey(a), storyKey(b));
  const note = ev(1);
  assert.equal(storyKey(note), note.id);
});

test('relay address: wss only, bare host gets the scheme', () => {
  assert.equal(paperRelayUrl('relay.example.com'), 'wss://relay.example.com');
  assert.equal(paperRelayUrl(' WSS://Relay.Example.com/ '), 'wss://relay.example.com');
  assert.equal(
    paperRelayUrl('wss://relay.example.com/sub/path/'),
    'wss://relay.example.com/sub/path'
  );
  assert.equal(paperRelayUrl('ws://relay.example.com'), null);
  assert.equal(paperRelayUrl('https://relay.example.com'), null);
  assert.equal(paperRelayUrl('wss://user:pw@relay.example.com'), null);
  assert.equal(paperRelayUrl('not a url'), null);
  assert.equal(paperRelayUrl('nohost'), null);
  assert.equal(paperRelayUrl(''), null);
  assert.equal(relayInfoUrl('wss://relay.example.com/x'), 'https://relay.example.com/x');
});

test('NIP-11: name/description/icon, https icon only, failure is no info', async () => {
  assert.deepEqual(
    parseRelayInfo({ name: ' Pleb ', description: 'News', icon: 'https://r.example/i.png' }),
    {
      name: 'Pleb',
      description: 'News',
      icon: 'https://r.example/i.png',
    }
  );
  assert.equal(parseRelayInfo({ icon: 'data:image/png;base64,AA' }).icon, undefined);
  assert.deepEqual(parseRelayInfo('nope'), {});

  let asked = '';
  const ok = (async (url: string, init: RequestInit) => {
    asked = `${url} ${(init.headers as Record<string, string>).Accept}`;
    return new Response(JSON.stringify({ name: 'R' }));
  }) as unknown as typeof fetch;
  assert.deepEqual(await fetchRelayInfo('wss://r.example', { fetchImpl: ok }), { name: 'R' });
  assert.equal(asked, 'https://r.example application/nostr+json');

  const big = (async () => new Response('x'.repeat(70 * 1024))) as unknown as typeof fetch;
  assert.deepEqual(await fetchRelayInfo('wss://r.example', { fetchImpl: big }), {});
  const down = (async () => {
    throw new Error('offline');
  }) as unknown as typeof fetch;
  assert.deepEqual(await fetchRelayInfo('wss://r.example', { fetchImpl: down }), {});
});
