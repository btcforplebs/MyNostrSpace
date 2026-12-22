// Markdown images in a blog body, ![alt](url "title"), and the linked form [![alt](url)](href). Articles come from
// strangers: only http(s) addresses become images or links, anything else stays the text it was, and nothing here
// makes HTML. Pure, so test/markdownImages.test.ts runs it directly.

export type MarkdownPart =
  | { type: 'text'; text: string }
  | { type: 'image'; src: string; alt: string; href?: string };

// An http(s) address, with one level of brackets inside it (Photo_(1).jpg). Every repeat is bounded, so a hostile
// article can't make the match run away.
const URL_PART = String.raw`<?(https?:\/\/(?:[^\s()<>]|\([^\s()<>]{0,200}\)){1,2000})>?`;
const TITLE = String.raw`(?:[ \t]{1,9}(?:"[^"]{0,300}"|'[^']{0,300}'))?`;
const IMAGE = String.raw`!\[([^\]]{0,500})\]\([ \t]{0,9}${URL_PART}${TITLE}[ \t]{0,9}\)`;
const EITHER = new RegExp(
  String.raw`\[${IMAGE}\]\([ \t]{0,9}${URL_PART}${TITLE}[ \t]{0,9}\)|${IMAGE}`,
  'gi'
);

const webUrl = (raw: string) => {
  try {
    return /^https?:$/.test(new URL(raw).protocol) ? raw : null;
  } catch {
    return null;
  }
};

/** One line of an article as text and images, in order. A line without an image comes back as one text part. */
export function markdownImageParts(line: string): MarkdownPart[] {
  if (!line.includes('![')) return [{ type: 'text', text: line }];
  const parts: MarkdownPart[] = [];
  let from = 0;
  for (const m of line.matchAll(EITHER)) {
    const src = webUrl(m[2] ?? m[5]);
    // `![alt](url)` in backticks is an example of markdown, not a picture.
    if (!src || line[m.index - 1] === '`') continue;
    if (m.index > from) parts.push({ type: 'text', text: line.slice(from, m.index) });
    const href = m[3] ? webUrl(m[3]) : null;
    parts.push({ type: 'image', src, alt: m[1] ?? m[4] ?? '', ...(href ? { href } : {}) });
    from = m.index + m[0].length;
  }
  if (from < line.length || parts.length === 0)
    parts.push({ type: 'text', text: line.slice(from) });
  return parts;
}

/** For each line, whether it is inside (or opens or closes) a fenced code block, where markdown isn't read. */
export function fencedLines(lines: string[]): boolean[] {
  let fence: string | null = null;
  return lines.map((line) => {
    const mark = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (fence === null) {
      if (!mark) return false;
      fence = mark;
      return true;
    }
    if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
    return true;
  });
}
