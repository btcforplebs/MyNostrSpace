// The NDK adapter (src/lib/relays/ndkPlumbing.ts) on a real, offline NDK: sockets are stubbed, nothing connects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import NDK, { NDKPrivateKeySigner, type NDKRelay } from '@nostr-dev-kit/ndk';
import { attachRelayPlumbing, signerRelays } from '../src/lib/relays/ndkPlumbing.ts';
import { fakeRelay } from './support/fakeRelay.ts';
import { RESUME_OVERLAP_S } from '../src/lib/relays/resume.ts';

type Stubbed = {
  sent: string[];
  connects: number;
  auths: { kind?: number; tags: string[][] }[];
  _status: number;
  send(m: string): void;
  connect(): Promise<void>;
  auth(e: { kind?: number; tags: string[][] }): Promise<void>;
  onMessage(ev: { data: string }): void;
};
const conn = (r: NDKRelay) => (r as unknown as { connectivity: Stubbed }).connectivity;

function setup(urls: string[]) {
  const ndk = new NDK({ explicitRelayUrls: urls });
  const downs: string[] = [];
  for (const r of ndk.pool.relays.values()) {
    const c = conn(r);
    c.sent = [];
    c.connects = 0;
    c.auths = [];
    c.send = (m) => void c.sent.push(m);
    c.connect = async () => void c.connects++;
    c.auth = async (e) => void c.auths.push(e);
    (r as unknown as { disconnect: () => void }).disconnect = () => void downs.push(r.url);
  }
  const listeners = new Map<string, () => void>();
  const win = {
    addEventListener: (t: string, f: () => void) => listeners.set(t, f),
    removeEventListener() {},
  };
  const plumbing = attachRelayPlumbing(ndk, {
    win: win as unknown as Window,
    doc: {
      visibilityState: 'visible',
      addEventListener() {},
      removeEventListener() {},
    } as unknown as Document,
  });
  const relay = (url: string) => ndk.pool.relays.get(url)!;
  return { ndk, plumbing, relay, downs, listeners };
}
const DAMUS = 'wss://relay.damus.io/';
const OTHER = 'wss://relay.example/';

test('damus: 30 requests a minute go out, the 31st is held and the relay goes quiet', () => {
  const { plumbing, relay, downs } = setup([DAMUS, OTHER]);
  const c = conn(relay(DAMUS));
  for (let i = 0; i < 30; i++) c.send(JSON.stringify(['REQ', `s${i}`, { kinds: [1] }]));
  c.send(JSON.stringify(['AUTH', {}])); // AUTH isn't a request
  assert.equal(c.sent.length, 31);
  c.send(JSON.stringify(['EVENT', { id: 'x' }]));
  assert.equal(c.sent.length, 31);
  assert.deepEqual(downs, [DAMUS]);
  assert.equal(plumbing.unavailable(DAMUS), true);
  // other hosts have no budget
  const o = conn(relay(OTHER));
  for (let i = 0; i < 100; i++) o.send(JSON.stringify(['REQ', `s${i}`, {}]));
  assert.equal(o.sent.length, 100);
  plumbing.stop();
});

test('dead hosts are refused by the connect gate; a signer relay never is', () => {
  const { ndk, plumbing } = setup([OTHER]);
  assert.equal(ndk.relayConnectionFilter!('wss://nos.lol'), false);
  assert.equal(ndk.relayConnectionFilter!('wss://relay.primal.net'), true);
  signerRelays.add('wss://nostr.mom');
  assert.equal(ndk.relayConnectionFilter!('wss://nostr.mom'), true);
  signerRelays.delete('wss://nostr.mom');
  plumbing.stop();
});

test('a failed connect cools the relay down; online ends it and connects again', async () => {
  const { plumbing, relay, listeners } = setup([OTHER]);
  const r = relay(OTHER);
  const c = conn(r);
  c._status = 1;
  await c.connect();
  assert.equal(c.connects, 1);
  r.emit('disconnect'); // closed before it ever opened
  await c.connect();
  assert.equal(c.connects, 1); // held: cooling down
  assert.equal(plumbing.unavailable(OTHER), true);
  listeners.get('online')!();
  assert.equal(plumbing.unavailable(OTHER), false);
  await new Promise((res) => setImmediate(res));
  assert.equal(c.connects, 2); // tried again at once
  plumbing.stop();
});

test('AUTH: the challenge alone signs nothing; auth-required signs once per connection', async () => {
  const { ndk, plumbing, relay } = setup([OTHER]);
  const signer = NDKPrivateKeySigner.generate();
  ndk.signer = signer;
  ndk.activeUser = await signer.user();
  const r = relay(OTHER);
  const c = conn(r);
  r.emit('connect');
  assert.equal(await ndk.relayAuthDefaultPolicy!(r, 'chal-1'), false);
  assert.equal(c.auths.length, 0);
  let authed = 0;
  r.on('authed', () => authed++);
  for (let i = 0; i < 3; i++)
    c.onMessage({ data: JSON.stringify(['CLOSED', `s${i}`, 'auth-required: dms']) });
  await new Promise((res) => setTimeout(res, 50));
  assert.equal(c.auths.length, 1);
  assert.equal(c.auths[0].kind, 22242);
  assert.deepEqual(c.auths[0].tags, [
    ['relay', OTHER],
    ['challenge', 'chal-1'],
  ]);
  assert.equal(r.status, 8);
  assert.equal(authed, 1);
  // a reconnect may AUTH again
  r.emit('connect');
  await ndk.relayAuthDefaultPolicy!(r, 'chal-2');
  c.onMessage({ data: JSON.stringify(['OK', 'e1', false, 'auth-required: write']) });
  await new Promise((res) => setTimeout(res, 50));
  assert.equal(c.auths.length, 2);
  plumbing.stop();
});

test('resume: a live subscription is sent again after a reconnect, from when the relay dropped', () => {
  const { plumbing, relay } = setup([OTHER]);
  const r = relay(OTHER);
  const live = { subscription: { closeOnEose: false }, filters: [{ kinds: [1], limit: 20 }] };
  const once = { subscription: { closeOnEose: true }, filters: [{ kinds: [0] }] };
  const rs = {
    status: 3,
    items: new Map([
      ['a', live],
      ['b', once],
    ]),
    _subId: 'old',
    ran: 0,
    execute() {
      this.ran++;
    },
  };
  // waiting for the relay (NDK runs it on ready itself): not re-sent by the resume
  const idle = {
    status: 2,
    items: new Map([['c', { subscription: { closeOnEose: false }, filters: [{ kinds: [7] }] }]]),
    ran: 0,
    execute() {
      this.ran++;
    },
  };
  (r as unknown as { subs: { subscriptions: Map<string, unknown[]> } }).subs.subscriptions.set(
    'fp',
    [rs, idle]
  );
  const before = Math.floor(Date.now() / 1000);
  r.emit('disconnect'); // was connected: a drop
  r.emit('connect');
  r.emit('ready');
  assert.equal(rs.ran, 1);
  assert.equal(rs.status, 1);
  assert.equal(rs._subId, undefined);
  assert.equal(idle.ran, 0);
  const since = (live.filters[0] as { since?: number }).since!;
  assert.ok(since >= before - RESUME_OVERLAP_S && since <= before - RESUME_OVERLAP_S + 2);
  assert.equal((once.filters[0] as { since?: number }).since, undefined);
  // a ready without a drop resumes nothing
  r.emit('ready');
  assert.equal(rs.ran, 1);
  plumbing.stop();
});

test('a request nobody reads any more is closed even at a relay that never sends EOSE', async () => {
  const server = await fakeRelay([], 'silent');
  const ndk = new NDK({ explicitRelayUrls: [server.url], enableOutboxModel: false });
  const plumbing = attachRelayPlumbing(ndk);
  const of = (type: string) => server.received.filter((m) => m[0] === type).map((m) => m[1]);
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(ok());
  };
  try {
    await ndk.connect(2000);
    const filter = { kinds: [1], authors: ['a'.repeat(64)] };
    const open = () => ndk.subscribe(filter, { closeOnEose: false, groupableDelay: 60 });
    // Two readers share one request: it stays until the second has stopped too.
    const [one, two] = [open(), open()];
    await until(() => of('REQ').length === 1);
    one.stop();
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(of('CLOSE'), []);
    two.stop();
    await until(() => of('CLOSE').length === 1);
    assert.deepEqual(of('CLOSE'), of('REQ'));
    // Stopped before it was ever sent: nothing goes out, and the next one works.
    const early = open();
    await new Promise((r) => setTimeout(r, 15));
    early.stop();
    const three = open();
    await until(() => of('REQ').length === 2);
    three.stop();
    await until(() => of('CLOSE').length === 2);
    assert.deepEqual(of('CLOSE'), of('REQ'));
  } finally {
    plumbing.stop();
    for (const r of ndk.pool.relays.values()) r.disconnect();
    await server.close();
  }
});

test('a request whose reader left before it was sent never goes out, whatever ended just before', async () => {
  const server = await fakeRelay([], 'silent');
  const ndk = new NDK({ explicitRelayUrls: [server.url], enableOutboxModel: false });
  const plumbing = attachRelayPlumbing(ndk);
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  try {
    await ndk.connect(2000);
    const relay = [...ndk.pool.relays.values()][0];
    const sent: string[] = [];
    const c = conn(relay);
    const send = c.send;
    c.send = (m) => (sent.push(m), send(m));
    const open = (a: string, groupableDelay: number) =>
      ndk.subscribe({ kinds: [1], authors: [a.repeat(64)] }, { closeOnEose: true, groupableDelay });
    open('a', 5);
    await wait(60);
    // The next two gather while the first ends: NDK forgot the gathering request when it cleaned up the first, so a
    // later reader got a request of its own, and one whose reader had left still went out, empty.
    const left = open('b', 300);
    await wait(30);
    server.push(['EOSE', JSON.parse(sent[0])[1]]);
    await wait(60);
    const joined = open('c', 300);
    await wait(30);
    left.stop();
    joined.stop();
    await wait(350);
    assert.deepEqual(
      sent.filter((m) => m.startsWith('["REQ"')).map((m) => JSON.parse(m)[2].authors[0][0]),
      ['a']
    );
  } finally {
    plumbing.stop();
    for (const r of ndk.pool.relays.values()) r.disconnect();
    await server.close();
  }
});
