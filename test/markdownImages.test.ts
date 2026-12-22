// Markdown images in blog bodies (src/lib/content/markdownImages.ts). Articles come from strangers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fencedLines, markdownImageParts } from '../src/lib/content/markdownImages.ts';

const IMG = 'https://x.example/pic.png';
const text = (t: string) => ({ type: 'text', text: t });
const image = (src: string, alt = '') => ({ type: 'image', src, alt });

test('images become images, the words around them stay, in order', () => {
  assert.deepEqual(markdownImageParts(`![Find the hidden message](${IMG})`), [
    image(IMG, 'Find the hidden message'),
  ]);
  assert.deepEqual(markdownImageParts(`one ![a](${IMG}) two ![](${IMG}?b)`), [
    text('one '),
    image(IMG, 'a'),
    text(' two '),
    image(`${IMG}?b`),
  ]);
});

test('titles, angle brackets, brackets in the address, and http', () => {
  assert.deepEqual(markdownImageParts(`![a](${IMG} "My title")`), [image(IMG, 'a')]);
  assert.deepEqual(markdownImageParts(`![a](<${IMG}>)`), [image(IMG, 'a')]);
  const wiki = 'https://x.example/Bee_(insect).jpg';
  assert.deepEqual(markdownImageParts(`![a](${wiki}) end`), [image(wiki, 'a'), text(' end')]);
  assert.deepEqual(markdownImageParts('![a](http://x.example/p.gif)'), [
    image('http://x.example/p.gif', 'a'),
  ]);
});

test('a linked image keeps its link, when that is http(s)', () => {
  assert.deepEqual(markdownImageParts(`[![a](${IMG})](https://x.example/page)`), [
    { type: 'image', src: IMG, alt: 'a', href: 'https://x.example/page' },
  ]);
  const bad = markdownImageParts(`[![a](${IMG})](javascript:alert(1))`);
  assert.ok(bad.every((p) => p.type === 'text' || !p.href));
});

test('anything but http(s) stays text', () => {
  for (const line of [
    '![x](javascript:alert(1))',
    '![x](data:image/svg+xml;base64,PHN2Zz4=)',
    '![x](//x.example/a.png)',
    '![x](/logo.png)',
    '![x](file:///etc/passwd)',
    '![x](https://)',
    '![x](blob:https://x.example/1)',
    '<img src="https://x.example/a.png" onerror="alert(1)">',
    'plain words',
    '',
  ])
    assert.deepEqual(markdownImageParts(line), [text(line)], line);
});

test('HTML in the alt text is only ever a string', () => {
  assert.deepEqual(markdownImageParts(`![<script>alert(1)</script>](${IMG})`), [
    image(IMG, '<script>alert(1)</script>'),
  ]);
});

test('code examples are left alone', () => {
  const inline = `write \`![a](${IMG})\` like this`;
  assert.deepEqual(markdownImageParts(inline), [text(inline)]);
  assert.deepEqual(fencedLines(['a', '```md', 'b', '```', 'c', '~~~', '```', '~~~', 'd']), [
    false,
    true,
    true,
    true,
    false,
    true,
    true,
    true,
    false,
  ]);
});

test('a hostile article does not hang the page', () => {
  const t0 = performance.now();
  for (const evil of [
    '!['.repeat(50_000),
    '![a](https://' + '(a'.repeat(50_000),
    '[![a](https://x.example/'.repeat(5_000),
    `![a](${IMG} "`.repeat(5_000),
    '![a](' + ' '.repeat(100_000),
  ])
    markdownImageParts(evil);
  assert.ok(performance.now() - t0 < 3000);
});

test('no raw HTML: the renderer and the blog page never set innerHTML', () => {
  for (const f of ['Shared/RichTextRenderer.tsx', 'Blog/BlogPage.tsx'])
    assert.doesNotMatch(
      readFileSync(join(import.meta.dirname, '../src/components', f), 'utf8'),
      /dangerouslySetInnerHTML|innerHTML/
    );
});
