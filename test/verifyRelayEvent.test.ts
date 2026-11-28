// Fast signature checks with a seen-id cache, and the id always recomputed (src/lib/verify/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalizeEvent, generateSecretKey, type Event } from 'nostr-tools/pure';
import NDK, { type NDKEvent } from '@nostr-dev-kit/ndk';
import {
  forgetVerified,
  loadWasmVerifier,
  verifyCounts,
  verifyRelayEvent,
} from '../src/lib/verify/verifyRelayEvent.ts';
import { installEventVerifier } from '../src/lib/verify/ndkVerify.ts';

const sk = generateSecretKey();
const sign = (content: string, tags: string[][] = []) =>
  ({ ...finalizeEvent({ kind: 1, created_at: 1_800_000_000, tags, content }, sk) }) as Event;
const fresh = (e: Event) => ({ ...e, tags: e.tags.map((t) => [...t]) });

for (const mode of ['js', 'wasm'] as const) {
  test(`${mode}: a real event passes; other content, a borrowed id or a bad sig do not`, async () => {
    if (mode === 'wasm') assert.equal(await loadWasmVerifier(), true);
    forgetVerified();
    const a = sign('hello');
    const b = sign('other');
    assert.equal(verifyRelayEvent(fresh(a)), true);
    assert.equal(verifyRelayEvent({ ...fresh(a), content: 'changed' }), false); // known id, other content
    assert.equal(verifyRelayEvent({ ...fresh(b), id: a.id }), false); // a real sig under another event's id
    assert.equal(verifyRelayEvent({ ...fresh(a), sig: b.sig }), false);
    assert.equal(verifyRelayEvent({ ...fresh(a), sig: [a.sig] as unknown as string }), false);
    assert.equal(verifyRelayEvent({ ...fresh(a), id: a.id.slice(0, 60) }), false);
  });
}

test('a valid event too big for the wasm heap still passes (wasm says no, JS is asked)', async () => {
  assert.equal(await loadWasmVerifier(), true);
  forgetVerified();
  const huge = sign('x'.repeat(1_100_000));
  assert.equal(verifyRelayEvent(fresh(huge)), true);
  assert.equal(verifyRelayEvent({ ...fresh(huge), content: 'y'.repeat(1_100_000) }), false);
});

test('a repeat of a checked event skips only the signature step; a large one is always checked in full', () => {
  forgetVerified();
  const a = sign('small');
  verifyCounts.full = verifyCounts.repeat = 0;
  assert.equal(verifyRelayEvent(fresh(a)), true);
  assert.equal(verifyRelayEvent(fresh(a)), true);
  assert.deepEqual(verifyCounts, { full: 1, repeat: 1 });
  // the repeat path still hashes: altered tags under the remembered id fail in full
  assert.equal(verifyRelayEvent({ ...fresh(a), tags: [['t', 'x']] }), false);
  assert.equal(verifyCounts.full, 2);
  const big = sign(
    'x',
    Array.from({ length: 60 }, (_, i) => ['p', String(i)])
  );
  verifyCounts.full = verifyCounts.repeat = 0;
  verifyRelayEvent(fresh(big));
  verifyRelayEvent(fresh(big));
  assert.deepEqual(verifyCounts, { full: 2, repeat: 0 });
});

test("NDK's events go through it: a copy under a borrowed id is dropped and can't hide the real one", () => {
  const ndk = new NDK();
  const got: Array<{ id: string; content: string; verified?: boolean }> = [];
  const manager = (
    ndk as unknown as {
      subManager: { dispatchEvent: (e: unknown, r?: unknown, o?: boolean) => void };
    }
  ).subManager;
  manager.dispatchEvent = (e: unknown) => {
    const ev = e as NDKEvent & { signatureVerified?: boolean };
    got.push({ id: ev.id, content: ev.content, verified: ev.signatureVerified });
  };
  assert.equal(installEventVerifier(ndk), true);
  const a = sign('ndk real');
  const b = sign('ndk other');
  const relay = { url: 'wss://r.example/' };
  manager.dispatchEvent({ ...fresh(b), id: a.id }, relay); // forged: b's content and sig under a's id
  manager.dispatchEvent(fresh(a), relay);
  manager.dispatchEvent(fresh(a), undefined); // from the cache: passed through unchecked, as before
  assert.deepEqual(
    got.map((g) => [g.content, g.verified]),
    [
      ['ndk real', true],
      ['ndk real', undefined],
    ]
  );
});
