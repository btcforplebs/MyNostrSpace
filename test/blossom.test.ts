// Blossom uploads (src/services/blossom.ts, src/lib/media/): location removed, hash-scoped auth, checked answers.
// Throwaway key; the network is a fake fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import NDK, { NDKEvent, NDKPrivateKeySigner } from '@nostr-dev-kit/ndk';
import { hasLocation, withoutLocation, LOCATION_FAILURE } from '../src/lib/media/mediaPrivacy.ts';
import {
  precheckAllows,
  refusal,
  serverUrl,
  uploadAuthTemplate,
} from '../src/lib/media/blossomRules.ts';
import { uploadToBlossom } from '../src/services/blossom.ts';
import { fakeRelay } from './support/fakeRelay.ts';

/** A minimal JPEG whose EXIF has a GPS IFD (latitude) and an orientation entry. */
function jpegWithGps(): Uint8Array {
  const tiff: number[] = [];
  const u16 = (v: number) => tiff.push(v & 0xff, v >> 8);
  const u32 = (v: number) => tiff.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24);
  tiff.push(0x49, 0x49);
  u16(42);
  u32(8); // II, 42, IFD0 at 8
  u16(2); // IFD0: 2 entries
  u16(0x0112);
  u16(3);
  u32(1);
  u16(1);
  u16(0); // Orientation = 1
  u16(0x8825);
  u16(4);
  u32(1);
  u32(38); // GPS IFD pointer -> 38
  u32(0); // next IFD
  // GPS IFD at 38: one entry, GPSLatitude, 3 rationals at 56
  u16(1);
  u16(2);
  u16(5);
  u32(3);
  u32(56);
  u32(0);
  for (const v of [40, 1, 26, 1, 46, 1]) u32(v); // 40° 26' 46"
  const app1 = [...'Exif\0\0'].map((c) => c.charCodeAt(0)).concat(tiff);
  const len = app1.length + 2;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 0xff, ...app1, 0xff, 0xd9]);
}

test('a location in EXIF is removed in place, the rest kept; a file without one is untouched', () => {
  const jpg = jpegWithGps();
  assert.equal(hasLocation(jpg), true);
  const out = withoutLocation(jpg);
  assert.equal(out.length, jpg.length);
  assert.equal(hasLocation(out), false);
  const has = (b: Uint8Array, seq: number[]) =>
    b.some((_, i) => seq.every((v, j) => b[i + j] === v));
  assert.equal(has(out, [0x12, 0x01, 0x03, 0x00]), true); // the orientation entry stays
  assert.equal(has(out, [0x25, 0x88]), false); // the GPS pointer is gone
  assert.equal(has(jpg, [46, 0, 0, 0, 1, 0, 0, 0]), true);
  assert.equal(has(out, [46, 0, 0, 0, 1, 0, 0, 0]), false); // the seconds value is zeroed
  const plain = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  assert.equal(withoutLocation(plain), plain); // same object: uploads byte for byte
  assert.equal(LOCATION_FAILURE.includes("wasn't uploaded"), true);
});

test('a GPS block (or a GPS value) pointing outside the file is refused, not half-removed (Tron, PR 12)', () => {
  const t = 12; // TIFF starts after SOI, the APP1 marker and length, and "Exif\0\0"
  const pointerAt = t + 8 + 2 + 12 + 8; // IFD0 entry 2's value: the GPS IFD offset
  const outside = jpegWithGps();
  outside[pointerAt] = 0xff; // GPS IFD at 255, past the end
  assert.equal(hasLocation(outside), true);
  assert.throws(() => withoutLocation(outside), { message: LOCATION_FAILURE });
  const badValue = jpegWithGps();
  badValue[t + 38 + 2 + 8] = 0xf0; // the latitude's value offset -> outside
  assert.throws(() => withoutLocation(badValue), { message: LOCATION_FAILURE });
});

test('a location in XMP is blanked', () => {
  const xmp = new TextEncoder().encode(
    '<x:xmpmeta><rdf:Description exif:GPSLatitude="40,26.7N" exif:GPSLongitude="79,58.9W"/></x:xmpmeta>'
  );
  assert.equal(hasLocation(xmp), true);
  const out = withoutLocation(xmp);
  assert.equal(hasLocation(out), false);
  assert.ok(!new TextDecoder().decode(out).includes('40,26.7N'));
});

test('the upload authorisation is scoped to the file and expires in an hour', () => {
  const t = uploadAuthTemplate('ab'.repeat(32), 1000);
  assert.equal(t.kind, 24242);
  assert.deepEqual(t.tags, [
    ['t', 'upload'],
    ['x', 'ab'.repeat(32)],
    ['expiration', '4600'],
  ]);
});

test('BUD-06 pre-check: only a real no stops the upload; https servers only', () => {
  for (const s of [200, 204, 404, 405, 408, 429, 500, 503, undefined])
    assert.equal(precheckAllows(s), true, String(s));
  for (const s of [400, 401, 403, 411, 413, 415]) assert.equal(precheckAllows(s), false, String(s));
  assert.equal(
    refusal({ status: 413, headers: { get: () => 'max 10 MB' } }, 12e6),
    'too large (12 MB), max 10 MB'
  );
  assert.equal(serverUrl('https://blossom.primal.net/'), 'https://blossom.primal.net');
  assert.equal(serverUrl('http://blossom.example'), null);
  assert.equal(serverUrl('https://localhost:3000'), null);
  assert.equal(serverUrl('https://user:pw@host.example'), null);
  assert.equal(
    serverUrl('https://cdn.example/abc.jpg', { keepPath: true }),
    'https://cdn.example/abc.jpg'
  );
});

test('upload: location stripped before hashing, one hash-scoped auth, wrong answers skipped', async () => {
  const signer = NDKPrivateKeySigner.generate(); // throwaway
  const ndk = new NDK({ signer });
  const me = (await signer.user()).pubkey;
  const calls: Array<{ url: string; method: string; auth: string; body?: Uint8Array }> = [];
  let expected = '';
  const fetch = (async (url: string, o: RequestInit) => {
    const auth = (o.headers as Record<string, string>).Authorization;
    calls.push({ url, method: o.method!, auth, body: o.body as Uint8Array });
    const json = (d: unknown) => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => d,
    });
    if (o.method === 'HEAD')
      return {
        status: url.startsWith('https://full.example') ? 413 : 200,
        headers: { get: () => null },
      };
    const body = o.body as Uint8Array;
    expected = [...new Uint8Array(await crypto.subtle.digest('SHA-256', body))]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    if (url.startsWith('https://liar.example'))
      return json({ sha256: 'f'.repeat(64), url: 'https://liar.example/x' });
    if (url.startsWith('https://plain.example'))
      return json({ sha256: expected, url: 'http://plain.example/x' });
    if (url.startsWith('https://nohash.example'))
      return json({ sha256: expected, url: 'https://nohash.example/x.jpg' });
    return json({
      sha256: expected,
      url: `https://good.example/${expected}.jpg`,
      type: 'image/jpeg',
    });
  }) as unknown as typeof globalThis.fetch;
  const file = new File([jpegWithGps()], 'photo.jpg', { type: 'image/jpeg' });
  const got = await uploadToBlossom(
    ndk,
    file,
    [
      'https://full.example',
      'https://liar.example',
      'https://plain.example',
      'https://nohash.example',
      'https://good.example',
      'http://insecure.example',
    ],
    { fetch }
  );
  assert.equal(got.server, 'https://good.example');
  assert.equal(got.sha256, expected);
  assert.equal(got.url, `https://good.example/${expected}.jpg`);
  const puts = calls.filter((c) => c.method === 'PUT');
  assert.equal(puts.length, 4); // full.example was stopped by its pre-check; insecure never asked
  assert.ok(!calls.some((c) => c.url.startsWith('http://')));
  for (const p of puts) assert.equal(hasLocation(p.body!), false);
  // one authorisation, the same for every server, scoped to the uploaded bytes' hash
  assert.equal(new Set(calls.map((c) => c.auth)).size, 1);
  const ev = JSON.parse(
    new TextDecoder().decode(Uint8Array.from(atob(calls[0].auth.slice(6)), (c) => c.charCodeAt(0)))
  );
  assert.equal(ev.kind, 24242);
  assert.equal(ev.pubkey, me);
  assert.deepEqual(
    ev.tags.find((t: string[]) => t[0] === 'x'),
    ['x', expected]
  );
});

test('upload: every server refusing says why', async () => {
  const ndk = new NDK({ signer: NDKPrivateKeySigner.generate() });
  const fetch = (async (_u: string, o: RequestInit) =>
    o.method === 'HEAD'
      ? { status: 200 }
      : {
          ok: false,
          status: 401,
          headers: { get: () => 'auth expired' },
        }) as unknown as typeof globalThis.fetch;
  await assert.rejects(
    uploadToBlossom(ndk, new File([new Uint8Array([1, 2, 3])], 'a.bin'), ['https://a.example'], {
      fetch,
    }),
    /a\.example: auth expired/
  );
});

test("an upload without a server list goes to the user's own servers first (the page background too)", async () => {
  const signer = NDKPrivateKeySigner.generate();
  const own = new NDKEvent(undefined, {
    kind: 10063,
    created_at: 1700000000,
    pubkey: signer.pubkey,
    content: '',
    tags: [['server', 'https://mine.example']],
  });
  await own.sign(signer);
  const relay = await fakeRelay([own.rawEvent() as never]);
  const ndk = new NDK({ signer, explicitRelayUrls: [relay.url] });
  await ndk.connect(2000);
  const asked: string[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    asked.push(`${init.method} ${url}`);
    if (init.method === 'HEAD') return new Response(null, { status: 200 });
    const hash = [
      ...new Uint8Array(
        await crypto.subtle.digest('SHA-256', init.body as Uint8Array<ArrayBuffer>)
      ),
    ]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return Response.json({ sha256: hash, url: `https://mine.example/${hash}.png` });
  }) as typeof globalThis.fetch;
  try {
    const file = new File([new Uint8Array([1, 2, 3])], 'bg.png', { type: 'image/png' });
    const up = await uploadToBlossom(ndk, file, undefined, { fetch });
    assert.equal(up.server, 'https://mine.example');
    assert.deepEqual(asked, [
      'HEAD https://mine.example/upload',
      'PUT https://mine.example/upload',
    ]);
  } finally {
    for (const r of ndk.pool.relays.values()) r.disconnect();
    await relay.close();
  }
  const editor = readFileSync(
    join(import.meta.dirname, '../src/components/Customization/LayoutEditor.tsx'),
    'utf8'
  );
  assert.match(editor, /uploadToBlossom\(ndk, file\)/);
});
