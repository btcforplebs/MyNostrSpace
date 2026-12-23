// The markdown recipes are written in: headings, lists, bold, links (pictures: markdownImages.ts). It returns parts to
// draw, never HTML; only http(s) links become links. Every repeat is bounded, so hostile text can't run away.

export type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'item'; text: string }
  | { type: 'rule' }
  | { type: 'text'; text: string };

/** What one line of markdown is. Numbered steps stay as written ("1. Mix"). */
export function markdownBlock(line: string): Block {
  const heading = line.match(/^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/);
  if (heading) return { type: 'heading', level: heading[1].length, text: heading[2] };
  if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) return { type: 'rule' };
  const item = line.match(/^\s{0,12}[-*+][ \t]+(.*)$/);
  if (item) return { type: 'item', text: item[1] };
  return { type: 'text', text: line };
}

export type Inline =
  | { type: 'text' | 'bold'; text: string }
  | { type: 'link'; text: string; href: string };

const INLINE =
  /\*\*(?=\S)([^*\n]{1,500})\*\*|(?<![\w])__(?=\S)([^_\n]{1,500})__(?![\w])|(?<!!)\[([^[\]\n]{1,300})\]\((https?:\/\/[^\s()<>]{1,2000})\)/gi;

/** Bold and links in a line's text, in order. */
export function inlineParts(text: string): Inline[] {
  const parts: Inline[] = [];
  let from = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > from) parts.push({ type: 'text', text: text.slice(from, m.index) });
    if (m[4]) parts.push({ type: 'link', text: m[3], href: m[4] });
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
