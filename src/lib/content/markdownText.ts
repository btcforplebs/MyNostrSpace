// The markdown recipes are written in: headings, lists, bold, italic, links (pictures: markdownImages.ts). It returns parts to
// draw, never HTML; only http(s) links become links. Every repeat is bounded, so hostile text can't run away.

export type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'item'; text: string }
  | { type: 'rule' }
  | { type: 'text'; text: string };

/** A heading's text without the `##` that may close it. */
function withoutClosing(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === '#') end--;
  return end === 0 || /\s/.test(text[end - 1]) ? text.slice(0, end).trimEnd() : text;
}

/**
 * What one line of markdown is. Numbered steps stay as written ("1. Mix"). The patterns only match the mark at the
 * start; the rest is trimmed, never matched: one pattern for the whole line took seconds on a long run of spaces.
 */
export function markdownBlock(line: string): Block {
  const heading = line.match(/^ {0,3}(#{1,6})[ \t]/);
  if (heading)
    return {
      type: 'heading',
      level: heading[1].length,
      text: withoutClosing(line.slice(heading[0].length).trim()),
    };
  if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) return { type: 'rule' };
  const item = line.match(/^\s{0,12}[-*+][ \t]/);
  if (item) return { type: 'item', text: line.slice(item[0].length).trim() };
  return { type: 'text', text: line };
}

export type Inline =
  | { type: 'text' | 'bold' | 'italic'; text: string }
  | { type: 'link'; text: string; href: string; italic?: boolean };

const INLINE =
  /\*\*(?=\S)([^*\n]{1,500})\*\*|(?<![\w])__(?=\S)([^_\n]{1,500})__(?![\w])|(?<!!)\[([^[\]\n]{1,300})\]\((https?:\/\/[^\s()<>]{1,2000})\)|(?<![\w*])\*(?=[^\s*])([^*\n]{1,500})(?<!\s)\*(?![\w*])/gi;

const LINK = /(?<!!)\[([^[\]\n]{1,300})\]\((https?:\/\/[^\s()<>]{1,2000})\)/gi;

/** What is between two stars: italic words, and links that stay links. */
function italicParts(text: string): Inline[] {
  const parts: Inline[] = [];
  let from = 0;
  for (const m of text.matchAll(LINK)) {
    if (m.index > from) parts.push({ type: 'italic', text: text.slice(from, m.index) });
    parts.push({ type: 'link', text: m[1], href: m[2], italic: true });
    from = m.index + m[0].length;
  }
  if (from < text.length) parts.push({ type: 'italic', text: text.slice(from) });
  return parts;
}

/** Bold, italic and links in a line's text, in order. */
export function inlineParts(text: string): Inline[] {
  const parts: Inline[] = [];
  let from = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > from) parts.push({ type: 'text', text: text.slice(from, m.index) });
    if (m[4]) parts.push({ type: 'link', text: m[3], href: m[4] });
    else if (m[5]) parts.push(...italicParts(m[5]));
    else parts.push({ type: 'bold', text: m[1] ?? m[2] });
    from = m.index + m[0].length;
  }
  if (from < text.length || parts.length === 0)
    parts.push({ type: 'text', text: text.slice(from) });
  return parts;
}

/** The start of a markdown text as plain words, for a card. */
export function plainExcerpt(markdown: string, most = 200): string {
  const words = markdown
    .slice(0, 5000)
    .replace(/!\[[^\]]{0,500}\]\([^)]{0,2000}\)/g, ' ')
    .split('\n')
    .map(markdownBlock)
    .flatMap((b) => (b.type === 'rule' ? [] : inlineParts(b.text).map((p) => p.text)))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return words.length > most ? `${words.slice(0, most).trimEnd()}...` : words;
}
