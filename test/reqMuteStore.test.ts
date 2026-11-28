// One shared mute-list read (src/lib/requests/muteStore.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { muteStore } from '../src/lib/requests/muteStore.ts';

function source() {
  const started: string[] = [];
  let stops = 0;
  const pushes = new Map<string, (l: Set<string>, at: number) => void>();
  return {
    started,
    stops: () => stops,
    push: (pk: string, l: string[], at: number) => pushes.get(pk)!(new Set(l), at),
    src: {
      start(pk: string, onList: (l: Set<string>, at: number) => void) {
        started.push(pk);
        pushes.set(pk, onList);
        return () => void stops++;
      },
    },
  };
}

test('three hooks on one account: one read, stopped with the last', () => {
  const s = source();
  const store = muteStore(s.src);
  const offs = [
    store.subscribe('me', () => {}),
    store.subscribe('me', () => {}),
    store.subscribe('me', () => {}),
  ];
  assert.deepEqual(s.started, ['me']);
  offs[0]();
  offs[1]();
  assert.equal(s.stops(), 0);
  offs[2]();
  assert.equal(s.stops(), 1);
  store.subscribe('me', () => {});
  assert.deepEqual(s.started, ['me', 'me']); // a later listener starts it again
});

test('every listener hears each newer list; an older copy never replaces it', () => {
  const s = source();
  const store = muteStore(s.src);
  let a = 0,
    b = 0;
  store.subscribe('me', () => a++);
  store.subscribe('me', () => b++);
  s.push('me', ['x', 'y'], 100);
  assert.deepEqual([...store.get('me')], ['x', 'y']);
  s.push('me', ['old'], 50);
  assert.deepEqual([...store.get('me')], ['x', 'y']);
  assert.equal(a, 1);
  assert.equal(b, 1);
  store.set('me', new Set(['x', 'y', 'z']), 200); // a block just published
  assert.equal(store.get('me').size, 3);
  assert.equal(a, 2);
});

test('a stable empty set before anything arrived (no re-render loop)', () => {
  const store = muteStore(source().src);
  assert.equal(store.get('nobody'), store.get('nobody'));
  assert.equal(store.get('nobody').size, 0);
});
