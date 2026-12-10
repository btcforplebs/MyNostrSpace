// Relays page live desk (lib/paper/storyQueue.ts): stories print until the first EOSE, then are held as
// "N new stories" until the reader asks; held and printed stories are capped; newer versions replace older ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HELD_CAP,
  SECTION_CAP,
  emptyDesk,
  goLive,
  heldBySection,
  leadStory,
  receive,
  release,
  upcomingFirst,
} from '../src/lib/paper/storyQueue.ts';
import type { PaperEvent } from '../src/lib/paper/sections.ts';

let n = 0;
const ev = (kind: number, at: number, tags: string[][] = [], content = 'A note'): PaperEvent => ({
  id: (++n).toString(16).padStart(64, '0'),
  pubkey: 'c'.repeat(64),
  kind,
  created_at: at,
  tags,
  content,
});

test('before EOSE stories print at once, newest first; unprintable ones are dropped', () => {
  const d = receive(emptyDesk(), [ev(1, 10), ev(1, 30), ev(7, 40, [], '+'), ev(1, 20)]);
  assert.deepEqual(
    d.printed.map((s) => s.event.created_at),
    [30, 20, 10]
  );
  assert.equal(d.held.length, 0);
});

test('after EOSE new stories are held, not printed, until released', () => {
  let d = goLive(receive(emptyDesk(), [ev(1, 10)]));
  d = receive(d, [
    ev(1, 50),
    ev(30023, 60, [
      ['d', 'f'],
      ['title', 'Feature'],
    ]),
  ]);
  assert.equal(d.printed.length, 1, 'the page did not change');
  assert.equal(d.held.length, 2);
  assert.deepEqual(Object.fromEntries(heldBySection(d)), { news: 1, features: 1 });

  const { desk, released } = release(d);
  assert.equal(desk.held.length, 0);
  assert.equal(desk.printed.length, 3);
  assert.equal(released.length, 2);
  assert.deepEqual(
    desk.printed.map((s) => s.event.created_at),
    [60, 50, 10]
  );
});

test('a repeat of a printed story is not held; a newer version of an addressable one is', () => {
  const first = ev(30023, 10, [
    ['d', 'post'],
    ['title', 'v1'],
  ]);
  let d = goLive(receive(emptyDesk(), [first]));
  d = receive(d, [first]);
  assert.equal(d.held.length, 0, 'same event again');
  d = receive(d, [
    ev(30023, 5, [
      ['d', 'post'],
      ['title', 'older'],
    ]),
  ]);
  assert.equal(d.held.length, 0, 'older version');
  d = receive(d, [
    ev(30023, 20, [
      ['d', 'post'],
      ['title', 'v2'],
    ]),
  ]);
  assert.equal(d.held.length, 1);
  const { desk } = release(d);
  assert.equal(desk.printed.length, 1, 'replaced, not added');
  assert.equal(desk.printed[0].event.created_at, 20);
});

test('held stories are capped, newest kept', () => {
  let d = goLive(emptyDesk());
  const batch = Array.from({ length: HELD_CAP + 25 }, (_, i) => ev(1, 1000 + i));
  d = receive(d, batch);
  assert.equal(d.held.length, HELD_CAP);
  assert.equal(d.held[0].event.created_at, 1000 + HELD_CAP + 24);
  assert.equal(d.held.at(-1)?.event.created_at, 1025);
});

test('each section on the page is capped; a released story past the cap is not reported as released', () => {
  const notes = Array.from({ length: SECTION_CAP }, (_, i) => ev(1, 100 + i));
  let d = goLive(receive(emptyDesk(), notes));
  d = receive(d, [ev(1, 1), ev(1, 999)]);
  const { desk, released } = release(d);
  assert.equal(desk.printed.filter((s) => s.section === 'news').length, SECTION_CAP);
  assert.equal(released.length, 1, 'only the newest fit');
  assert.equal(desk.printed[0].event.created_at, 999);
});

test('release with nothing held changes nothing', () => {
  const d = goLive(receive(emptyDesk(), [ev(1, 10)]));
  const r = release(d);
  assert.equal(r.desk, d);
  assert.deepEqual(r.released, []);
});

test('lead story: newest feature, else newest note; recipes never lead', () => {
  const recipe = ev(30023, 90, [
    ['d', 'r'],
    ['t', 'zapcooking'],
  ]);
  const feature = ev(30023, 50, [['d', 'f']]);
  const note = ev(1, 80);
  assert.equal(leadStory(receive(emptyDesk(), [recipe, feature, note]).printed)?.event, feature);
  assert.equal(leadStory(receive(emptyDesk(), [recipe, note]).printed)?.event, note);
  assert.equal(leadStory(receive(emptyDesk(), [recipe]).printed), undefined);
});

test('events: upcoming soonest first, then past most recent first, unparsed last', () => {
  const now = Date.UTC(2026, 11, 10, 15);
  const day = (y: number, m: number, d: number) =>
    ev(31922, 1, [
      ['d', `${y}${m}${d}`],
      ['start', `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`],
    ]);
  const today = day(2026, 12, 10);
  const soon = day(2026, 12, 24);
  const later = ev(31923, 2, [
    ['d', 'x'],
    ['start', String(Date.UTC(2027, 0, 5) / 1000)],
  ]);
  const lastWeek = day(2026, 12, 3);
  const old = day(2019, 9, 16);
  const unparsed = ev(31923, 3, [
    ['d', 'y'],
    ['start', 'soon'],
  ]);
  const stories = receive(emptyDesk(), [old, unparsed, later, lastWeek, soon, today]).printed;
  assert.deepEqual(
    upcomingFirst(stories, now)
      .slice(0, 5)
      .map((s) => s.event),
    [today, soon, later, lastWeek, old]
  );
  // unparsed start: sectionOf still prints it (it has a start tag); it sorts last
  assert.equal(stories.length, 6);
  assert.equal(upcomingFirst(stories, now).at(-1)?.event, unparsed);
});
