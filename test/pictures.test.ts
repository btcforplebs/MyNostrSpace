// Pictures that fail to load (src/lib/media/pictures.ts): the fallback is tried once, never in a loop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fallbackOnce, webPicture } from '../src/lib/media/pictures.ts';

/** An <img> whose every address in `broken` fails at once, as the browser would report it. */
function image(src: string, broken: string[], onError: (e: { currentTarget: never }) => void) {
  const asked: string[] = [];
  let loaded = () => {};
  const img = {
    baseURI: 'https://site.example/badges',
    style: { visibility: '' },
    addEventListener: (_: string, fn: () => void) => (loaded = fn),
    current: '',
    get src() {
      return this.current;
    },
    set src(v: string) {
      this.current = new URL(v, this.baseURI).href;
      asked.push(this.current);
      if (asked.length > 20) throw new Error('loop');
      if (broken.includes(this.current)) onError({ currentTarget: img as never });
      else loaded();
    },
  };
  img.src = src;
  return { img, asked };
}
const A = 'https://x.example/a.png';
const B = 'https://x.example/b.png';

test('the fallback is tried once; when it fails too the picture is hidden, not asked again', () => {
  const both = image(A, [A, B], fallbackOnce(B));
  assert.deepEqual(both.asked, [A, B]);
  assert.equal(both.img.style.visibility, 'hidden');
  const same = image(A, [A], fallbackOnce(A)); // a badge whose thumb is its image
  assert.deepEqual(same.asked, [A]);
  const works = image(A, [A], fallbackOnce(B));
  assert.deepEqual(works.asked, [A, B]);
  assert.equal(works.img.style.visibility, '');
});

test('no fallback, a relative one and a broken address; a later picture shows again', () => {
  assert.deepEqual(image(A, [A], fallbackOnce()).asked, [A]);
  assert.deepEqual(image(A, [A], fallbackOnce('https://')).asked, [A]);
  const local = 'https://site.example/none.png';
  assert.deepEqual(image(A, [A, local], fallbackOnce('/none.png')).asked, [A, local]);
  const { img } = image(A, [A], fallbackOnce());
  img.src = B;
  assert.equal(img.style.visibility, '');
});

test('only http(s) pictures on public hosts are loaded', () => {
  assert.equal(webPicture(` ${A} `), A);
  assert.equal(webPicture('http://x.example/a.png'), 'http://x.example/a.png');
  for (const bad of [
    'http://localhost:3000/a.png',
    'http://127.0.0.1/a.png',
    'file:///Users/me/a.png',
    'data:image/svg+xml,x',
    'javascript:alert(1)',
    'a.png',
    '',
    undefined,
  ])
    assert.equal(webPicture(bad), undefined, String(bad));
});

test('no component sets a fallback picture by hand', () => {
  const dir = join(import.meta.dirname, '../src/components');
  const byHand = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.tsx'))
    .filter((f) =>
      /onError=\{\(\w*\)\s*=>[^}]{0,120}\.src\s*=/.test(readFileSync(join(dir, f), 'utf8'))
    );
  assert.deepEqual(byHand, []);
});
