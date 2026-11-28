// Pure Blossom helpers (Nostr Vault web-vault net/upload.js), tested with `node --test`.

/** BUD-02 upload authorisation for one blob: scoped to its hash, good for an hour. */
export const uploadAuthTemplate = (sha256: string, now = Math.floor(Date.now() / 1000)) => ({
  kind: 24242,
  created_at: now,
  content: `Upload blob ${sha256.slice(0, 8)}...`,
  tags: [
    ['t', 'upload'],
    ['x', sha256],
    ['expiration', String(now + 3600)],
  ],
});

const base64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
export const authHeader = (event: object) => `Nostr ${base64(JSON.stringify(event))}`;

/** BUD-06: whether an answer to `HEAD /upload` lets the upload go ahead. Only a real "not this file" (too big, wrong
 *  type, not allowed) stops it; no such route (404/405) or no answer now (5xx, 408, 429) gets the upload anyway. */
export const precheckAllows = (status: unknown) =>
  typeof status !== 'number' ||
  (status >= 200 && status < 300) ||
  status === 404 ||
  status === 405 ||
  status === 408 ||
  status === 429 ||
  status >= 500;

export const megabytes = (n: number) => `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;

/** A server's no, in words: its X-Reason when it gives one, a size refusal said as one. */
export function refusal(
  res: { status: number; headers?: { get?: (k: string) => string | null } },
  size: number
) {
  const reason = res.headers?.get?.('X-Reason')?.trim();
  if (res.status === 413) return `too large (${megabytes(size)})${reason ? `, ${reason}` : ''}`;
  return reason || `HTTP ${res.status}`;
}

const loopback = (h: string) => h === 'localhost' || h === '[::1]' || /^127\./.test(h);

/** An https server (or, with keepPath, a link on one), trailing slash dropped; anything else -> null. */
export function serverUrl(raw: unknown, { keepPath = false } = {}): string | null {
  if (typeof raw !== 'string') return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !u.hostname || loopback(u.hostname) || u.username || u.password)
    return null;
  return keepPath ? u.toString() : `${u.origin}${u.pathname}`.replace(/\/+$/, '');
}
