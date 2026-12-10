import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { SimplePool } from 'nostr-tools';
import WebSocket from 'ws';
import { SECURITY_HEADERS, cacheControlFor } from './security.js';
import {
  allowedCrawler,
  baseMeta,
  classifyUserAgent,
  createBotLimiter,
  createLookup,
  createVisitLog,
  metaFor,
  renderHead,
  robotsTxt,
  routeFor,
  sitemapXml,
} from './seo.js';

// Polyfill WebSocket for Node environment
if (typeof global.WebSocket === 'undefined') {
  global.WebSocket = WebSocket;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 6767;

const DIST_PATH = process.env.DIST_PATH || path.join(__dirname, 'dist');
const INDEX_HTML_PATH = path.join(DIST_PATH, 'index.html');

// Cache the index.html in memory for performance
let cachedIndexHtml = '';
try {
  cachedIndexHtml = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
} catch {
  console.error('CRITICAL: dist/index.html not found. Please build the project.');
}

// Link-preview relay pool, from the app's one relay config (src/config/relays.json). SEO_RELAYS (comma-separated)
// replaces it, for tests.
const RELAY_CONFIG = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'src', 'config', 'relays.json'), 'utf8')
);
const RELAYS = process.env.SEO_RELAYS
  ? process.env.SEO_RELAYS.split(',').filter(Boolean)
  : RELAY_CONFIG.serverPreview;

const pool = new SimplePool();

// Relay lookups for crawler pages: only the fixed pool, cached an hour, bounded, at most 50 in flight, 4 s cap (seo.js).
const lookup = createLookup({
  relays: RELAYS,
  query: (relays, filter) => pool.get(relays, filter, { maxWait: 4000 }),
});

// Profiles and articles crawlers found, for sitemap.xml. SEO_STATE_FILE (set in docker-compose.yml, on a volume)
// keeps them across restarts and deploys: written every 10 minutes and on SIGTERM, to a temp file then renamed, so a
// crash mid-write never leaves a torn file.
const visits = createVisitLog();
const STATE_FILE = process.env.SEO_STATE_FILE;
const saveState = () => {
  if (!STATE_FILE) return;
  try {
    fs.writeFileSync(`${STATE_FILE}.tmp`, JSON.stringify(visits));
    fs.renameSync(`${STATE_FILE}.tmp`, STATE_FILE);
  } catch (e) {
    console.error(`[SEO] could not save ${STATE_FILE}: ${e.message}`);
  }
};
if (STATE_FILE) {
  try {
    visits.load(JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(`[SEO] could not read ${STATE_FILE}: ${e.message}`);
  }
  setInterval(saveState, 600_000).unref();
}
let sitemapCache = { xml: '', at: 0 };
const SITEMAP_TTL_MS = 15 * 60_000;

// Security headers and caching on every response (security.js): hashed assets immutable, HTML always revalidated.
app.use((req, res, next) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  res.setHeader('Cache-Control', cacheControlFor(req.path));
  next();
});

// Crawlers not on the allow list get a 403 everywhere but robots.txt, which tells them the same (seo.js).
app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(robotsTxt());
});
app.use((req, res, next) => {
  if (classifyUserAgent(req.headers['user-agent']) === 'blocked')
    return res.status(403).type('text/plain').send('Forbidden');
  next();
});

// Each allowed crawler family gets BOT_RATE_PER_MIN pages a minute (default 60), then a 429 with Retry-After.
// Build assets don't count (a rendering crawler fetches them with every page); the sitemap does.
const botLimiter = createBotLimiter({ perMinute: Number(process.env.BOT_RATE_PER_MIN) || 60 });
app.use((req, res, next) => {
  if (
    req.path.startsWith('/assets/') ||
    (/\.[a-z0-9]+$/i.test(req.path) && req.path !== '/sitemap.xml')
  )
    return next();
  const crawler = allowedCrawler(req.headers['user-agent']);
  if (!crawler) return next();
  const r = botLimiter.hit(crawler.token);
  if (r.ok) return next();
  res.setHeader('Retry-After', String(r.retryAfter));
  return res.status(429).type('text/plain').send('Too many requests');
});

// The sitemap: public pages plus the profiles and articles people open, rebuilt at most every 15 minutes.
app.get('/sitemap.xml', (req, res) => {
  if (!sitemapCache.xml || Date.now() - sitemapCache.at > SITEMAP_TTL_MS)
    sitemapCache = { xml: sitemapXml(visits.paths()), at: Date.now() };
  res.type('application/xml').send(sitemapCache.xml);
});

// Static assets (express.static would set its own Cache-Control: ours above is kept)
app.use(
  '/assets',
  express.static(path.join(DIST_PATH, 'assets'), { cacheControl: false, fallthrough: false })
);
app.use(express.static(DIST_PATH, { index: false, cacheControl: false }));

const NOSTR_PAGES = new Set(['profile', 'friends', 'thread', 'blog', 'live']);
const SITEMAP_PAGES = new Set(['profile', 'blog']);

// Every page: index.html with a head for its URL (seo.js). Search and link-preview crawlers get the profile, note
// or article text from relays; people get the same page with the fixed text (the app fills in the rest).
app.use(async (req, res) => {
  if (!cachedIndexHtml) {
    return res.status(500).send('Production build missing.');
  }
  const agent = classifyUserAgent(req.headers['user-agent']);
  const route = routeFor(req.path);
  let meta = baseMeta(route);

  if (NOSTR_PAGES.has(route.type) && (agent === 'search' || agent === 'preview')) {
    const r = await metaFor(route, lookup);
    meta = r.meta;
    if (r.found && SITEMAP_PAGES.has(route.type)) visits.found(route.canonical);
  }

  if (meta.robots) res.setHeader('X-Robots-Tag', meta.robots);
  res.status(meta.status).send(renderHead(cachedIndexHtml, meta));
});

// Final Polish: Graceful Shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received. Closing pool...');
  saveState();
  pool.close(RELAYS);
  process.exit(0);
});

const server = app.listen(PORT, () =>
  console.log(`Production server running on port ${server.address().port}`)
);
