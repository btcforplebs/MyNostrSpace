// The one queue for relays strangers name (src/lib/relays/strangerQueue.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StrangerQueue } from '../src/lib/relays/strangerQueue.ts';

const tick = () => new Promise((r) => setTimeout(r, 0));
/** Relays that open when a lookup starts and close when it is released; `others`: open for the reader. */
function relays(others: string[] = []) {
  const open = new Set(others);
  const seen = { peak: 0 };
  return {
    open,
    seen,
    ops: {
      open: () => open.size,
      isOpen: (u: string) => open.has(u),
      release: (u: string) => void open.delete(u),
    },
    use(urls: string[]) {
      for (const u of urls) open.add(u);
      seen.peak = Math.max(seen.peak, open.size);
    },
  };
}

test('60 lookups on relays of their own never have more than the cap open, and all get their turn', async () => {
  const r = relays();
  const queue = new StrangerQueue(r.ops, 6, 16);
  let running = 0;
  let most = 0;
  const answers = await Promise.all(
    Array.from({ length: 60 }, (_, i) => {
      const urls = [0, 1, 2, 3].map((j) => `wss://h${i}x${j}`);
      return queue.run(urls, new AbortController().signal, async () => {
        r.use(urls);
        most = Math.max(most, ++running);
        await tick();
        running--;
        return i;
      });
    })
  );
  assert.deepEqual(
    answers,
    Array.from({ length: 60 }, (_, i) => i)
  );
  assert.equal(r.seen.peak, 16);
  assert.equal(most, 4);
  assert.equal(r.open.size, 0);
});

test('lookups on one shared relay run side by side, and it closes after the last', async () => {
  const r = relays();
  const queue = new StrangerQueue(r.ops, 6, 1);
  const ends: (() => void)[] = [];
  const all = [1, 2, 3].map(() =>
    queue.run(['wss://a'], new AbortController().signal, () => {
      r.use(['wss://a']);
      return new Promise<number>((end) => ends.push(() => end(1)));
    })
  );
  await tick();
  assert.equal(ends.length, 3);
  ends[0]();
  await all[0];
  assert.equal(r.open.size, 1);
  ends[1]();
  ends[2]();
  await Promise.all(all);
  assert.equal(r.open.size, 0);
});

test("quotes give way to the reader's own relays, one at a time, and a failed one frees its place", async () => {
  const r = relays(Array.from({ length: 20 }, (_, i) => `wss://reader${i}`));
  const queue = new StrangerQueue(r.ops, 6, 16);
  const order: string[] = [];
  const ask = (name: string, fail = false) =>
    queue.run([`wss://${name}`], new AbortController().signal, async () => {
      order.push(`${name} starts`);
      await tick();
      order.push(`${name} ends`);
      if (fail) throw new Error('no');
      return name;
    });
  assert.deepEqual(await Promise.all([ask('a', true), ask('b')]), [null, 'b']);
  assert.deepEqual(order, ['a starts', 'a ends', 'b starts', 'b ends']);
});

test('a lookup whose note left the screen is dropped from the queue without running', async () => {
  const queue = new StrangerQueue(relays().ops, 1, 16);
  let end = () => {};
  const first = queue.run(['wss://a'], new AbortController().signal, () => {
    return new Promise<number>((r) => (end = () => r(1)));
  });
  const gone = new AbortController();
  let ran = false;
  const second = queue.run(['wss://b'], gone.signal, async () => (ran = true));
  const third = queue.run(['wss://c'], new AbortController().signal, async () => 3);
  gone.abort();
  assert.equal(await second, null);
  end();
  assert.deepEqual([await first, await third, ran], [1, 3, false]);
});
