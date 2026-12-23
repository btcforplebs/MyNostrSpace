// Badge ids and who a badge goes to. Pure, for node --test.
import { classifyQuery } from '../profile/peopleSearch.ts';

/**
 * A new badge's `d` tag from its name. Letters and digits of every script count: with a-z only, 日本 and 東京 both got
 * an empty id, so the second badge replaced the first. A name without any (only emoji) gets `fallback`.
 */
export const badgeId = (name: string, fallback = `badge-${Date.now()}`): string =>
  name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '') || fallback;

/** The hex key in what was typed as a badge's recipient (npub, nprofile or hex); null when there is none. */
export function recipientKey(typed: string): string | null {
  const q = classifyQuery(typed);
  return q.type === 'pubkey' ? q.pubkey : null;
}
