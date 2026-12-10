// Nostr songs on /music (src/lib/music/): parsing kinds 36787/31337, newest-per-address, which relays are asked,
// paging, zap splits, song links, and publishing (Blossom upload + mirrors, then the kind 36787). Throwaway keys; the
// network is a fake fetch / fake relay query; nothing is posted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import {
  authorsSongs,
  clock,
  latestSongs,
  musicRelayPlan,
  pagedSongs,
  parseSong,
  position,
  seconds,
  visibleSongs,
  withoutWavlake,
  SONG_PAGE,
  type SongEventLike,
} from '../src/lib/music/songs.ts';
import {
  parseZapSplits,
  percentLabel,
  splitShares,
  splitsFromDraft,
  zapSplitTags,
} from '../src/lib/music/zapSplits.ts';
import {
  songAddress,
  songFromNaddr,
  songNaddr,
  songNoteText,
  songPath,
} from '../src/lib/music/songShare.ts';
import {
  EMPTY_SONG,
  addSplit,
  audioMime,
  clampWeight,
  isPublicHost,
  publicServers,
  publishAudio,
  sha256Hex,
  songProblem,
  songTemplate,
  splitPercent,
  titleFromFile,
  trackNumber,
} from '../src/lib/music/songPublish.ts';
import { routeFor } from '../seo.js';

const A = 'a'.repeat(64),
  B = 'b'.repeat(64),
  C = 'c'.repeat(64);
const R1 = 'wss://r1.example.com',
  R2 = 'wss://r2.example.com',
  OWN = 'wss://own.example.com';

let n = 0;
const song = (over: Partial<SongEventLike> & { tags?: string[][] } = {}): SongEventLike => ({
  id: (over.id ?? String(++n)).padStart(64, '0'),
  kind: 36787,
  pubkey: A,
  created_at: 1000,
  content: '',
  ...over,
  tags: over.tags ?? [
    ['d', 'track-1'],
    ['title', 'Song One'],
    ['url', 'https://blossom.example.com/' + 'f'.repeat(64) + '.mp3'],
  ],
});

test('parseSong reads a Blossom song with mirrors, art, splits', () => {
  const s = parseSong(
    song({
      tags: [
        ['d', 'x'],
        ['title', 'Hello'],
        ['artist', 'Band'],
        ['album', 'LP'],
        ['image', 'https://img.example.com/a.jpg'],
        ['url', 'https://one.example.com/h.mp3'],
        [
          'imeta',
          'url https://one.example.com/h.mp3',
          'm audio/mpeg',
          'fallback https://two.example.com/h.mp3',
        ],
        ['fallback', 'https://three.example.com/h.mp3'],
        ['duration', '179775'],
        ['track_number', '3/12'],
        ['t', '#Rock'],
        ['zap', B, R1, '2'],
        ['zap', C, '', '1'],
      ],
      content: 'lyrics',
    })
  );
  assert.ok(s);
  assert.equal(s.address, `36787:${A}:x`);
  assert.equal(s.audioUrl, 'https://one.example.com/h.mp3');
  assert.deepEqual(s.fallbacks, [
    'https://two.example.com/h.mp3',
    'https://three.example.com/h.mp3',
  ]);
  assert.equal(s.duration, 180);
  assert.equal(s.trackNumber, 3);
  assert.deepEqual(s.hashtags, ['rock']);
  assert.equal(s.splits.length, 2);
  assert.equal(s.notes, 'lyrics');
});

test('parseSong refuses what is not a playable song', () => {
  assert.equal(parseSong(song({ kind: 1 })), null);
  assert.equal(
    parseSong(
      song({
        tags: [
          ['title', 'x'],
          ['url', 'https://a.example.com/a.mp3'],
        ],
      })
    ),
    null
  ); // no d
  assert.equal(
    parseSong(
      song({
        tags: [
          ['d', 'x'],
          ['url', 'https://a.example.com/a.mp3'],
        ],
      })
    ),
    null
  ); // no title
  assert.equal(
    parseSong(
      song({
        tags: [
          ['d', 'x'],
          ['title', 't'],
          ['url', 'javascript:alert(1)'],
        ],
      })
    ),
    null
  );
  // 31337 needs an audio link, not just any link
  assert.equal(
    parseSong(
      song({
        kind: 31337,
        tags: [
          ['d', 'x'],
          ['title', 't'],
          ['url', 'https://a.example.com/page'],
        ],
      })
    ),
    null
  );
  assert.ok(
    parseSong(
      song({
        kind: 31337,
        tags: [
          ['d', 'x'],
          ['title', 't'],
          ['media', 'https://a.example.com/a.ogg'],
        ],
      })
    )
  );
});

test('helpers: seconds, position, clock', () => {
  assert.equal(seconds('84.5'), 85);
  assert.equal(seconds('0'), null);
  assert.equal(position('2/9'), 2);
  assert.equal(position('x'), null);
  assert.equal(clock(187), '3:07');
  assert.equal(clock(3723), '1:02:03');
});

test('latestSongs: newest per address, deleted dropped, album kept in track order', () => {
  const v1 = parseSong(song({ created_at: 10 }))!;
  const v2 = parseSong(
    song({
      created_at: 20,
      tags: [
        ['d', 'track-1'],
        ['title', 'New'],
        ['url', 'https://a.example.com/a.mp3'],
      ],
    })
  )!;
  const del = parseSong(
    song({
      created_at: 30,
      tags: [['d', 'gone'], ['title', 'G'], ['url', 'https://a.example.com/g.mp3'], ['deleted']],
    })
  )!;
  const old = parseSong(
    song({
      created_at: 5,
      tags: [
        ['d', 'gone'],
        ['title', 'G'],
        ['url', 'https://a.example.com/g.mp3'],
      ],
    })
  )!;
  const t = (d: string, no: string, at: number) =>
    parseSong(
      song({
        created_at: at,
        tags: [
          ['d', d],
          ['title', d],
          ['album', 'LP'],
          ['track_number', no],
          ['url', 'https://a.example.com/x.mp3'],
        ],
      })
    )!;
  const out = latestSongs([v1, v2, del, old, t('t2', '2', 50), t('t1', '1', 40)]);
  assert.deepEqual(
    out.map((s) => s.title),
    ['t1', 't2', 'New']
  );
});

test('withoutWavlake and visibleSongs', () => {
  const w = parseSong(
    song({
      tags: [
        ['d', 'wl-1'],
        ['title', 'W'],
        ['url', 'https://www.wavlake.com/x.mp3'],
      ],
    })
  )!;
  const b = parseSong(song({ pubkey: B }))!;
  assert.equal(withoutWavlake([w, b], new Set(['wl-1'])).length, 1);
  assert.deepEqual(visibleSongs([w, b], new Set([B])), [w]);
});

test('musicRelayPlan: own write relays (max 3), read relays without a list, everyone on our relays', () => {
  const lists = new Map([[A, [R1, R2 + '/', 'wss://r3.example.com', 'wss://r4.example.com']]]);
  const plan = musicRelayPlan([A, B], lists, ['wss://read.example.com'], [OWN, R1 + '/']);
  assert.deepEqual(plan.get(R1), [A, B]); // own relay spelled with a slash folds into R1
  assert.deepEqual(plan.get(R2), [A]);
  assert.equal(plan.has('wss://r4.example.com'), false);
  assert.deepEqual(plan.get('wss://read.example.com'), [B]);
  assert.deepEqual(plan.get(OWN), [A, B]);
});

test('pagedSongs pages back with until while pages come back full', async () => {
  const asked: Record<string, unknown>[] = [];
  const all = Array.from({ length: SONG_PAGE + 3 }, (_, i) =>
    song({ id: `p${i}`, created_at: 10_000 - i })
  );
  const evs = await pagedSongs(R1, { kinds: [36787] }, async (_url, f) => {
    asked.push(f);
    const until = f.until as number | undefined;
    return all.filter((e) => !until || e.created_at! <= until).slice(0, SONG_PAGE);
  });
  assert.equal(evs.length, SONG_PAGE + 3);
  assert.equal(asked.length, 2);
  assert.equal(asked[1].until, 10_000 - (SONG_PAGE - 1));
});

test('authorsSongs: plan + fallback relay only for authors with nothing, other authors filtered out', async () => {
  const seen: string[] = [];
  const songs = await authorsSongs({
    authors: [A, B],
    lists: new Map(),
    readRelays: [R1],
    ownRelays: [OWN],
    fallbackRelay: 'wss://fallback.example.com',
    query: async (url, f) => {
      seen.push(`${url}|${(f.authors as string[]).join(',')}`);
      if (url === R1)
        return [
          song({ pubkey: A }),
          song({
            pubkey: C,
            tags: [
              ['d', 'z'],
              ['title', 'z'],
              ['url', 'https://a.example.com/z.mp3'],
            ],
          }),
        ];
      if (url === 'wss://fallback.example.com')
        return [
          song({
            pubkey: B,
            tags: [
              ['d', 'b'],
              ['title', 'B song'],
              ['url', 'https://a.example.com/b.mp3'],
            ],
          }),
        ];
      return [];
    },
  });
  assert.deepEqual(songs.map((s) => s.pubkey).sort(), [A, B]);
  assert.ok(seen.includes(`wss://fallback.example.com|${B}`));
});

test('zap splits: weights, equal shares, largest remainder, tags, draft rows', () => {
  assert.deepEqual(
    parseZapSplits([
      ['zap', B, R1],
      ['zap', C, 'nope'],
    ]),
    [
      { pubkey: B, relay: R1, weight: 1 },
      { pubkey: C, relay: null, weight: 1 },
    ]
  );
  // only some weighted: the others get nothing
  assert.deepEqual(
    parseZapSplits([
      ['zap', B, R1, '3'],
      ['zap', C, R1],
    ]).map((s) => s.pubkey),
    [B]
  );
  const shares = splitShares(
    [
      { pubkey: A, relay: null, weight: 1 },
      { pubkey: B, relay: null, weight: 1 },
      { pubkey: C, relay: null, weight: 1 },
    ],
    10
  );
  assert.deepEqual(
    shares.map((s) => s.sats),
    [4, 3, 3]
  );
  assert.equal(percentLabel(shares[0].percent), '33.3%');
  assert.deepEqual(zapSplitTags([{ pubkey: B, relay: null, weight: 2 }], R1), [
    ['zap', B, R1, '2'],
  ]);
  assert.deepEqual(
    splitsFromDraft([
      { who: npubEncode(B), weight: '2' },
      { who: B, weight: 1 },
    ]).splits,
    [{ pubkey: B, relay: null, weight: 3 }]
  );
  assert.match(splitsFromDraft([{ who: 'bob', weight: '1' }]).error!, /isn't an npub/);
});

test('song links: naddr round trip with public hints only, page path, note text', () => {
  const addr = `36787:${A}:my song`;
  assert.deepEqual(songAddress(addr), { kind: 36787, pubkey: A, d: 'my song' });
  assert.equal(songAddress(`1:${A}:x`), null);
  const naddr = songNaddr(addr, [
    R1,
    R1 + '/',
    'wss://127.0.0.1:7777',
    'wss://box.local',
    R2,
    OWN,
    'wss://x.example.com',
  ])!;
  const back = songFromNaddr(`nostr:${naddr}`)!;
  assert.deepEqual(back, { kind: 36787, pubkey: A, d: 'my song', relays: [R1, R2, OWN] });
  assert.equal(songPath(naddr), `/music/song/${naddr}`);
  assert.equal(songNoteText({ title: 'T', artist: 'Me', naddr }), `T by Me\n\nnostr:${naddr}`);
  assert.equal(songFromNaddr('garbage'), null);
});

test('publish form rules', () => {
  assert.equal(titleFromFile('my_great-song.mp3'), 'my great song');
  assert.equal(trackNumber(''), null);
  assert.ok(Number.isNaN(trackNumber('1.5')));
  assert.equal(songProblem(EMPTY_SONG, { state: 'none' }), 'Choose an audio file.');
  assert.equal(songProblem(EMPTY_SONG, { state: 'sending' }), 'Wait for the upload to finish.');
  assert.equal(songProblem(EMPTY_SONG, { state: 'done' }), 'Give the song a title.');
  assert.equal(songProblem({ ...EMPTY_SONG, title: 'x' }, { state: 'done' }), null);
  const first = addSplit([], npubEncode(B), A);
  assert.deepEqual(
    first.splits.map((s) => s.pubkey),
    [A, B]
  ); // adding the first payee keeps you in
  assert.equal(addSplit(first.splits, B, A).error, 'Already in the split.');
  assert.equal(clampWeight('500'), 100);
  assert.equal(splitPercent(first.splits[0], first.splits), 50);
  assert.equal(audioMime('a.M4A'), 'audio/mp4');
  assert.equal(audioMime('a.txt'), null);
  assert.equal(isPublicHost('192.168.1.2'), false);
  assert.equal(isPublicHost('100.70.1.1'), false);
  assert.equal(isPublicHost('blossom.primal.net'), true);
  assert.deepEqual(
    publicServers([
      'https://a.example.com/',
      'http://b.example.com',
      'https://box.local',
      'https://a.example.com',
    ]),
    ['https://a.example.com']
  );
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('publishAudio: one upload, mirrors elsewhere, upload where mirror is not offered, then a song that parses', async () => {
  const sk = generateSecretKey();
  const me = getPublicKey(sk);
  const bytes = new TextEncoder().encode('ID3 fake mp3 bytes');
  const hash = await sha256Hex(new Uint8Array(bytes) as Uint8Array<ArrayBuffer>);
  const file = {
    name: 'Night Drive.mp3',
    type: 'audio/mpeg',
    arrayBuffer: async () => bytes.buffer as ArrayBuffer,
  };
  const calls: string[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method} ${url}`);
    const host = new URL(url).host;
    if (init?.method === 'HEAD') return new Response(null, { status: 200 });
    if (host === 'refuses.example.com') return new Response(null, { status: 413 });
    if (url.endsWith('/mirror') && host === 'nomirror.example.com')
      return new Response(null, { status: 404 });
    return json(200, { sha256: hash, url: `https://${host}/${hash}.mp3` });
  };
  const servers = [
    'https://refuses.example.com',
    'https://first.example.com',
    'https://mirror.example.com',
    'https://nomirror.example.com',
    'https://box.local',
  ];
  const audio = await publishAudio(file, {
    servers,
    owner: me,
    duration: 201,
    fetch,
    sign: async (t) => finalizeEvent(t, sk),
  });
  assert.equal(audio.sha256, hash);
  assert.deepEqual(audio.urls, [
    `https://first.example.com/${hash}.mp3`,
    `https://mirror.example.com/${hash}.mp3`,
    `https://nomirror.example.com/${hash}.mp3`,
  ]);
  assert.equal(audio.rows['https://refuses.example.com'].state, 'failed');
  assert.ok(calls.includes('PUT https://mirror.example.com/mirror'));
  assert.ok(calls.includes('PUT https://nomirror.example.com/upload'));
  assert.ok(!calls.some((c) => c.includes('box.local')));

  const form = {
    ...EMPTY_SONG,
    title: ' Night Drive ',
    artist: 'Me',
    track: '2',
    genre: 'Synth',
    splits: addSplit([], npubEncode(B), me).splits,
  };
  const t = songTemplate(form, audio, me, { d: 'nd', splitRelay: R1, at: 1234 });
  const ev = finalizeEvent(t, sk);
  const s = parseSong(ev)!;
  assert.equal(s.title, 'Night Drive');
  assert.equal(s.audioUrl, audio.urls[0]);
  assert.deepEqual(s.fallbacks, audio.urls.slice(1));
  assert.equal(s.duration, 201);
  assert.equal(s.trackNumber, 2);
  assert.deepEqual(s.hashtags, ['synth']);
  assert.deepEqual(
    s.splits.map((x) => x.pubkey),
    [me, B]
  );
  // A split that is only you is no split.
  const solo = songTemplate(
    { ...form, splits: [{ pubkey: me, relay: null, weight: 1 }] },
    audio,
    me,
    { d: 'nd', splitRelay: R1 }
  );
  assert.equal(
    solo.tags.some((x) => x[0] === 'zap'),
    false
  );
});

test('publishAudio refuses: not audio, no public server, a signer that signs something else, nobody takes it', async () => {
  const sk = generateSecretKey();
  const me = getPublicKey(sk);
  const file = {
    name: 'a.mp3',
    type: 'audio/mpeg',
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  };
  const sign = async (t: Parameters<typeof finalizeEvent>[0]) => finalizeEvent(t, sk);
  await assert.rejects(
    publishAudio(
      { ...file, name: 'a.txt', type: 'text/plain' },
      { servers: ['https://a.example.com'], owner: me, sign }
    ),
    /isn't an audio file/
  );
  await assert.rejects(
    publishAudio(file, { servers: ['https://box.local'], owner: me, sign }),
    /public https/
  );
  await assert.rejects(
    publishAudio(file, {
      servers: ['https://a.example.com'],
      owner: me,
      sign: async (t) => finalizeEvent(t, generateSecretKey()),
      fetch: async () => json(200, {}),
    }),
    /signed something else/
  );
  await assert.rejects(
    publishAudio(file, {
      servers: ['https://a.example.com'],
      owner: me,
      sign,
      fetch: async (u, i) =>
        i?.method === 'HEAD'
          ? new Response(null, { status: 200 })
          : json(200, { sha256: 'wrong', url: 'https://a.example.com/x' }),
    }),
    /No media server took it/
  );
});

test('SEO knows the new music pages: song pages are public, publish is private', () => {
  assert.equal(routeFor('/music/publish').type, 'private');
  assert.notEqual(routeFor(`/music/song/${songNaddr(`36787:${A}:x`)}`).type, 'notfound');
});
