// Recipes are markdown from strangers (src/lib/content/markdownText.ts): shown once, readable, and never as HTML.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fencedLines, markdownImageParts } from '../src/lib/content/markdownImages.ts';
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

test('*italic* loses its stars; stars that mark nothing stay', () => {
  assert.deepEqual(inlineParts('Fold *gently*, then **bake** (*20 min*)'), [
    text('Fold '),
    { type: 'italic', text: 'gently' },
    text(', then '),
    { type: 'bold', text: 'bake' },
    text(' ('),
    { type: 'italic', text: '20 min' },
    text(')'),
  ]);
  for (const line of ['2 * 3 * 4', '2*3*4', '5* rated', '* salt *', '*', '**', '*a', 'a * b*'])
    assert.deepEqual(inlineParts(line), [text(line)], line);
});

test('a link between stars stays a link', () => {
  const link = { type: 'link', text: 'this', href: 'https://ok.example/x', italic: true };
  assert.deepEqual(inlineParts('*see [this](https://ok.example/x)* now'), [
    { type: 'italic', text: 'see ' },
    link,
    text(' now'),
  ]);
  assert.deepEqual(inlineParts('*[this](https://ok.example/x)*'), [link]);
  assert.deepEqual(inlineParts('*[x](javascript:alert(1))*'), [
    { type: 'italic', text: '[x](javascript:alert(1))' },
  ]);
});

test('a heading keeps inner spaces and # signs, and drops only a closing run', () => {
  const heading = (line: string) => (markdownBlock(line) as { text: string }).text;
  assert.equal(heading('# a    b  '), 'a    b');
  assert.equal(heading('# C# tips'), 'C# tips');
  assert.equal(heading('# In C#'), 'In C#');
  assert.equal(heading('## Soup   ##  '), 'Soup');
  assert.equal(heading('# ##'), '');
});

/** Long runs that made a pattern go back and forth (Tron, PR 26: 3200 spaces took 5.9 s). */
const HOSTILE = (n: number) => {
  const gap = ' '.repeat(n);
  return [
    `# a${gap}x`,
    `#${gap}x`,
    `# a${'\t'.repeat(n)}x`,
    `# a${gap}#${gap}x`,
    `# a${'#'.repeat(n)}x`,
    `# a${' #'.repeat(n / 2)}x`,
    `-${gap}\u2028x`,
    `---${gap}x`,
    `${'- '.repeat(n / 2)}x`,
    `${gap}- x`,
    ...[
      '**a',
      '*a',
      '* a',
      '*a ',
      '[a](',
      '__a',
      '[',
      '![',
      '![a](https://x.example',
      '[a](https://x.example/',
    ].map((s) => s.repeat(n / s.length)),
  ];
};
const slowest = (lines: string[], run: (line: string) => void) =>
  Math.max(
    ...lines.map((line) => {
      const t0 = performance.now();
      run(line);
      return performance.now() - t0;
    })
  );

test('hostile text is quick on a card', () => {
  assert.ok(slowest(HOSTILE(100_000), (l) => plainExcerpt(l)) < 1000);
});

test('hostile text is quick in an opened recipe, which has no length cap', () => {
  // What RichTextRenderer runs on every line of the body.
  const open = (body: string) => {
    const lines = body.split('\n');
    const fenced = fencedLines(lines);
    lines.forEach((line, i) => {
      if (fenced[i]) return;
      const block = markdownBlock(line);
      if (block.type === 'rule') return;
      for (const part of markdownImageParts(block.text))
        if (part.type === 'text') inlineParts(part.text);
    });
  };
  // Relays take events of about 64 KB; larger ones exist.
  assert.ok(slowest(HOSTILE(100_000), open) < 1000);
  assert.ok(slowest([HOSTILE(2000).join('\n').repeat(5)], open) < 1000);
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
  // 60,000 spaces must not become 60,000 elements.
  assert.match(
    src('Shared/RichTextRenderer.tsx'),
    /inlineParts\(text\.replace\(\/ \{2,\}\/g, ' '\)\)/
  );
  assert.doesNotMatch(src('Shared/RichTextRenderer.tsx'), /dangerouslySetInnerHTML|innerHTML/);
});
