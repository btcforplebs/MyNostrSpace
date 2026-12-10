// The paper's live desk. Until the relay's first EOSE, stories go straight onto the page (it is still being set).
// After that, a new story is held and the page shows "N new stories"; nothing moves under the reader until they
// ask for them. Held stories are capped (the newest HELD_CAP kept), and so is each section on the page. A newer
// version of an addressable event (same kind:pubkey:d) replaces the older one; an older or same copy is dropped.
// Pure, so test/paperQueue.test.ts drives it without a relay.
import { parseCalendar, sectionOf, storyKey, type PaperEvent, type SectionId } from './sections.ts';

export const HELD_CAP = 100;
export const SECTION_CAP = 60;

export interface Story {
  key: string;
  section: SectionId;
  event: PaperEvent;
}

export interface Desk {
  /** On the page, newest first per section. */
  printed: Story[];
  /** Waiting for the reader, newest first. */
  held: Story[];
  /** The first EOSE came: new stories are held from now on. */
  live: boolean;
}

export const emptyDesk = (): Desk => ({ printed: [], held: [], live: false });

const newerThan = (a: PaperEvent, b: PaperEvent) =>
  a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id);

const byNewest = (a: Story, b: Story) =>
  b.event.created_at - a.event.created_at || (a.event.id < b.event.id ? -1 : 1);

/** Merge `incoming` into `list`: one story per key (the newest copy), newest first, at most `cap` per section. */
export function mergeStories(list: Story[], incoming: Story[], cap = SECTION_CAP): Story[] {
  if (incoming.length === 0) return list;
  const byKey = new Map(list.map((s) => [s.key, s]));
  let changed = false;
  for (const s of incoming) {
    const have = byKey.get(s.key);
    if (have && !newerThan(s.event, have.event)) continue;
    byKey.set(s.key, s);
    changed = true;
  }
  if (!changed) return list;
  const counts = new Map<SectionId, number>();
  return [...byKey.values()].sort(byNewest).filter((s) => {
    const n = counts.get(s.section) ?? 0;
    counts.set(s.section, n + 1);
    return n < cap;
  });
}

/** The story an event makes, or null when the paper doesn't print it. */
export function toStory(ev: PaperEvent): Story | null {
  const section = sectionOf(ev);
  return section ? { key: storyKey(ev), section, event: ev } : null;
}

/** Events that arrived (one batch). Before `live` they are printed; after, held unless already on the page. */
export function receive(desk: Desk, events: PaperEvent[]): Desk {
  const stories = events.map(toStory).filter((s): s is Story => s !== null);
  if (stories.length === 0) return desk;
  if (!desk.live) return { ...desk, printed: mergeStories(desk.printed, stories) };
  const onPage = new Map(desk.printed.map((s) => [s.key, s.event]));
  const fresh = stories.filter((s) => {
    const have = onPage.get(s.key);
    return !have || newerThan(s.event, have);
  });
  if (fresh.length === 0) return desk;
  const held = mergeStories(desk.held, fresh, Infinity).slice(0, HELD_CAP);
  return held === desk.held ? desk : { ...desk, held };
}

/** The relay's first EOSE: the page is set. */
export const goLive = (desk: Desk): Desk => (desk.live ? desk : { ...desk, live: true });

/** The reader asked for the held stories: they go onto the page. Returns their keys too (they fade in). */
export function release(desk: Desk): { desk: Desk; released: string[] } {
  if (desk.held.length === 0) return { desk, released: [] };
  const printed = mergeStories(desk.printed, desk.held);
  const kept = new Set(printed.map((s) => s.key));
  const released = desk.held.map((s) => s.key).filter((k) => kept.has(k));
  return { desk: { ...desk, printed, held: [] }, released };
}

/** Held stories per section, for the banner ("3 new in News & Notes"). */
export function heldBySection(desk: Desk): Map<SectionId, number> {
  const m = new Map<SectionId, number>();
  for (const s of desk.held) m.set(s.section, (m.get(s.section) ?? 0) + 1);
  return m;
}

/** The lead story: the newest feature (kind 30023 that isn't a recipe), else the newest note. */
export function leadStory(printed: Story[]): Story | undefined {
  return printed.find((s) => s.section === 'features') ?? printed.find((s) => s.section === 'news');
}

const DAY_MS = 86_400_000;

/** Events as a paper lists them: what's coming soonest first (today counts as coming), then past ones, most
 *  recent first; an event whose start doesn't parse goes last. */
export function upcomingFirst(events: Story[], now: number): Story[] {
  const today = now - (now % DAY_MS);
  const at = new Map(events.map((s) => [s.key, parseCalendar(s.event).start]));
  const rank = (s: Story) => {
    const t = at.get(s.key);
    if (t == null) return [2, 0];
    return t >= today ? [0, t] : [1, -t];
  };
  return [...events].sort((a, b) => {
    const [ga, ta] = rank(a);
    const [gb, tb] = rank(b);
    return ga - gb || ta - tb;
  });
}
