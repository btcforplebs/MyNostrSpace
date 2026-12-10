// The Relays page reads ONE relay: its own socket (nostr-tools), not the app's NDK pool. NDK would add the relay to
// the shared pool as a "temporary" relay that it drops after 30 s even while a live subscription is open, and while
// connected that relay would also be offered to the rest of the app's reads. No IndexedDB cache either, so nothing
// from another relay can show up. Every event passes the app's verifyRelayEvent (id recomputed + signature).
// The socket and its subscriptions are closed when the page is left or another relay is picked.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AbstractRelay } from 'nostr-tools/abstract-relay';
import type { Event, Filter } from 'nostr-tools';
import { verifyRelayEvent } from '../lib/verify/verifyRelayEvent';
import {
  CLASSIFIED,
  EVENT_KINDS,
  LONG_FORM,
  NOTE,
  PICTURE,
  RECIPE_TAGS,
  VIDEO_KINDS,
  type PaperEvent,
} from '../lib/paper/sections';
import { emptyDesk, goLive, receive, release, type Desk } from '../lib/paper/storyQueue';
import { fetchRelayInfo, type RelayInfo } from '../lib/paper/nip11';
import {
  readSnapshot,
  snapKey,
  writeSnapshot,
  type RawEvent,
  type SnapProfile,
} from '../lib/requests/screenSnapshot';

export type PaperStatus = 'connecting' | 'reading' | 'live' | 'closed' | 'failed';

export interface PaperProfile {
  name?: string;
  picture?: string;
}

const CONNECT_MS = 8000;
const FLUSH_MS = 250;
/** The first batch goes to press almost at once; later ones are gathered for FLUSH_MS. */
const FIRST_FLUSH_MS = 30;
/** Stories per section kept for the next visit's first frame. */
const SNAP_PER_SECTION = 10;

const storage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** Last visit's edition of this relay: its stories (only this relay's, already verified) and bylines. */
function heldEdition(url: string): { desk: Desk; profiles: Map<string, PaperProfile> } {
  const st = storage();
  const snap = st ? readSnapshot(st, snapKey(`paper:${url}`)) : null;
  if (!snap) return { desk: emptyDesk(), profiles: new Map() };
  const profiles = new Map<string, PaperProfile>();
  for (const [pk, p] of Object.entries(snap.profiles)) {
    const picture =
      typeof p.picture === 'string' && p.picture.startsWith('https://') ? p.picture : undefined;
    profiles.set(pk, { name: p.name?.slice(0, 60), picture });
  }
  return { desk: receive(emptyDesk(), snap.events as PaperEvent[]), profiles };
}
const RETRY_MS = 5000;
const MAX_RETRIES = 3;
const PROFILE_BATCH = 200;

/** One REQ, one filter per section, so a busy notes stream can't crowd the features or classifieds out. Notes ask
 *  for more: replies and blobs among them are not printed. */
export function paperFilters(since?: number): Filter[] {
  const s = since ? { since } : {};
  return [
    { kinds: [NOTE], limit: 200, ...s },
    { kinds: [LONG_FORM], limit: 20, ...s },
    { kinds: [LONG_FORM], '#t': RECIPE_TAGS, limit: 12, ...s },
    { kinds: [CLASSIFIED], limit: 24, ...s },
    { kinds: [PICTURE], limit: 30, ...s },
    { kinds: VIDEO_KINDS, limit: 16, ...s },
    { kinds: EVENT_KINDS, limit: 16, ...s },
  ];
}

export function useRelayPaper(url: string) {
  // Last visit's edition on the first frame (lib/requests/screenSnapshot.ts); the relay's answer merges over it.
  const [held] = useState(() => heldEdition(url));
  const [desk, setDesk] = useState<Desk>(held.desk);
  const [status, setStatus] = useState<PaperStatus>('connecting');
  const [info, setInfo] = useState<RelayInfo>({});
  const [profiles, setProfiles] = useState<Map<string, PaperProfile>>(held.profiles);
  const [attempt, setAttempt] = useState(0);

  const newestRef = useRef(0);
  const askedProfiles = useRef(new Set<string>());
  const relayRef = useRef<AbstractRelay | null>(null);

  // Masthead: the relay's NIP-11 document.
  useEffect(() => {
    const ctl = new AbortController();
    fetchRelayInfo(url, { signal: ctl.signal }).then((i) => {
      if (!ctl.signal.aborted) setInfo(i);
    });
    return () => ctl.abort();
  }, [url]);

  // Names and pictures for bylines, from the same relay (kind 0), asked once per author.
  const askProfiles = useCallback((pubkeys: string[]) => {
    const relay = relayRef.current;
    const want = pubkeys.filter((p) => !askedProfiles.current.has(p)).slice(0, PROFILE_BATCH);
    if (!relay?.connected || want.length === 0) return;
    want.forEach((p) => askedProfiles.current.add(p));
    const found = new Map<string, { at: number; p: PaperProfile }>();
    try {
      const sub = relay.subscribe([{ kinds: [0], authors: want }], {
        onevent: (ev: Event) => {
          const have = found.get(ev.pubkey);
          if (have && have.at >= ev.created_at) return;
          try {
            const c = JSON.parse(ev.content) as Record<string, unknown>;
            const name = [c.display_name, c.displayName, c.name].find(
              (v): v is string => typeof v === 'string' && v.trim() !== ''
            );
            const picture =
              typeof c.picture === 'string' && c.picture.startsWith('https://')
                ? c.picture
                : undefined;
            found.set(ev.pubkey, {
              at: ev.created_at,
              p: { name: name?.trim().slice(0, 60), picture },
            });
          } catch {
            /* not JSON: no name */
          }
        },
        oneose: () => {
          sub.close();
          if (found.size === 0) return;
          setProfiles((prev) => {
            const next = new Map(prev);
            for (const [k, v] of found) next.set(k, v.p);
            return next;
          });
        },
      });
    } catch {
      /* socket closed meanwhile */
    }
  }, []);

  useEffect(() => {
    let stopped = false;
    let buffer: PaperEvent[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const relay = new AbstractRelay(url, {
      verifyEvent: verifyRelayEvent as ConstructorParameters<
        typeof AbstractRelay
      >[1]['verifyEvent'],
      enablePing: true,
    });
    relayRef.current = relay;

    let firstFlushed = false;
    const flush = () => {
      flushTimer = undefined;
      if (stopped || buffer.length === 0) return;
      firstFlushed = true;
      const batch = buffer;
      buffer = [];
      setDesk((d) => receive(d, batch));
    };

    let retried = false;
    const retry = () => {
      if (retried) return;
      retried = true;
      if (stopped || attempt >= MAX_RETRIES) {
        if (!stopped) setStatus(attempt >= MAX_RETRIES ? 'failed' : 'closed');
        return;
      }
      setStatus('closed');
      retryTimer = setTimeout(() => setAttempt((a) => a + 1), RETRY_MS);
    };

    setStatus('connecting');
    relay.onclose = () => {
      if (!stopped) retry();
    };
    relay
      .connect({ timeout: CONNECT_MS })
      .then(() => {
        if (stopped) return;
        setStatus('reading');
        // After a reconnect, only what came since the newest story we have (a minute back for clock skew).
        const since = newestRef.current ? newestRef.current - 60 : undefined;
        relay.subscribe(paperFilters(since), {
          onevent: (ev: Event) => {
            if (ev.created_at > newestRef.current) newestRef.current = ev.created_at;
            buffer.push(ev);
            flushTimer ??= setTimeout(flush, firstFlushed ? FLUSH_MS : FIRST_FLUSH_MS);
          },
          oneose: () => {
            if (stopped) return;
            clearTimeout(flushTimer);
            flush();
            setDesk(goLive);
            setStatus('live');
          },
        });
      })
      .catch(() => {
        if (!stopped) retry();
      });

    return () => {
      stopped = true;
      clearTimeout(flushTimer);
      clearTimeout(retryTimer);
      relay.onclose = null;
      relayRef.current = null;
      try {
        relay.close(); // closes its subscriptions too
      } catch {
        /* never connected */
      }
    };
  }, [url, attempt]);

  // Keep this edition for the next visit (debounced; written at once when the paper is closed).
  useEffect(() => {
    if (status !== 'live' || desk.printed.length === 0) return;
    const st = storage();
    if (!st) return;
    const write = () => {
      const perSection = new Map<string, number>();
      const events: RawEvent[] = [];
      for (const story of desk.printed) {
        const n = perSection.get(story.section) ?? 0;
        if (n >= SNAP_PER_SECTION) continue;
        perSection.set(story.section, n + 1);
        events.push(story.event as RawEvent);
      }
      const byline: Record<string, SnapProfile> = {};
      for (const [pk, p] of profiles) byline[pk] = { name: p.name, picture: p.picture };
      writeSnapshot(st, snapKey(`paper:${url}`), events, byline);
    };
    const t = setTimeout(write, 400);
    return () => clearTimeout(t);
  }, [desk.printed, profiles, status, url]);

  // Bylines for whatever is on the page or waiting.
  useEffect(() => {
    if (status !== 'live') return;
    askProfiles([...desk.printed, ...desk.held].map((s) => s.event.pubkey));
  }, [desk, status, askProfiles]);

  /** Puts the held stories on the page; returns their keys (they fade in). */
  const showHeld = useCallback((): string[] => {
    const r = release(desk);
    if (r.desk !== desk) setDesk(r.desk);
    return r.released;
  }, [desk]);

  return { desk, status, info, profiles, showHeld };
}
