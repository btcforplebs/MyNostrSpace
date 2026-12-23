// Recipes are markdown from strangers (src/lib/content/markdownText.ts): shown once, readable, and never as HTML.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inlineParts, markdownBlock, plainExcerpt } from '../src/lib/content/markdownText.ts';

const src = (p: string) => readFileSync(join(import.meta.dirname, '../src/components', p), 'utf8');
const text = (t: string) => ({ type: 'text', text: t });

test('headings, list items and rules; everything else is text', () => {
  assert.deepEqual(markdownBlock('## Ingredients ##'), {
    type: 'heading',
    level: 2,
    text: 'Ingredients',
  });
  assert.deepEqual(markdownBlock('- 2 eggs'), { type: 'item', text: '2 eggs' });
  assert.deepEqual(markdownBlock('  * salt'), { type: 'item', text: 'salt' });
  assert.deepEqual(markdownBlock('---'), { type: 'rule' });
  assert.deepEqual(markdownBlock('* * *'), { type: 'rule' });
  for (const line of ['#nostr tag', '1. Mix', '-5 degrees', '**Bold** start', ''])
    assert.deepEqual(markdownBlock(line), text(line));
});

test('bold and http(s) links; anything else stays the text it was', () => {
  assert.deepEqual(inlineParts('Mix **the eggs** at [this page](https://x.example/a) now'), [
    text('Mix '),
    { type: 'bold', text: 'the eggs' },
    text(' at '),
    { type: 'link', text: 'this page', href: 'https://x.example/a' },
    text(' now'),
  ]);
  for (const line of [
    '[x](javascript:alert(1))',
    '[x](data:text/html,<b>)',
    '<b onclick="alert(1)">hi</b>',
    '2 ** 3 ** 4',
    'snake__case__name',
    '![pic](https://x.example/a.png)',
  ])
    assert.deepEqual(inlineParts(line), [text(line)], line);
});

test('hostile text is quick', () => {
  const t0 = Date.now();
  for (const s of ['**a', '[a](', '__a', '# ', '- - ', '[', '!['])
    for (const f of [inlineParts, markdownBlock, plainExcerpt]) f(s.repeat(20_000));
  assert.ok(Date.now() - t0 < 1500, `${Date.now() - t0} ms`);
});

test('a card shows plain words', () => {
  assert.equal(
    plainExcerpt(
      '![a](https://x.example/a.png)\n## Notes\n\nVery **good** [soup](https://x.example)\n- salt'
    ),
    'Notes Very good soup salt'
  );
  assert.equal(plainExcerpt('word '.repeat(100), 9), 'word word...');
});

test('a recipe renders its body once, as markdown, and the body is never its own summary', () => {
  const page = src('Recipe/RecipesPage.tsx');
  assert.equal(page.match(/<RichTextRenderer/g)?.length, 1);
  assert.match(page, /<RichTextRenderer content=\{selectedRecipe\.event\.content\} markdown/);
  assert.doesNotMatch(page, /\|\| event\.content/);
  assert.doesNotMatch(src('Shared/RichTextRenderer.tsx'), /dangerouslySetInnerHTML|innerHTML/);
});
