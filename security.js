// HTTP security and caching for the production server (server.js), and the Content-Security-Policy that
// index.html's meta tag must match (test/security.test.ts keeps them in step). Plain ESM so node runs it as is.

/** Sites the app embeds in iframes (music, video, rooms, games). */
const FRAMES = [
  'https://player.wavlake.com',
  'https://www.youtube.com',
  'https://www.youtube-nocookie.com',
  'https://player.vimeo.com',
  'https://streamable.com',
  'https://nostrnests.com',
  'https://flappy-nostrich.vercel.app',
  'https://www.wordswithzaps.top',
  'https://jesterui.github.io',
  'https://app.nostrdice.com',
  'https://cornychat.com',
  'https://hivetalk.org',
  'https://bitari2100.vercel.app',
  'https://word5.otherstuff.ai',
];

/**
 * The policy. No inline or eval'd script: the build has no inline script, and 'wasm-unsafe-eval' is only what the
 * signature verifier's WebAssembly needs. Styles stay 'unsafe-inline' (profiles carry their own CSS). Relays are any
 * wss:, media and images any https:. `forHeader` adds what a meta tag can't carry (frame-ancestors).
 */
export function contentSecurityPolicy({ forHeader = false } = {}) {
  const d = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval' https://static.cloudflareinsights.com",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    "connect-src 'self' https: wss:",
    `frame-src 'self' ${FRAMES.join(' ')}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];
  if (forHeader) d.push("frame-ancestors 'none'");
  return d.join('; ');
}

/** Headers on every response. */
export const SECURITY_HEADERS = {
  'Content-Security-Policy': contentSecurityPolicy({ forHeader: true }),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'geolocation=(), payment=(), usb=()',
};

/** Cache-Control by what is served: hashed build assets never change, the HTML must be revalidated every time (so
 *  a deploy is picked up at once), other public files (logo, icons) for an hour. */
export function cacheControlFor(urlPath) {
  if (urlPath.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  if (urlPath === '/' || urlPath.endsWith('.html') || !/\.[a-z0-9]+$/i.test(urlPath))
    return 'no-cache';
  return 'public, max-age=3600';
}

/** Text for an HTML attribute or element: what a profile name or note says can't break out of it. */
export const escapeHtml = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
