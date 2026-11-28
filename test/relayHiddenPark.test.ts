// Hidden-tab parking (src/lib/relays/hiddenPark.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hiddenParking,
  HIDDEN_PARK_MS,
  PARK_AGAIN_MS,
  type ParkRelay,
} from '../src/lib/relays/hiddenPark.ts';

function world() {
  let now = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let id = 0;
  const log: string[] = [];
  const state = new Map<string, { up: boolean; inFlight: boolean; used: number }>();
  const add = (url: string, o: Partial<{ up: boolean; inFlight: boolean; used: number }> = {}) =>
    state.set(url, { up: true, inFlight: false, used: 0, ...o });
  let hidden = false;
  const relay = (url: string): ParkRelay => ({
    url,
    connected: () => state.get(url)!.up,
    inFlight: () => state.get(url)!.inFlight,
    disconnect: () => {
      state.get(url)!.up = false;
      log.push(`down ${url}`);
    },
    connect: () => {
      state.get(url)!.up = true;
      log.push(`up ${url}`);
    },
  });
  const signer = new Set<string>();
  const p = hiddenParking(
    {
      relays: () => [...state.keys()].map(relay),
      isHidden: () => hidden,
      lastUsed: (url) => state.get(url)!.used,
      isSignerRelay: (url) => signer.has(url),
    },
    {
      setTimer: (fn, ms) => {
        timers.set(++id, { at: now + ms, fn });
        return id as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer: (t) => void timers.delete(t as unknown as number),
      now: () => now,
    }
  );
  return {
    p,
    add,
    log,
    state,
    signer,
    hide() {
      hidden = true;
      p.changed();
    },
    show() {
      hidden = false;
      p.changed();
    },
    run(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
    get now() {
      return now;
    },
  };
}

test('nothing is parked before 2 minutes hidden; then every quiet relay is', () => {
  const w = world();
  w.add('wss://a');
  w.add('wss://b');
  w.hide();
  w.run(HIDDEN_PARK_MS - 1);
  assert.deepEqual(w.log, []);
  w.run(1);
  assert.deepEqual(w.log.sort(), ['down wss://a', 'down wss://b']);
  assert.deepEqual([...w.p.parked].sort(), ['wss://a', 'wss://b']);
});

test('coming back reconnects every parked relay', () => {
  const w = world();
  w.add('wss://a');
  w.hide();
  w.run(HIDDEN_PARK_MS);
  w.show();
  assert.deepEqual(w.log, ['down wss://a', 'up wss://a']);
  assert.equal(w.p.parked.size, 0);
});

test('shown again before 2 minutes: nothing is touched', () => {
  const w = world();
  w.add('wss://a');
  w.hide();
  w.run(HIDDEN_PARK_MS / 2);
  w.show();
  w.run(HIDDEN_PARK_MS * 2);
  assert.deepEqual(w.log, []);
});

test('a relay used recently, or with a publish in flight, waits until it is quiet', () => {
  const w = world();
  w.add('wss://busy', { inFlight: true });
  w.add('wss://recent');
  w.hide();
  w.state.get('wss://recent')!.used = HIDDEN_PARK_MS - 1000; // used 1 s before the pass
  w.run(HIDDEN_PARK_MS);
  assert.deepEqual(w.log, []);
  w.state.get('wss://busy')!.inFlight = false;
  w.run(PARK_AGAIN_MS);
  assert.deepEqual(w.log.sort(), ['down wss://busy', 'down wss://recent']);
});

test("a signer's relay is never parked", () => {
  const w = world();
  w.add('wss://bunker');
  w.signer.add('wss://bunker');
  w.hide();
  w.run(HIDDEN_PARK_MS * 3);
  assert.deepEqual(w.log, []);
});

test('a one-shot ask while hidden reconnects that relay, which is parked again once quiet', () => {
  const w = world();
  w.add('wss://a');
  w.add('wss://b');
  w.hide();
  w.run(HIDDEN_PARK_MS);
  w.log.length = 0;
  w.p.used('wss://a');
  assert.deepEqual(w.log, ['up wss://a']);
  w.state.get('wss://a')!.used = w.now;
  w.run(PARK_AGAIN_MS);
  assert.deepEqual(w.log, ['up wss://a', 'down wss://a']);
  assert.equal(w.state.get('wss://b')!.up, false); // b was never needed
});
