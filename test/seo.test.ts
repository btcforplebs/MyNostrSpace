// Search and link-preview metadata (seo.js, server.js): who may crawl, what each URL is, the head it gets, the
// relay lookup behind it and the sitemap.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import { nip19 } from 'nostr-tools';
import {
  ALLOWED_CRAWLERS,
  TRAINING_CRAWLERS,
  allowedCrawler,
  createBotLimiter,
  baseMeta,
  DEFAULT_IMAGE,
  classifyUserAgent,
  clip,
  createLookup,
  createVisitLog,
  metaFor,
  noteMeta,
  profileMeta,
  renderHead,
  robotsTxt,
  routeFor,
  safeImage,
  sitemapXml,
} from '../seo.js';
import { fakeRelay } from './support/fakeRelay.ts';

const ROOT = join(import.meta.dirname, '..');
const INDEX = readFileSync(join(ROOT, 'index.html'), 'utf8');
const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const GOOGLEBOT_MOBILE =
  'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const sk = generateSecretKey();
const PK = getPublicKey(sk);
const NPUB = nip19.npubEncode(PK);
const sign = (t: Partial<Event>) =>
  finalizeEvent({ kind: 1, created_at: 1765000000, tags: [], content: '', ...t }, sk);
const EVIL = `"><script>alert(1)</script></title>`;

test('crawlers: search engines and link previews allowed, every other crawler blocked, people untouched', () => {
  for (const ua of [
    GOOGLEBOT,
    GOOGLEBOT_MOBILE,
    'Mozilla/5.0 (compatible; bingbot/2.0)',
    'DuckDuckBot/1.1',
    'Applebot/0.1',
    'Mozilla/5.0 (compatible; Google-InspectionTool/1.0)',
  ])
    assert.equal(classifyUserAgent(ua), 'search', ua);
  for (const ua of [
    'Twitterbot/1.0',
    'facebookexternalhit/1.1',
    'Mozilla/5.0 (compatible; Discordbot/2.0)',
    'TelegramBot (like TwitterBot)',
    'Slackbot-LinkExpanding 1.0',
    'LinkedInBot/1.0',
    'WhatsApp/2.23',
    'http.rb/5.1.1 (Mastodon/4.2.0; +https://x.social/)',
  ])
    assert.equal(classifyUserAgent(ua), 'preview', ua);
  for (const ua of [
    'Mozilla/5.0 (compatible; GPTBot/1.0; +https://openai.com/gptbot)',
    'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
    'CCBot/2.0 (https://commoncrawl.org/faq/)',
    'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)',
    'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)',
    'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)',
    'DuckAssistBot/1.2',
    'GoogleOther',
    'Mozilla/5.0 (compatible; YandexBot/3.0)',
    'Mozilla/5.0 (compatible; Baiduspider/2.0)',
    'ia_archiver',
    'SomeBrandNewCrawler/0.1',
    'python-requests/2.32',
  ])
    assert.equal(classifyUserAgent(ua), 'blocked', ua);
  for (const ua of [
    CHROME,
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
    'Mozilla/5.0 (Linux; Android 13; CUBOT X30 Build/TP1A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36',
    'curl/8.7.1',
    '',
  ])
    assert.equal(classifyUserAgent(ua), 'human', ua);
});

test('AI search fetchers that link back are allowed; AI training crawlers are always blocked', () => {
  for (const ua of [
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)',
    'Mozilla/5.0 (compatible; ExaBot/1.0)',
    'Mozilla/5.0 (compatible; ExaSearchBot/1.0; +https://crawler.exa.ai/)',
  ])
    assert.equal(classifyUserAgent(ua), 'search', ua);
  assert.equal(allowedCrawler('Mozilla/5.0 (compatible; ExaSearchBot/1.0)')?.token, 'ExaBot');
  for (const ua of [
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
    'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
    'anthropic-ai',
    'CCBot/2.0 (https://commoncrawl.org/faq/)',
    'meta-externalagent/1.1',
    'Bytespider',
    'Applebot-Extended/0.1',
    'GPTBot/1.0 (compatible; Googlebot/2.1)', // a training bot naming an allowed one is still refused
  ]) {
    assert.equal(classifyUserAgent(ua), 'blocked', ua);
    assert.equal(allowedCrawler(ua), null, ua);
  }
});

test('bot rate limit: per family, a window a minute, 429 with seconds left, bounded state', () => {
  let t = 1_000_000;
  const lim = createBotLimiter({ perMinute: 3, now: () => t });
  for (let i = 0; i < 3; i++) assert.equal(lim.hit('Googlebot').ok, true);
  t += 15_000;
  assert.deepEqual(lim.hit('Googlebot'), { ok: false, retryAfter: 45 });
  assert.equal(lim.hit('Bingbot').ok, true, 'families are separate');
  t += 45_000;
  assert.equal(lim.hit('Googlebot').ok, true, 'a new window');
  for (let i = 0; i < 1000; i++) lim.hit(`Fake${i}`); // unknown families are never stored
  assert.equal(lim.size, 2);
});

test('public/robots.txt is what the server sends, and names exactly the allowed crawlers', () => {
  const file = readFileSync(join(ROOT, 'public', 'robots.txt'), 'utf8');
  assert.equal(file, robotsTxt());
  const named = [...file.matchAll(/^User-agent: (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(named, [
    ...TRAINING_CRAWLERS.map((c) => c.token),
    ...ALLOWED_CRAWLERS.map((c) => c.token),
    '*',
  ]);
  assert.match(file, /User-agent: Bytespider\nDisallow: \/\n/); // the training group is refused
  assert.match(file, /User-agent: Cardyb\nAllow: \/\n/);
  assert.match(file, /User-agent: \*\nDisallow: \/\n/);
  for (const c of TRAINING_CRAWLERS) assert.ok(c.ua.test(c.token), c.token);
  // Every robots token is recognised by its own User-Agent pattern (the two halves of one list agree).
  for (const c of ALLOWED_CRAWLERS) assert.ok(c.ua.test(c.token), c.token);
});

test('every route the app has is classified, none falls through to 404', () => {
  const app = readFileSync(join(ROOT, 'src', 'App.tsx'), 'utf8');
  const paths = [...app.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]);
  // Everything else is the app's own "Page Not Found", which the server answers 404 too.
  assert.equal(paths.splice(paths.indexOf('*'), 1)[0], '*');
  assert.ok(paths.length >= 30, `found ${paths.length} routes`);
  const sample: Record<string, string> = {
    pubkey: NPUB,
    eventId: nip19.noteEncode('a'.repeat(64)),
    identifier: 'my-post',
  };
  for (const p of [...paths, '/']) {
    const concrete = p.replace(/:(\w+)/g, (_, k) => sample[k] ?? 'x1');
    assert.notEqual(routeFor(concrete).type, 'notfound', p);
  }
  for (const p of [
    '/messages',
    `/messages/${NPUB}`,
    '/settings',
    '/edit-profile',
    '/edit-layout',
    '/search',
  ])
    assert.equal(routeFor(p).type, 'private', p);
  for (const p of ['/nope', '/thread/garbage', '/p/x/y/z', '/blog/zz/a'])
    assert.equal(routeFor(p).type, 'notfound', p);
});

test('canonical URLs: one form per profile, note and article', () => {
  const nprofile = nip19.nprofileEncode({ pubkey: PK, relays: ['wss://relay.example.com'] });
  for (const id of [PK, PK.toUpperCase(), NPUB, nprofile])
    assert.equal(routeFor(`/p/${id}`).canonical, `/p/${NPUB}`, id);
  assert.equal(routeFor(`/p/${PK}/friends`).canonical, `/p/${NPUB}/friends`);
  assert.equal(routeFor(`/p/${NPUB}/`).canonical, `/p/${NPUB}`); // trailing slash
  const id = 'b'.repeat(64);
  const note = nip19.noteEncode(id);
  for (const t of [id, note, nip19.neventEncode({ id, relays: ['wss://r.example.com'] })])
    assert.equal(routeFor(`/thread/${t}`).canonical, `/thread/${note}`, t);
  const naddr = nip19.naddrEncode({ kind: 30023, pubkey: PK, identifier: 'a b' });
  assert.equal(routeFor(`/thread/${naddr}`).canonical, `/blog/${PK}/a%20b`);
  assert.equal(routeFor(`/blog/${NPUB}/a%20b`).canonical, `/blog/${PK}/a%20b`);
  assert.equal(routeFor('/browse/').canonical, '/browse');
  assert.equal(routeFor('/').canonical, '/');
});

test('head: escaped everywhere, old tags replaced once, JSON-LD cannot close its script', () => {
  const route = routeFor(`/p/${NPUB}`);
  const ev = sign({
    kind: 0,
    content: JSON.stringify({
      name: EVIL,
      about: `about </script><script>alert(2)</script> & more`,
      picture: 'https://img.example.com/a.jpg?x="y"',
      website: 'javascript:alert(3)',
    }),
  });
  const html = renderHead(INDEX, profileMeta(route, ev));
  assert.ok(!html.includes('<script>alert'), 'no live script from a profile');
  assert.ok(!/alert\(\d\)<\/script>/.test(html));
  assert.equal(html.match(/<title>/g)?.length, 1);
  assert.equal(html.match(/name="description"/g)?.length, 1);
  assert.equal(html.match(/property="og:image"/g)?.length, 1);
  assert.equal(html.match(/rel="canonical"/g)?.length, 1);
  assert.ok(html.includes(`<link rel="canonical" href="https://mynostrspace.com/p/${NPUB}" />`));
  assert.ok(
    html.includes(
      '<title>&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;/title&gt; | MyNostrSpace</title>'
    )
  );
  assert.ok(html.includes('Content-Security-Policy'), 'the CSP meta is kept');
  const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1];
  assert.ok(!/[<>&]/.test(ld), 'no raw < > & inside the JSON-LD block');
  const data = JSON.parse(ld);
  assert.equal(data['@type'], 'ProfilePage');
  assert.equal(data.mainEntity.name, clip(EVIL, 60)); // round-trips exactly, nothing lost to escaping
  assert.equal(data.mainEntity.sameAs, undefined); // javascript: website refused
  assert.equal(data.mainEntity.identifier, NPUB);
  assert.ok(html.indexOf('</head>') > html.indexOf('ld+json'));
});

test('images: only absolute https URLs; a base64 or http picture falls back to the logo', () => {
  assert.equal(safeImage('https://a.example.com/x.png'), 'https://a.example.com/x.png');
  for (const bad of [
    'data:image/png;base64,AAAA',
    'iVBORw0KGgo',
    '/local.png',
    'http://a.example.com/x.png',
    'javascript:alert(1)',
    42,
    null,
  ])
    assert.equal(safeImage(bad), null, String(bad));
  const route = routeFor(`/p/${NPUB}`);
  const meta = profileMeta(
    route,
    sign({ kind: 0, content: '{"name":"a","picture":"iVBORw0KGgo"}' })
  );
  assert.equal(meta.image, DEFAULT_IMAGE);
});

test('relay hints in a URL are never dialled: only the fixed pool is asked', async () => {
  const asked: string[][] = [];
  const lookup = createLookup({
    relays: ['wss://pool.example.com'],
    query: async (relays: string[]) => {
      asked.push(relays);
      return null;
    },
  });
  const id = 'f'.repeat(64);
  const nevent = nip19.neventEncode({
    id,
    relays: ['wss://127.0.0.1.nip.io', 'wss://x1.attacker.example'],
  });
  const nprofile = nip19.nprofileEncode({ pubkey: PK, relays: ['wss://x2.attacker.example'] });
  const naddr = nip19.naddrEncode({
    kind: 30311,
    pubkey: PK,
    identifier: 'd',
    relays: ['wss://x3.attacker.example'],
  });
  for (const p of [`/thread/${nevent}`, `/p/${nprofile}`, `/thread/${naddr}`])
    await metaFor(routeFor(p), lookup);
  assert.ok(asked.length >= 3);
  for (const r of asked) assert.deepEqual(r, ['wss://pool.example.com']);
});

test('NIP-05 and name profile links: 200 with the generic head, no lookup, no canonical', async () => {
  for (const p of [
    '/p/alice@example.com',
    '/p/Tom',
    '/p/_@example.com',
    '/p/alice@example.com/friends',
  ]) {
    const route = routeFor(p);
    assert.match(route.type, /^(profile|friends)-name$/, p);
    const meta = baseMeta(route);
    assert.equal(meta.status, 200, p);
    assert.equal(meta.canonical, undefined, p);
    let called = false;
    await metaFor(route, createLookup({ relays: [], query: async () => ((called = true), null) }));
    assert.equal(called, false, p);
  }
  assert.equal(baseMeta(routeFor('/p/Tom')).robots, undefined);
  assert.equal(baseMeta(routeFor('/p/Tom/friends')).robots, 'noindex, follow');
});

test('note titles: author and opening words, links and nostr: refs taken out; a 30023 is an Article', () => {
  const route = routeFor(`/thread/${nip19.noteEncode('c'.repeat(64))}`);
  const author = sign({ kind: 0, content: '{"display_name":"Ann"}' });
  const ev = sign({ content: 'hello nostr:npub1abc world https://x.example.com/a.jpg' });
  const meta = noteMeta(route, ev, author);
  assert.equal(meta.title, 'Ann: "hello world" | MyNostrSpace');
  assert.equal(meta.image, 'https://x.example.com/a.jpg');
  assert.equal(meta.jsonLd.author.url, `https://mynostrspace.com/p/${NPUB}`);
  const article = noteMeta(
    route,
    sign({
      kind: 30023,
      tags: [
        ['title', 'Long read'],
        ['d', 'x'],
        ['published_at', '1700000000'],
      ],
      content: '# hi',
    }),
    author
  );
  assert.equal(article.jsonLd['@type'], 'Article');
  assert.equal(article.jsonLd.datePublished, new Date(1700000000_000).toISOString());
  assert.equal(clip('a'.repeat(200), 50).length, 50);
});

test('lookup: cached, bounded, one request in flight, wrong events ignored, timeouts not cached', async () => {
  let calls = 0;
  const good = sign({ kind: 0, content: '{}' });
  let answer: unknown = good;
  const lookup = createLookup({
    relays: ['wss://r.example.com'],
    max: 2,
    timeoutMs: 50,
    query: async () => {
      calls++;
      return answer;
    },
  });
  const f = { kinds: [0], authors: [PK], limit: 1 };
  const [a, b] = await Promise.all([lookup.get(f), lookup.get(f)]);
  assert.equal(a, good);
  assert.equal(b, good);
  assert.equal(calls, 1);
  await lookup.get(f);
  assert.equal(calls, 1, 'cached');

  answer = sign({ kind: 1, content: 'not a profile' }); // a relay answering with something else
  assert.equal(await lookup.get({ kinds: [0], authors: ['d'.repeat(64)], limit: 1 }), null);

  answer = new Promise(() => {}); // never answers
  const slow = { kinds: [0], authors: ['e'.repeat(64)], limit: 1 };
  assert.equal(await lookup.get(slow), null);
  answer = good;
  calls = 0;
  await lookup.get(slow);
  assert.equal(calls, 1, 'a timeout is retried, not remembered');
  assert.ok(lookup.size <= 2, 'bounded');
});

test('lookup: at most maxInflight requests at once; past that a null at once, not cached', async () => {
  let calls = 0;
  const lookup = createLookup({
    relays: ['wss://r.example.com'],
    maxInflight: 2,
    timeoutMs: 100,
    query: () => {
      calls++;
      return new Promise(() => {});
    },
  });
  const f = (n: number) => ({ ids: [String(n).padStart(64, '0')], limit: 1 });
  const pending = [lookup.get(f(1)), lookup.get(f(2))];
  assert.equal(await lookup.get(f(3)), null);
  assert.equal(calls, 2, 'the third never reached the relays');
  await Promise.all(pending);
  assert.equal(lookup.size, 0, 'neither timeouts nor refusals are cached');
});

test('lookup is skipped for a missing route, and a miss leaves the generic head', async () => {
  const lookup = createLookup({ relays: [], query: async () => null });
  const r = await metaFor(routeFor(`/p/${NPUB}`), lookup);
  assert.equal(r.found, null);
  assert.equal(r.meta.canonical, `https://mynostrspace.com/p/${NPUB}`);
  assert.equal(r.meta.robots, undefined); // never noindex a real page because a relay was slow
});

test('sitemap list: only paths a lookup found, bounded, most found first, escaped', () => {
  const log = createVisitLog({ max: 3 });
  log.found('/p/a');
  log.found('/p/b');
  log.found('/p/b');
  assert.deepEqual(log.paths(), ['/p/b', '/p/a']);
  log.found('/p/c');
  log.found('/p/d');
  assert.equal(log.size, 3);
  assert.ok(!log.paths().includes('/p/a'), 'least recently found dropped');
  assert.equal('record' in log, false, 'no way to add a path without a found lookup');
  const fresh = createVisitLog();
  fresh.load([
    [`/p/${NPUB}`, 5],
    [`/p/${PK}`, 9],
    ['/evil', 9],
    ['/browse', 9],
  ]);
  assert.deepEqual(fresh.paths(), [`/p/${NPUB}`]); // only canonical profile/article paths survive a reload
  const xml = sitemapXml(['/blog/x/a%26b']);
  assert.ok(xml.includes('<loc>https://mynostrspace.com/</loc>'));
  assert.ok(xml.includes('<loc>https://mynostrspace.com/browse</loc>'));
  assert.ok(xml.includes('<loc>https://mynostrspace.com/blog/x/a%26b</loc>'));
  assert.ok(!xml.includes('/messages'));
});

test('server: Googlebot gets the profile from relays, blocked crawlers 403, private noindex, 404, sitemap', async () => {
  const profile = sign({
    kind: 0,
    content: JSON.stringify({
      name: EVIL,
      about: 'I take photos',
      picture: 'https://img.example.com/p.jpg',
    }),
  });
  const note = sign({ content: 'A note about cameras' });
  const article = sign({
    kind: 30023,
    tags: [
      ['d', 'my-post'],
      ['title', 'My long post'],
      ['summary', 'Sum'],
    ],
    content: 'body',
  });
  const relay = await fakeRelay([profile, note, article]);
  const dist = mkdtempSync(join(tmpdir(), 'mns-seo-'));
  mkdirSync(join(dist, 'assets'));
  writeFileSync(join(dist, 'index.html'), INDEX);
  const srv = spawn(process.execPath, [join(ROOT, 'server.js')], {
    env: {
      ...process.env,
      PORT: '0',
      DIST_PATH: dist,
      SEO_RELAYS: relay.url,
      BOT_RATE_PER_MIN: '20',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const port = await new Promise<number>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('server did not start')), 10_000);
      srv.stdout.on('data', (d) => {
        const m = String(d).match(/running on port (\d+)/);
        if (m) {
          clearTimeout(t);
          resolve(Number(m[1]));
        }
      });
    });
    const get = (p: string, ua = GOOGLEBOT) =>
      fetch(`http://127.0.0.1:${port}${p}`, { headers: { 'user-agent': ua } });

    const page = await get(`/p/${PK}`);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(html.includes('&quot;&gt;&lt;script&gt;alert(1)'), 'name from the relay, escaped');
    assert.ok(!html.includes('<script>alert'));
    assert.ok(html.includes(`<link rel="canonical" href="https://mynostrspace.com/p/${NPUB}" />`));
    assert.ok(html.includes('content="I take photos"'));
    assert.ok(html.includes('"@type":"ProfilePage"'));

    const t = await (await get(`/thread/${note.id}`, 'Twitterbot/1.0')).text();
    assert.ok(t.includes('A note about cameras'));
    assert.ok(t.includes(`/thread/${nip19.noteEncode(note.id)}"`));
    const b = await (await get(`/blog/${NPUB}/my-post`)).text();
    assert.ok(b.includes('<title>My long post - '));
    assert.ok(b.includes('"@type":"Article"'));

    const human = await (await get(`/p/${NPUB}`, CHROME)).text();
    assert.ok(!human.includes('I take photos'), 'people get the fixed head, no relay lookup');
    assert.ok(human.includes('rel="canonical"'));

    for (const ua of ['GPTBot/1.0', 'ClaudeBot/1.0', 'AhrefsBot/7.0', 'CCBot/2.0']) {
      assert.equal((await get(`/p/${NPUB}`, ua)).status, 403, ua);
      assert.equal((await get('/sitemap.xml', ua)).status, 403, ua);
      const robots = await get('/robots.txt', ua);
      assert.equal(robots.status, 200, 'robots.txt is readable by everyone');
      assert.equal(await robots.text(), robotsTxt());
    }

    const dm = await get('/messages', CHROME);
    assert.equal(dm.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.ok((await dm.text()).includes('<meta name="robots" content="noindex, nofollow"'));
    assert.equal((await get('/settings')).headers.get('x-robots-tag'), 'noindex, nofollow');
    const missing = await get('/no-such-page');
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('x-robots-tag'), 'noindex');
    assert.equal((await get('/browse')).headers.get('x-robots-tag'), null);

    // Requesting a made-up article as a person (curl counts as one) must not write it into the sitemap.
    const spam = `/blog/${'9'.repeat(64)}/buy-cheap-pills-casino`;
    for (let i = 0; i < 3; i++) await get(spam, 'curl/8.7.1');
    const nip05 = await get('/p/alice@example.com');
    assert.equal(nip05.status, 200);

    const sm = await get('/sitemap.xml');
    assert.equal(sm.status, 200);
    assert.match(sm.headers.get('content-type') ?? '', /xml/);
    const xml = await sm.text();
    assert.ok(xml.includes(`https://mynostrspace.com/p/${NPUB}</loc>`), 'found by Googlebot above');
    assert.ok(xml.includes(`https://mynostrspace.com/blog/${PK}/my-post</loc>`));
    assert.ok(!xml.includes('casino'), 'nobody can write the sitemap by requesting a URL');

    // Rate limit: Applebot (unused above) gets 20 pages, then a 429 with Retry-After; assets, other families and
    // people are not limited.
    const codes: number[] = [];
    for (let i = 0; i < 21; i++) codes.push((await get('/browse', 'Applebot/0.1')).status);
    assert.deepEqual(codes, [...Array(20).fill(200), 429]);
    const limited = await get('/browse', 'Applebot/0.1');
    assert.equal(limited.status, 429);
    const retry = Number(limited.headers.get('retry-after'));
    assert.ok(retry >= 1 && retry <= 60, String(retry));
    assert.equal((await get('/mynostrspace_logo.png', 'Applebot/0.1')).status, 404); // a file: not limited
    assert.equal((await get('/browse', 'Bingbot/2.0 (compatible; bingbot/2.0)')).status, 200);
    assert.equal((await get('/browse', CHROME)).status, 200);
  } finally {
    srv.kill();
    await relay.close();
    rmSync(dist, { recursive: true, force: true });
  }
});
