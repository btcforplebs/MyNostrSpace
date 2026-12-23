// One relay config: no relay sets scattered through the code, dead hosts never connected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  RELAY_CONFIG,
  filterRelays,
  isDeadRelay,
  relayAddress,
  ALL_INITIAL_RELAYS,
  APP_RELAYS,
} from '../src/utils/relay.ts';

const ROOT = join(import.meta.dirname, '..');
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
/** Places a wss:// literal may stay: the config itself, comments/hints about the scheme, and Phase 0's frozen guard. */
const ALLOWED = new Map([
  ['src/config/relays.json', Infinity],
  ['src/utils/relay.ts', 5], // the comment saying so, the ws:// on-https check, the scheme added to a typed address
  ['src/utils/listSafety.ts', 1], // INDEX_RELAY, Phase 0 guard (left untouched)
  ['src/components/Settings/SettingsPage.tsx', 2], // placeholder and hint for a typed address
  ['src/components/Relays/RelaysPage.tsx', 1], // placeholder for a typed relay address
  ['src/lib/paper/relayUrl.ts', 1], // the scheme added to a bare host typed on the Relays page
]);

test('no relay URL literals outside the config (src + server.js)', () => {
  const files = [...walk(join(ROOT, 'src')), join(ROOT, 'server.js')];
  const found: string[] = [];
  for (const f of files) {
    if (!/\.(ts|tsx|js|json)$/.test(f)) continue;
    const rel = relative(ROOT, f);
    const n = (readFileSync(f, 'utf8').match(/wss?:\/\//g) ?? []).length;
    if (n > (ALLOWED.get(rel) ?? 0)) found.push(`${rel}: ${n}`);
  }
  assert.deepEqual(found, []);
});

test('the scan can fail: a literal in a component is caught', () => {
  const sample = "const RELAYS = ['wss://relay.damus.io'];";
  assert.equal((sample.match(/wss?:\/\//g) ?? []).length, 1);
});

test('dead hosts are refused and listed nowhere', () => {
  for (const h of RELAY_CONFIG.deadHosts) assert.equal(isDeadRelay(`wss://${h}`), true);
  assert.equal(isDeadRelay('wss://relay.primal.net'), false);
  assert.deepEqual(filterRelays(['wss://nos.lol', 'wss://nostr.mom/', 'wss://relay.primal.net']), [
    'wss://relay.primal.net',
  ]);
  const listed = Object.values(RELAY_CONFIG)
    .flat()
    .filter((v): v is string => typeof v === 'string');
  assert.deepEqual(
    listed.filter((u) => u.startsWith('ws') && isDeadRelay(u)),
    []
  );
  assert.deepEqual(ALL_INITIAL_RELAYS.filter(isDeadRelay), []);
});

test('the outbox pool is more than purplepag.es', () => {
  assert.ok(APP_RELAYS.OUTBOX.length >= 2);
  assert.ok(APP_RELAYS.OUTBOX.includes('wss://purplepag.es'));
});

test('search has a spare relay, and none of its relays join the feeds', () => {
  assert.ok(new Set(APP_RELAYS.SEARCH.map((u) => new URL(u).hostname)).size >= 2);
  assert.deepEqual(
    ALL_INITIAL_RELAYS.filter((u) => APP_RELAYS.SEARCH.includes(u)),
    []
  );
});

test('no relay set is left with only dead relays, and a saved list drops antiprimal.net', () => {
  for (const set of [APP_RELAYS.STATS, APP_RELAYS.COUNT, APP_RELAYS.FOLLOWER_COUNT])
    assert.ok(set.filter((u) => !isDeadRelay(u)).length >= 2);
  assert.deepEqual(filterRelays(['wss://antiprimal.net', 'wss://relay.primal.net']), [
    'wss://relay.primal.net',
  ]);
});

test('relays that never answer are gone, from saved lists too (they held every live page up for 5 s)', () => {
  const dead = ['wss://relay.satellite.earth', 'wss://nostr-pub.wellorder.net'];
  assert.deepEqual(filterRelays(dead), []);
  assert.deepEqual(
    ALL_INITIAL_RELAYS.filter((u) => dead.includes(u)),
    []
  );
  assert.ok(APP_RELAYS.MEDIA.length >= 1);
});

test('server.js and the app read the same file', () => {
  const server = readFileSync(join(ROOT, 'server.js'), 'utf8');
  assert.match(server, /relays\.json/);
  assert.match(server, /RELAY_CONFIG\.serverPreview/);
  const docker = readFileSync(join(ROOT, 'Dockerfile'), 'utf8');
  assert.match(docker, /src\/config\/relays\.json/);
});

test('Settings adds only what is a relay address', () => {
  for (const ok of [
    'wss://relay.example.com',
    'wss://relay.example.com/inbox?x=1',
    'ws://192.168.1.5:7777',
    'ws://[fd00::1]:7777',
    'wss://my_box.local',
  ])
    assert.equal(relayAddress(` ${ok} `), ok);
  assert.equal(relayAddress('relay.example.com'), 'wss://relay.example.com');
  for (const bad of [
    'wss://not a url!!',
    'wss://foo!!',
    'not a url',
    '',
    'wss://',
    'https://relay.example.com',
    'wss://a@b.com',
  ])
    assert.equal(relayAddress(bad), null, bad);
});
