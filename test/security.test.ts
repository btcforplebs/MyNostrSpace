// Production headers and caching (security.js, server.js), and the meta CSP in index.html staying in step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  cacheControlFor,
  contentSecurityPolicy,
  escapeHtml,
  SECURITY_HEADERS,
} from '../security.js';

const ROOT = join(import.meta.dirname, '..');

test("index.html's meta CSP is the policy (minus what only a header can carry)", () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const meta = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]*)"/)?.[1];
  assert.equal(meta, contentSecurityPolicy());
  assert.ok(SECURITY_HEADERS['Content-Security-Policy'].endsWith("frame-ancestors 'none'"));
});

test('no inline or eval script; only WebAssembly compile is allowed', () => {
  const scriptSrc = contentSecurityPolicy()
    .split('; ')
    .find((d) => d.startsWith('script-src'))!;
  assert.ok(!scriptSrc.includes("'unsafe-inline'"));
  assert.ok(!scriptSrc.includes("'unsafe-eval'"));
  assert.ok(scriptSrc.includes("'wasm-unsafe-eval'"));
  assert.ok(contentSecurityPolicy().includes("object-src 'none'"));
  assert.ok(!contentSecurityPolicy().includes(' ws:')); // plain ws: relays are blocked on https anyway
});

test('frames: Vimeo and Streamable players by exact host, no wildcards', () => {
  const frames = contentSecurityPolicy()
    .split('; ')
    .find((d) => d.startsWith('frame-src'))!
    .split(' ')
    .slice(1);
  assert.ok(frames.includes('https://player.vimeo.com'));
  assert.ok(frames.includes('https://streamable.com'));
  for (const f of frames) assert.match(f, /^('self'|https:\/\/[a-z0-9.-]+)$/, f);
});

test('cache rules: hashed assets immutable, HTML revalidated, other files an hour', () => {
  assert.equal(cacheControlFor('/assets/index-AbC123.js'), 'public, max-age=31536000, immutable');
  for (const p of ['/', '/index.html', '/p/npub1xyz', '/thread/abc'])
    assert.equal(cacheControlFor(p), 'no-cache', p);
  assert.equal(cacheControlFor('/mynostrspace_logo.png'), 'public, max-age=3600');
});

test('escapeHtml: a crafted name cannot break out of a meta tag', () => {
  assert.equal(
    escapeHtml(`"><script>alert(1)</script>`),
    '&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;'
  );
  assert.equal(escapeHtml("it's & <b>"), 'it&#39;s &amp; &lt;b&gt;');
});

test('server.js sends the headers: immutable assets, no-cache HTML, CSP everywhere, 404 for a missing asset', async () => {
  const dist = mkdtempSync(join(tmpdir(), 'mns-dist-'));
  mkdirSync(join(dist, 'assets'));
  writeFileSync(
    join(dist, 'index.html'),
    '<html><head><title>x</title></head><body></body></html>'
  );
  writeFileSync(join(dist, 'assets', 'app-123.js'), 'console.log(1)');
  writeFileSync(join(dist, 'logo.png'), 'png');
  const srv = spawn(process.execPath, [join(ROOT, 'server.js')], {
    env: { ...process.env, PORT: '0', DIST_PATH: dist },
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
    const get = (p: string) => fetch(`http://127.0.0.1:${port}${p}`);
    const asset = await get('/assets/app-123.js');
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(
      asset.headers.get('content-security-policy'),
      SECURITY_HEADERS['Content-Security-Policy']
    );
    const page = await get('/browse'); // a known page (an unknown one is a 404 now, seo.js)
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('cache-control'), 'no-cache');
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    assert.equal((await get('/logo.png')).headers.get('cache-control'), 'public, max-age=3600');
    const missing = await get('/assets/gone-999.js');
    assert.equal(missing.status, 404); // never the index page under an immutable cache header
  } finally {
    srv.kill();
    rmSync(dist, { recursive: true, force: true });
  }
});

test("NDK's event emitter is the eval-free build (the CSP has no 'unsafe-eval')", () => {
  const vite = readFileSync(join(ROOT, 'vite.config.ts'), 'utf8');
  assert.match(vite, /find: \/\^tseep\$\/, replacement: 'tseep\/lib\/ee-safe'/);
  const safe = readFileSync(join(ROOT, 'node_modules/tseep/lib/ee-safe.js'), 'utf8');
  assert.ok(!/\beval\(|new Function\(/.test(safe));
  const evalBuild = readFileSync(
    join(ROOT, 'node_modules/tseep/lib/task-collection/bake-collection.js'),
    'utf8'
  );
  assert.ok(/\beval\(/.test(evalBuild)); // the default build does eval: the alias is what keeps it out
});

test('nginx.conf (for anyone serving dist/ with nginx) carries the same CSP', () => {
  const conf = readFileSync(join(ROOT, 'nginx.conf'), 'utf8');
  const csps = [...conf.matchAll(/add_header Content-Security-Policy "([^"]*)" always;/g)].map(
    (m) => m[1]
  );
  assert.ok(csps.length >= 2);
  for (const c of csps) assert.equal(c, SECURITY_HEADERS['Content-Security-Policy']);
  assert.match(
    conf,
    /location \/assets\/ \{\s*add_header Cache-Control "public, max-age=31536000, immutable" always;/
  );
});
