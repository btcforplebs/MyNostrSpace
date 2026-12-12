// Customize Design themes (src/components/Customization/themes.ts): readable, layout-safe, and the original set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CSS,
  DEFAULT_THEME_ID,
  THEMES,
  THEME_CSS,
  contrast,
  textPairs,
  themeById,
} from '../src/components/Customization/themes.ts';

test('the six themes the app first shipped with are the classic set, Classic MySpace first and default', () => {
  const classic = THEMES.filter((t) => t.group === 'classic').map((t) => t.id);
  assert.deepEqual(classic, ['classic', 'matrix', 'y2k', 'emo', 'geocities', 'cyberpunk']);
  assert.equal(DEFAULT_THEME_ID, 'classic');
  assert.equal(DEFAULT_CSS, THEME_CSS.classic);
});

test('ids are unique and every theme has CSS', () => {
  const ids = THEMES.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) {
    assert.ok(themeById(id));
    assert.ok(THEME_CSS[id].trim().length > 0, id);
  }
});

test('every text/background pair meets WCAG AA (4.5:1)', () => {
  const fails: string[] = [];
  for (const t of THEMES)
    for (const [name, fg, bg] of textPairs(t)) {
      const c = contrast(fg, bg);
      if (c < 4.5) fails.push(`${t.id}: ${name} ${fg} on ${bg} = ${c.toFixed(2)}`);
    }
  assert.deepEqual(fails, []);
});

test('themes only restyle: no layout, positioning, transforms, clipping or outside fetches', () => {
  // mobile.css owns the phone layout; a theme that sets widths or positions breaks it at 390 px.
  const banned =
    /(^|[\s;{])(width|min-width|max-width|height|margin[a-z-]*|padding[a-z-]*|position|display|float|transform|clip-path|skew|zoom)\s*:|@import|url\(/i;
  for (const [id, css] of Object.entries(THEME_CSS)) {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(body, banned, id);
  }
});

test('the save-side blank check accepts every theme (no theme is only a comment)', () => {
  for (const [id, css] of Object.entries(THEME_CSS))
    assert.ok(css.replace(/\/\*[\s\S]*?\*\//g, '').trim().length > 0, id);
});

test('contrast() matches known WCAG values', () => {
  assert.equal(contrast('#000000', '#ffffff').toFixed(1), '21.0');
  assert.equal(contrast('#ffffff', '#ffffff').toFixed(1), '1.0');
  assert.equal(contrast('#767676', '#ffffff').toFixed(2), '4.54');
});
