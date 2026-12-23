// Posting a status from Home: one post at a time (a second click while the relays are slow used to publish a second
// note), and a failed one can be sent again without becoming two notes.
import { NDKEvent, NDKPublishError } from '@nostr-dev-kit/ndk';
import type NDK from '@nostr-dev-kit/ndk';
import { signWithin, SIGN_WAIT_MS } from './signWithin.ts';
import { extractMentions } from '../../utils/mentions.ts';

export class StatusPoster {
  private busy = false;
  /** The note no relay confirmed, or the signer never answered for. The same text sent again reuses it: a relay that
   *  did take it but answered late already has this id, a note made anew would be a second one. */
  private unsent: { key: string; event: NDKEvent } | null = null;
  private signWait: number;

  constructor(signWait = SIGN_WAIT_MS) {
    this.signWait = signWait;
  }

  /** True once a relay took it; false when a post is already on its way. Throws when none did. */
  async post(ndk: NDK, text: string, mood: string): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    try {
      const key = JSON.stringify([ndk.activeUser?.pubkey, text, mood]);
      const event = this.unsent?.key === key ? this.unsent.event : statusEvent(ndk, text, mood);
      this.unsent = { key, event };
      await signWithin(event, this.signWait);
      await event.publish();
      this.unsent = null;
      return true;
    } finally {
      this.busy = false;
    }
  }
}

/** Why a post failed, for the page: relays refusing or not answering, or the signer (its own words). */
export const postFailure = (e: unknown) =>
  `Your status was not posted: ${
    e instanceof NDKPublishError
      ? 'no relay accepted it'
      : e instanceof Error
        ? e.message
        : String(e)
  }. Your text is still here; try again.`;

function statusEvent(ndk: NDK, text: string, mood: string): NDKEvent {
  const event = new NDKEvent(ndk);
  event.kind = 1;
  event.created_at = Math.floor(Date.now() / 1000);
  // The mood is in the text too, for other apps.
  event.content = mood === 'None' ? text : `Mood: ${mood}\n\n${text}`;
  if (mood !== 'None') event.tags.push(['mood', mood]);
  for (const pubkey of extractMentions(event.content)) event.tags.push(['p', pubkey]);
  event.tags.push(['client', 'MyNostrSpace']);
  return event;
}
