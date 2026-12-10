// Search and link-preview metadata for the production server (server.js). Plain ESM so node runs it as is.
//
// - Which crawlers may read the site (an allow list: every other crawler gets a 403), and the robots.txt that says
//   the same thing (public/robots.txt is checked against it by test/seo.test.ts).
// - What each URL is (routeFor): a public page, a private one (noindex), a Nostr profile/note/article/stream whose
//   title and card come from relays, or nothing (404).
// - The <head> written into index.html for that URL (renderHead): title, description, canonical, robots, Open Graph,
//   Twitter card and JSON-LD. Everything that came from Nostr is escaped here and nowhere else.
// - A bounded, cached relay lookup (createLookup) and a bounded log of visited profiles and articles that feeds the
//   sitemap (createVisitLog).
import { nip19, matchFilter } from 'nostr-tools';
import { escapeHtml } from './security.js';

export const SITE_ORIGIN = 'https://mynostrspace.com';
export const SITE_NAME = 'MyNostrSpace';
export const DEFAULT_IMAGE = `${SITE_ORIGIN}/mynostrspace_logo.png`;

// ---------------------------------------------------------------------------------------------------------------
// Crawlers
// ---------------------------------------------------------------------------------------------------------------

/**
 * The crawlers that may read the site (Ted, 2026-10-27, from Logen's "block other crawlers too"): search engines,
 * and the link-preview fetchers that draw a card when someone shares a link. `token` is the robots.txt name, `ua`
 * matches the User-Agent header. Anything else that looks like a crawler gets a 403 (classifyUserAgent).
 */
export const ALLOWED_CRAWLERS = [
  { token: 'Googlebot', ua: /googlebot|google-inspectiontool/i, kind: 'search' },
  { token: 'Bingbot', ua: /bingbot/i, kind: 'search' },
  { token: 'DuckDuckBot', ua: /duckduckbot/i, kind: 'search' },
  { token: 'Applebot', ua: /applebot/i, kind: 'search' },
  { token: 'Twitterbot', ua: /twitterbot/i, kind: 'preview' },
  { token: 'facebookexternalhit', ua: /facebookexternalhit|facebot/i, kind: 'preview' },
  { token: 'Discordbot', ua: /discordbot/i, kind: 'preview' },
  { token: 'TelegramBot', ua: /telegrambot/i, kind: 'preview' },
  { token: 'Slackbot', ua: /slackbot/i, kind: 'preview' },
  { token: 'LinkedInBot', ua: /linkedinbot/i, kind: 'preview' },
  { token: 'WhatsApp', ua: /whatsapp/i, kind: 'preview' },
  { token: 'Mastodon', ua: /mastodon/i, kind: 'preview' },
  { token: 'Cardyb', ua: /cardyb/i, kind: 'preview' }, // Bluesky's card fetcher
];

/** What a User-Agent looks like when it is a crawler, scraper or script rather than a person's browser. curl and
 *  wget are left alone (people use them by hand). */
const CRAWLER_HINT =
  /bot\b|bot\/|bot;|crawl|spider|slurp|scrap|archiver|externalagent|googleother|google-extended|anthropic|claude|openai|chatgpt|perplexity|cohere|bytespider|diffbot|omgili|img2dataset|exasearch|python-requests|python-urllib|aiohttp|httpx|go-http-client|scrapy|headlesschrome|phantomjs/i;

/**
 * 'search' or 'preview' for an allowed crawler, 'blocked' for any other crawler, 'human' for everything else. The
 * allow list is checked first, so 'Googlebot' is never caught by the generic hint.
 */
export function classifyUserAgent(ua) {
  const s = String(ua ?? '');
  for (const c of ALLOWED_CRAWLERS) if (c.ua.test(s)) return c.kind;
  // CUBOT is an Android phone brand ("CUBOT X30 Build/..."), not a crawler.
  if (CRAWLER_HINT.test(s.replace(/cubot/gi, ''))) return 'blocked';
  return 'human';
}

/** Paths that must never be indexed, for any user agent (sent as X-Robots-Tag and a robots meta tag). */
const PRIVATE_PATHS = [
  /^\/messages(\/.*)?$/,
  /^\/settings$/,
  /^\/edit-profile$/,
  /^\/edit-layout$/,
  /^\/search$/,
];

/** robots.txt: the allowed crawlers may read everything, every other crawler nothing. AI-training tokens such as
 *  Google-Extended and Applebot-Extended aren't listed, so they fall under `*` and are disallowed. */
export function robotsTxt() {
  const lines = [
    '# Crawlers not named here are refused (a 403 from the server, and Disallow below).',
    ...ALLOWED_CRAWLERS.map((c) => `User-agent: ${c.token}`),
    'Allow: /',
    '',
    'User-agent: *',
    'Disallow: /',
    '',
    `Sitemap: ${SITE_ORIGIN}/sitemap.xml`,
    '',
  ];
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------------------------------------

const TAGLINE = 'A retro social space on Nostr: profiles, friends, music, blogs, photos and more.';

/** Public pages with fixed text. `sitemap` puts them in sitemap.xml. */
export const STATIC_PAGES = {
  '/': {
    title: 'MyNostrSpace - a place for friends, on Nostr',
    description:
      'MyNostrSpace is a retro social network on Nostr. Make a custom profile, add friends, share music, blogs, photos and videos, and own your account.',
    sitemap: true,
  },
  '/browse': {
    title: 'Browse people',
    description: 'Find people to follow on MyNostrSpace.',
    sitemap: true,
  },
  '/blogs': { title: 'Blogs', description: 'Long-form posts from across Nostr.', sitemap: true },
  '/videos': { title: 'Videos', description: 'Videos shared on Nostr.', sitemap: true },
  '/photos': {
    title: 'Photos',
    description: 'Photos shared across the Nostr network.',
    sitemap: true,
  },
  '/music': {
    title: 'Music',
    description: 'Music on Nostr: artists, tracks and playlists.',
    sitemap: true,
  },
  '/film': { title: 'Film', description: 'Films and movie talk on Nostr.', sitemap: true },
  '/livestreams': { title: 'Livestreams', description: 'Live streams on Nostr.', sitemap: true },
  '/marketplace': {
    title: 'Marketplace',
    description: 'Buy and sell on the Nostr marketplace.',
    sitemap: true,
  },
  '/calendar': { title: 'Calendar', description: 'Events on the Nostr calendar.', sitemap: true },
  '/recipes': { title: 'Recipes', description: 'Recipes shared on Nostr.', sitemap: true },
  '/badges': {
    title: 'Badges',
    description: 'Discover and explore NIP-58 badges on Nostr.',
    sitemap: true,
  },
  '/rooms': { title: 'Rooms', description: 'Chat rooms and apps on MyNostrSpace.', sitemap: true },
  '/games': { title: 'Games', description: 'Games to play on MyNostrSpace.', sitemap: true },
};

/** Public pages whose text comes from elsewhere but that have no relay lookup here: generic text, a canonical URL. */
const GENERIC_PATTERNS = [
  { re: /^\/music\/artist\/([^/]+)$/, title: 'Music artist' },
  { re: /^\/music\/track\/([^/]+)$/, title: 'Music track' },
  { re: /^\/rooms\/app\/([^/]+)$/, title: 'Room app' },
  { re: /^\/room\/([^/]+)\/([^/]+)$/, title: 'Room' },
  { re: /^\/game\/([^/]+)$/, title: 'Game' },
];

const HEX64 = /^[0-9a-f]{64}$/i;

/** A pubkey from hex, npub or nprofile (with its relay hints), or null. */
export function decodePubkey(id) {
  if (HEX64.test(id)) return { pubkey: id.toLowerCase(), relays: [] };
  try {
    const d = nip19.decode(id);
    if (d.type === 'npub') return { pubkey: d.data, relays: [] };
    if (d.type === 'nprofile') return { pubkey: d.data.pubkey, relays: d.data.relays ?? [] };
  } catch {
    /* not bech32 */
  }
  return null;
}

/** An event pointer from hex, note, nevent or naddr, or null. */
export function decodeEventId(id) {
  if (HEX64.test(id)) return { id: id.toLowerCase(), relays: [] };
  try {
    const d = nip19.decode(id);
    if (d.type === 'note') return { id: d.data, relays: [] };
    if (d.type === 'nevent')
      return { id: d.data.id, relays: d.data.relays ?? [], author: d.data.author };
    if (d.type === 'naddr')
      return {
        address: { kind: d.data.kind, pubkey: d.data.pubkey, identifier: d.data.identifier },
        relays: d.data.relays ?? [],
      };
  } catch {
    /* not bech32 */
  }
  return null;
}

const safeSegment = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
};

/**
 * What a URL path is. Returns { type, canonical?, ... }:
 *   static | generic (indexable, fixed text), private (noindex), notfound (404, noindex),
 *   profile | friends | thread | blog | live (a Nostr lookup gives the text; canonical is the one URL form).
 * Every path the app routes (src/App.tsx) is one of these; test/seo.test.ts keeps the two in step.
 */
export function routeFor(rawPath) {
  const path = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath;
  if (STATIC_PAGES[path]) return { type: 'static', canonical: path, page: STATIC_PAGES[path] };
  if (PRIVATE_PATHS.some((re) => re.test(path))) return { type: 'private' };

  let m = path.match(/^\/p\/([^/]+)(\/friends)?$/);
  if (m) {
    const p = decodePubkey(m[1]);
    if (!p) return { type: 'notfound' };
    const npub = nip19.npubEncode(p.pubkey);
    return m[2]
      ? { type: 'friends', pubkey: p.pubkey, relays: p.relays, canonical: `/p/${npub}/friends` }
      : { type: 'profile', pubkey: p.pubkey, relays: p.relays, canonical: `/p/${npub}` };
  }

  m = path.match(/^\/thread\/([^/]+)$/);
  if (m) {
    const e = decodeEventId(m[1]);
    if (!e) return { type: 'notfound' };
    if (e.address) {
      // A long-form article shared as an naddr: its page is /blog/<hex>/<d>.
      if (e.address.kind === 30023)
        return blogRoute(e.address.pubkey, e.address.identifier, e.relays);
      return { type: 'thread', address: e.address, relays: e.relays, canonical: path };
    }
    return {
      type: 'thread',
      id: e.id,
      author: e.author,
      relays: e.relays,
      canonical: `/thread/${nip19.noteEncode(e.id)}`,
    };
  }

  m = path.match(/^\/(blog|live)\/([^/]+)\/([^/]+)$/);
  if (m) {
    const p = decodePubkey(m[2]);
    const d = safeSegment(m[3]);
    if (!p || d === null) return { type: 'notfound' };
    return m[1] === 'blog'
      ? blogRoute(p.pubkey, d, p.relays)
      : {
          type: 'live',
          pubkey: p.pubkey,
          identifier: d,
          relays: p.relays,
          canonical: `/live/${p.pubkey}/${encodeURIComponent(d)}`,
        };
  }

  for (const g of GENERIC_PATTERNS) {
    if (g.re.test(path)) return { type: 'generic', canonical: path, title: g.title };
  }
  return { type: 'notfound' };
}

// The app links articles as /blog/<hex>/<d> (BlogPage reads the hex as is), so that is the canonical form.
const blogRoute = (pubkey, identifier, relays) => ({
  type: 'blog',
  pubkey,
  identifier,
  relays,
  canonical: `/blog/${pubkey}/${encodeURIComponent(identifier)}`,
});

// ---------------------------------------------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------------------------------------------

/** Plain one-line text, at most `max` characters, cut at a word where possible. */
export function clip(text, max) {
  const s = String(text ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?-]+$/, '')}…`;
}

/** A note's text for a title or description: nostr: references and bare links taken out. */
export function noteText(content) {
  return String(content ?? '')
    .replace(/nostr:[a-z0-9]+/gi, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** An absolute https URL for an image, or null: base64 blobs, relative paths and http/javascript URLs are refused. */
export function safeImage(url) {
  if (typeof url !== 'string' || url.length > 2048) return null;
  try {
    const u = new URL(url.trim());
    return u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

const firstImageIn = (content) =>
  String(content ?? '').match(
    /https:\/\/\S+?\.(?:jpe?g|png|gif|webp|avif)(?:\?\S*)?(?=\s|$)/i
  )?.[0] ?? null;

const tagValue = (event, name) => event?.tags?.find((t) => t[0] === name)?.[1];

const parseProfile = (event) => {
  try {
    const m = JSON.parse(event?.content || '{}');
    return m && typeof m === 'object' ? m : {};
  } catch {
    return {};
  }
};

const nameOf = (profile, pubkey) =>
  clip(profile.display_name || profile.displayName || profile.name, 60) ||
  `${nip19.npubEncode(pubkey).slice(0, 16)}…`;

const isoDate = (seconds) => {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 && n < 1e11 ? new Date(n * 1000).toISOString() : undefined;
};

// ---------------------------------------------------------------------------------------------------------------
// Metadata per page
// ---------------------------------------------------------------------------------------------------------------

/**
 * The head for a route with no relay lookup (any visitor, and crawlers when the lookup finds nothing).
 * Returns { title, description, canonical?, robots?, image, type, jsonLd?, status }.
 */
export function baseMeta(route) {
  const url = route.canonical ? SITE_ORIGIN + route.canonical : undefined;
  if (route.type === 'static') {
    const { title, description } = route.page;
    return {
      title: route.canonical === '/' ? title : `${title} | ${SITE_NAME}`,
      description,
      canonical: url,
      image: DEFAULT_IMAGE,
      type: 'website',
      status: 200,
      jsonLd:
        route.canonical === '/'
          ? {
              '@context': 'https://schema.org',
              '@type': 'WebSite',
              name: SITE_NAME,
              url: `${SITE_ORIGIN}/`,
              description: TAGLINE,
            }
          : undefined,
    };
  }
  if (route.type === 'private')
    return {
      title: SITE_NAME,
      description: TAGLINE,
      robots: 'noindex, nofollow',
      image: DEFAULT_IMAGE,
      type: 'website',
      status: 200,
    };
  if (route.type === 'notfound')
    return {
      title: `Page not found | ${SITE_NAME}`,
      description: TAGLINE,
      robots: 'noindex',
      image: DEFAULT_IMAGE,
      type: 'website',
      status: 404,
    };
  const titles = {
    profile: 'Profile',
    friends: 'Friends',
    thread: 'Post',
    blog: 'Article',
    live: 'Livestream',
  };
  return {
    title: `${route.title || titles[route.type] || SITE_NAME} | ${SITE_NAME}`,
    description: TAGLINE,
    canonical: url,
    // A friends list is a list of links, not content: followed, not indexed.
    robots: route.type === 'friends' ? 'noindex, follow' : undefined,
    image: DEFAULT_IMAGE,
    type: 'website',
    status: 200,
  };
}

const person = (pubkey, profile) => ({
  '@type': 'Person',
  name: nameOf(profile, pubkey),
  url: `${SITE_ORIGIN}/p/${nip19.npubEncode(pubkey)}`,
});

/** Profile page: name, about, picture, and ProfilePage/Person JSON-LD. */
export function profileMeta(route, profileEvent) {
  const base = baseMeta(route);
  const p = parseProfile(profileEvent);
  const name = nameOf(p, route.pubkey);
  const about = clip(p.about, 300);
  const image = safeImage(p.picture);
  const npub = nip19.npubEncode(route.pubkey);
  const website = safeImage(p.website); // https only, same rule as an image
  const meta = {
    ...base,
    title: route.type === 'friends' ? `${name}'s friends | ${SITE_NAME}` : `${name} | ${SITE_NAME}`,
    description: clip(about || `${name}'s profile on ${SITE_NAME}. ${TAGLINE}`, 160),
    image: image ?? DEFAULT_IMAGE,
    type: 'profile',
  };
  if (route.type === 'profile')
    meta.jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'ProfilePage',
      url: base.canonical,
      dateModified: isoDate(profileEvent?.created_at),
      mainEntity: {
        '@type': 'Person',
        name,
        alternateName: p.name && p.name !== name ? clip(p.name, 60) : undefined,
        description: about || undefined,
        image: image ?? undefined,
        identifier: npub,
        url: base.canonical,
        sameAs: website ? [website] : undefined,
      },
    };
  return meta;
}

/** A long-form article (kind 30023): title, summary, image, Article JSON-LD. */
export function articleMeta(route, event, authorEvent) {
  const base = baseMeta(route);
  const author = parseProfile(authorEvent);
  const name = nameOf(author, event.pubkey);
  const title =
    clip(tagValue(event, 'title'), 110) || clip(noteText(event.content), 80) || 'Article';
  const description =
    clip(tagValue(event, 'summary'), 160) ||
    clip(noteText(event.content).replace(/[#*_>`[\]]/g, ''), 160) ||
    `An article by ${name} on ${SITE_NAME}.`;
  const image =
    safeImage(tagValue(event, 'image')) ?? safeImage(firstImageIn(event.content)) ?? DEFAULT_IMAGE;
  const published = isoDate(tagValue(event, 'published_at')) ?? isoDate(event.created_at);
  return {
    ...base,
    title: `${title} - ${name} | ${SITE_NAME}`,
    description,
    image,
    type: 'article',
    author: name,
    published,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: title,
      description,
      image: image === DEFAULT_IMAGE ? undefined : [image],
      datePublished: published,
      dateModified: isoDate(event.created_at),
      author: person(event.pubkey, author),
      publisher: {
        '@type': 'Organization',
        name: SITE_NAME,
        logo: { '@type': 'ImageObject', url: DEFAULT_IMAGE },
      },
      mainEntityOfPage: base.canonical,
    },
  };
}

/** A short note and its thread: the author and the opening words, SocialMediaPosting JSON-LD. */
export function noteMeta(route, event, authorEvent) {
  if (event.kind === 30023) return articleMeta(route, event, authorEvent);
  const base = baseMeta(route);
  const author = parseProfile(authorEvent);
  const name = nameOf(author, event.pubkey);
  const text = noteText(event.content);
  const image =
    safeImage(firstImageIn(event.content)) ?? safeImage(author.picture) ?? DEFAULT_IMAGE;
  return {
    ...base,
    title: text ? `${name}: "${clip(text, 70)}" | ${SITE_NAME}` : `Post by ${name} | ${SITE_NAME}`,
    description: clip(text, 160) || `A post by ${name} on ${SITE_NAME}.`,
    image,
    type: 'article',
    author: name,
    published: isoDate(event.created_at),
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'SocialMediaPosting',
      headline: clip(text, 110) || `Post by ${name}`,
      text: clip(text, 500) || undefined,
      datePublished: isoDate(event.created_at),
      author: person(event.pubkey, author),
      image: image === DEFAULT_IMAGE ? undefined : image,
      url: base.canonical,
    },
  };
}

/** A livestream (kind 30311): its title, summary and image. */
export function liveMeta(route, event, authorEvent) {
  const base = baseMeta(route);
  const name = nameOf(parseProfile(authorEvent), event.pubkey);
  const title = clip(tagValue(event, 'title'), 90) || `${name} live`;
  return {
    ...base,
    title: `${title} | ${SITE_NAME}`,
    description:
      clip(tagValue(event, 'summary'), 160) || `A livestream by ${name} on ${SITE_NAME}.`,
    image: safeImage(tagValue(event, 'image')) ?? DEFAULT_IMAGE,
    type: 'video.other',
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The head
// ---------------------------------------------------------------------------------------------------------------

/** JSON for a <script type="application/ld+json">: `<` escaped so no value can close the script element, and
 *  undefined fields dropped. */
export function jsonLdScript(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// The tags renderHead owns: whatever index.html had for these is removed before ours go in.
const OWNED_META =
  /[ \t]*<meta\s+(?:name|property)="(?:description|robots|og:[a-z_:]+|twitter:[a-z_:]+|article:[a-z_:]+)"[^>]*>\s*\n?/gi;
const OWNED_LINK = /[ \t]*<link\s+rel="canonical"[^>]*>\s*\n?/gi;
const OWNED_LD = /[ \t]*<script\s+type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>\s*\n?/gi;

/**
 * index.html with this page's head. The meta tags carry data-rh so react-helmet-async replaces them when a page
 * sets its own (no duplicates once the app runs); canonical and JSON-LD don't, so the app never removes them.
 */
export function renderHead(html, meta) {
  const a = (s) => escapeHtml(s);
  const tags = [];
  const m = (attr, key, content) => {
    if (content) tags.push(`<meta ${attr}="${key}" content="${a(content)}" data-rh="true" />`);
  };
  m('name', 'description', meta.description);
  m('name', 'robots', meta.robots);
  if (meta.canonical) tags.push(`<link rel="canonical" href="${a(meta.canonical)}" />`);
  m('property', 'og:site_name', SITE_NAME);
  m('property', 'og:type', meta.type);
  m('property', 'og:title', meta.title);
  m('property', 'og:description', meta.description);
  m('property', 'og:url', meta.canonical);
  m('property', 'og:image', meta.image);
  if (meta.type === 'article') {
    m('property', 'article:published_time', meta.published);
    m('property', 'article:author', meta.author);
  }
  m('name', 'twitter:card', meta.image === DEFAULT_IMAGE ? 'summary' : 'summary_large_image');
  m('name', 'twitter:title', meta.title);
  m('name', 'twitter:description', meta.description);
  m('name', 'twitter:image', meta.image);
  if (meta.jsonLd)
    tags.push(`<script type="application/ld+json">${jsonLdScript(meta.jsonLd)}</script>`);

  const head = tags.map((t) => `    ${t}\n`).join('');
  return html
    .replace(OWNED_META, '')
    .replace(OWNED_LINK, '')
    .replace(OWNED_LD, '')
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${a(meta.title)}</title>`)
    .replace('</head>', () => `${head}  </head>`);
}

// ---------------------------------------------------------------------------------------------------------------
// Relay lookups
// ---------------------------------------------------------------------------------------------------------------

/** Relay hints taken from a URL (nevent/nprofile/naddr) are someone else's input: only public wss:// hosts, at most
 *  two, so a crafted link can't point the server at an internal address. */
export function safeRelayHints(hints, blockedHostParts = []) {
  const out = [];
  for (const h of hints ?? []) {
    if (out.length >= 2) break;
    let u;
    try {
      u = new URL(h);
    } catch {
      continue;
    }
    const host = u.hostname.toLowerCase();
    if (u.protocol !== 'wss:' || u.username || u.password) continue;
    if (!host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('['))
      continue;
    if (/(^|\.)(localhost|local|internal|lan|home|onion)$/.test(host)) continue;
    if (blockedHostParts.some((p) => host.includes(p.replace(/^\./, '')))) continue;
    out.push(u.href);
  }
  return out;
}

/**
 * A cached, bounded relay lookup: one event per filter, kept an hour (a miss ten minutes), at most `max` entries,
 * one request in flight per filter. `query(relays, filter)` resolves an event or null (SimplePool.get, which checks
 * signatures); whatever comes back must also match the filter, or it is ignored.
 */
export function createLookup({
  query,
  relays,
  timeoutMs = 4000,
  ttlMs = 3600_000,
  missTtlMs = 600_000,
  max = 1000,
  now = () => Date.now(),
}) {
  const cache = new Map();
  const inflight = new Map();
  const remember = (key, event) => {
    cache.delete(key);
    cache.set(key, { event, at: now() });
    while (cache.size > max) cache.delete(cache.keys().next().value);
  };
  return {
    get size() {
      return cache.size;
    },
    async get(filter, hints = []) {
      const key = JSON.stringify(filter);
      const hit = cache.get(key);
      if (hit && now() - hit.at < (hit.event ? ttlMs : missTtlMs)) return hit.event;
      if (inflight.has(key)) return inflight.get(key);
      const p = (async () => {
        let timer;
        try {
          const ev = await Promise.race([
            query([...new Set([...hints, ...relays])], filter),
            new Promise((resolve) => {
              timer = setTimeout(() => resolve(undefined), timeoutMs);
            }),
          ]);
          if (ev === undefined) return null; // timed out: not cached, a later visit may find it
          const event = ev && matchFilter(filter, ev) ? ev : null;
          remember(key, event);
          return event;
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
          inflight.delete(key);
        }
      })();
      inflight.set(key, p);
      return p;
    },
  };
}

/**
 * The head for a route, looked up on relays when the route has Nostr content. Returns { meta, found } where found is
 * true (content found), false (the relays answered: there is none) or null (not looked up, or a timeout).
 */
export async function metaFor(route, lookup, blockedHostParts = []) {
  const hints = safeRelayHints(route.relays, blockedHostParts);
  const profileOf = (pubkey) => lookup.get({ kinds: [0], authors: [pubkey], limit: 1 });
  const base = baseMeta(route);
  if (route.type === 'profile' || route.type === 'friends') {
    const ev = await lookup.get({ kinds: [0], authors: [route.pubkey], limit: 1 }, hints);
    return ev ? { meta: profileMeta(route, ev), found: true } : { meta: base, found: null };
  }
  if (
    route.type === 'blog' ||
    route.type === 'live' ||
    (route.type === 'thread' && route.address)
  ) {
    const a = route.address ?? {
      kind: route.type === 'blog' ? 30023 : 30311,
      pubkey: route.pubkey,
      identifier: route.identifier,
    };
    const ev = await lookup.get(
      { kinds: [a.kind], authors: [a.pubkey], '#d': [a.identifier], limit: 1 },
      hints
    );
    if (!ev) return { meta: base, found: null };
    const author = await profileOf(ev.pubkey);
    const meta = route.type === 'live' ? liveMeta(route, ev, author) : noteMeta(route, ev, author);
    return { meta, found: true };
  }
  if (route.type === 'thread') {
    const ev = await lookup.get({ ids: [route.id], limit: 1 }, hints);
    if (!ev) return { meta: base, found: null };
    const author = await profileOf(ev.pubkey);
    return { meta: noteMeta(route, ev, author), found: true };
  }
  return { meta: base, found: null };
}

// ---------------------------------------------------------------------------------------------------------------
// Sitemap
// ---------------------------------------------------------------------------------------------------------------

/**
 * Which profiles and articles people actually open, for the sitemap: canonical path -> visits, at most `max` paths
 * (the least recently visited is dropped). A path is listed once it has `minVisits` visits or a crawler lookup
 * found its content, and is dropped for good when nothing could be found for it.
 */
export function createVisitLog({ max = 5000, minVisits = 2, listMax = 1000 } = {}) {
  const visits = new Map(); // path -> { count, found }
  const touch = (path) => {
    const v = visits.get(path) ?? { count: 0, found: false };
    visits.delete(path);
    visits.set(path, v);
    while (visits.size > max) visits.delete(visits.keys().next().value);
    return v;
  };
  return {
    get size() {
      return visits.size;
    },
    record(path) {
      touch(path).count++;
    },
    found(path) {
      touch(path).found = true;
    },
    paths() {
      return [...visits.entries()]
        .filter(([, v]) => v.found || v.count >= minVisits)
        .sort((x, y) => y[1].count - x[1].count)
        .slice(0, listMax)
        .map(([p]) => p);
    },
    toJSON() {
      return [...visits.entries()];
    },
    load(entries) {
      for (const [p, v] of Array.isArray(entries) ? entries : []) {
        if (typeof p === 'string' && routeFor(p).canonical === p && v && Number.isFinite(v.count))
          visits.set(p, { count: v.count, found: !!v.found });
      }
      while (visits.size > max) visits.delete(visits.keys().next().value);
    },
  };
}

/** sitemap.xml: the public pages, then the visited profiles and articles. */
export function sitemapXml(dynamicPaths = []) {
  const url = (p, extra = '') => `  <url><loc>${escapeHtml(SITE_ORIGIN + p)}</loc>${extra}</url>`;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...Object.entries(STATIC_PAGES)
      .filter(([, v]) => v.sitemap)
      .map(([p]) => url(p, p === '/' ? '<priority>1.0</priority>' : '')),
    ...dynamicPaths.map((p) => url(p)),
    '</urlset>',
    '',
  ];
  return lines.join('\n');
}
