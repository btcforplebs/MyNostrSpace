import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resumeFilters, RESUME_OVERLAP_S } from '../src/lib/relays/resume.ts';

test('resumeFilters: since = drop time minus the overlap, never earlier than asked', () => {
  const dropped = 1_800_000_000_000;
  const s = dropped / 1000 - RESUME_OVERLAP_S;
  assert.deepEqual(resumeFilters([{ kinds: [1], limit: 20 }], dropped), [
    { kinds: [1], limit: 20, since: s },
  ]);
  assert.deepEqual(resumeFilters([{ kinds: [1], since: s + 500 }], dropped), [
    { kinds: [1], since: s + 500 },
  ]);
});
