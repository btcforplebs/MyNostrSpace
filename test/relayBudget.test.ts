// Per-host request budget (src/lib/relays/budget.ts): damus bans heavy addresses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relayBudget } from '../src/lib/relays/budget.ts';
import { RELAY_CONFIG } from '../src/utils/relay.ts';

const DAMUS = 'wss://relay.damus.io';
const store = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
};
const T0 = Date.parse('2026-11-28T10:00:00Z');

test('damus has a budget in the one relay config', () => {
  assert.deepEqual(RELAY_CONFIG.budgets['relay.damus.io'], { perMinute: 30, perDay: 1000 });
});

test('per-minute cap, refilled when the minute turns over', () => {
  let now = T0;
  const b = relayBudget({
    budgets: { 'relay.damus.io': { perMinute: 3, perDay: 100 } },
    storage: store(),
    now: () => now,
  });
  assert.equal(b.take(DAMUS), true);
  assert.equal(b.take(DAMUS), true);
  assert.equal(b.take(DAMUS), true);
  assert.equal(b.take(DAMUS), false);
  assert.equal(b.openAt(DAMUS), T0 + 60_000);
  now = T0 + 60_000;
  assert.equal(b.openAt(DAMUS), 0);
  assert.equal(b.take(DAMUS), true);
});

test('per-day cap holds across minutes, opens at the next UTC day', () => {
  let now = T0;
  const b = relayBudget({
    budgets: { 'relay.damus.io': { perMinute: 100, perDay: 2 } },
    storage: store(),
    now: () => now,
  });
  assert.equal(b.take(DAMUS), true);
  now += 120_000;
  assert.equal(b.take(DAMUS), true);
  now += 120_000;
  assert.equal(b.take(DAMUS), false);
  assert.equal(b.openAt(DAMUS), Date.parse('2026-11-29T00:00:00Z'));
  now = Date.parse('2026-11-29T00:00:01Z');
  assert.equal(b.take(DAMUS), true);
});

test('takeMany is all or nothing', () => {
  const b = relayBudget({
    budgets: { 'relay.damus.io': { perMinute: 5, perDay: 100 } },
    storage: store(),
    now: () => T0,
  });
  assert.equal(b.takeMany(DAMUS, 4), true);
  assert.equal(b.takeMany(DAMUS, 2), false);
  assert.deepEqual(b.left(DAMUS), { day: 96, minute: 1 });
});

test('hosts without a budget are never limited', () => {
  const b = relayBudget({
    budgets: { 'relay.damus.io': { perMinute: 1, perDay: 1 } },
    storage: store(),
    now: () => T0,
  });
  for (let i = 0; i < 100; i++) assert.equal(b.take('wss://relay.primal.net'), true);
  assert.equal(b.left('wss://relay.primal.net'), null);
});

test('every tab shares one budget through storage; a refusing storage still counts in memory', () => {
  const s = store();
  const budgets = { 'relay.damus.io': { perMinute: 2, perDay: 100 } };
  const a = relayBudget({ budgets, storage: s, now: () => T0 });
  const b = relayBudget({ budgets, storage: s, now: () => T0 });
  assert.equal(a.take(DAMUS), true);
  assert.equal(b.take(DAMUS), true);
  assert.equal(a.take(DAMUS), false);
  const broken = {
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('quota');
    },
  };
  const c = relayBudget({ budgets, storage: broken, now: () => T0 });
  assert.equal(c.take(DAMUS), true);
  assert.equal(c.take(DAMUS), true);
  assert.equal(c.take(DAMUS), false);
});
