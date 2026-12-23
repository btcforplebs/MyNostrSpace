// A signer that never answers (src/lib/content/signWithin.ts): the wait ends, and trying again can't post twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import NDK, { NDKEvent, NDKPrivateKeySigner, type NostrEvent } from '@nostr-dev-kit/ndk';
import { signWithin } from '../src/lib/content/signWithin.ts';
import { StatusPoster, postFailure } from '../src/lib/content/statusPost.ts';

/** A signer whose answers are held until `answer()`. */
class HeldSigner extends NDKPrivateKeySigner {
  held: (() => void)[] = [];
  hold = true;
  asked: NostrEvent[] = [];
  override async sign(event: NostrEvent) {
    this.asked.push({ ...event });
    if (this.hold) await new Promise<void>((r) => this.held.push(r));
    return super.sign(event);
  }
  answer = () => this.held.splice(0).forEach((r) => r());
}
const setup = async () => {
  const signer = new HeldSigner(NDKPrivateKeySigner.generate().privateKey);
  const ndk = new NDK({ explicitRelayUrls: [], signer });
  ndk.activeUser = await signer.user();
  return { signer, ndk };
};
const tick = () => new Promise((r) => setTimeout(r, 20));

test('a status whose signer never answers fails, and the retry is the very same note', async (t) => {
  const { signer, ndk } = await setup();
  const published: string[] = [];
  t.mock.method(NDKEvent.prototype, 'publish', async function (this: NDKEvent) {
    published.push(this.id);
    return new Set();
  });
  const poster = new StatusPoster(30);
  const error = await poster.post(ndk, 'hi', 'Happy').catch((e) => e);
  assert.match(postFailure(error), /your signer didn't answer/);
  assert.match(postFailure(error), /Your text is still here/);
  await new Promise((r) => setTimeout(r, 1100)); // the clock moves on: a note made anew would get another id
  signer.hold = false;
  assert.equal(await poster.post(ndk, 'hi', 'Happy'), true);
  signer.answer(); // the first request is approved after all
  await tick();
  assert.equal(published.length, 1);
  assert.equal(signer.asked.length, 2);
  assert.equal(signer.asked[0].id, signer.asked[1].id);
});

test('an answer that comes late sends nothing by itself, and the retry uses it', async (t) => {
  const { signer, ndk } = await setup();
  let published = 0;
  t.mock.method(NDKEvent.prototype, 'publish', async () => {
    published++;
    return new Set();
  });
  const poster = new StatusPoster(30);
  await assert.rejects(poster.post(ndk, 'hi', 'None'));
  signer.answer();
  await tick();
  assert.equal(published, 0);
  assert.equal(await poster.post(ndk, 'hi', 'None'), true);
  assert.equal(signer.asked.length, 1);
  assert.equal(published, 1);
});

test('a signer saying no is passed on at once', async () => {
  const { signer, ndk } = await setup();
  signer.sign = async () => {
    throw new Error('User rejected');
  };
  const event = new NDKEvent(ndk, { kind: 1, content: 'x', tags: [], created_at: 1, pubkey: '' });
  await assert.rejects(signWithin(event, 5000), /User rejected/);
});

test('every "Posting..." button waits for the signer only so long', () => {
  for (const file of ['Shared/FeedItem', 'Shared/InteractionBar', 'Profile/CommentWall']) {
    const src = readFileSync(join(import.meta.dirname, `../src/components/${file}.tsx`), 'utf8');
    assert.match(src, /await signWithin\(/, file);
  }
});
