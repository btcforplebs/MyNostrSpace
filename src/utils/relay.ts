// The app's relays, all from one config (src/config/relays.json, shared with server.js). Components take their
// relay sets from here; a wss:// literal anywhere else in src is a bug (test/relayConfig.test.ts checks).
import config from '../config/relays.json' with { type: 'json' };

export const RELAY_CONFIG = config;

export const isOnion = (url: string): boolean => {
  return url.toLowerCase().includes('.onion');
};

/** The ws(s) address in what someone typed (wss:// added to a bare host); null when it isn't one. */
export function relayAddress(typed: string): string | null {
  const raw = typed.trim();
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `wss://${raw}`;
  try {
    const { protocol, hostname, username } = new URL(url);
    // Browsers take a host like "foo!!"; a relay's is a name, an IPv4 or a bracketed IPv6.
    const host = /^(\[[0-9a-f:.]+\]|[\p{L}\p{N}_-]+(\.[\p{L}\p{N}_-]+)*\.?)$/iu.test(hostname);
    return /^wss?:$/.test(protocol) && host && !username && !/\s/.test(raw) ? url : null;
  } catch {
    return null;
  }
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/** Hosts that stopped answering: never connected to (the relay gate refuses them too). */
export const DEAD_RELAY_HOSTS = new Set(config.deadHosts.map((h) => h.toLowerCase()));
export const isDeadRelay = (url: string) => DEAD_RELAY_HOSTS.has(hostOf(url));

/** Hosts the app keeps out of its own pool (blockedHostParts). The host is looked at as a browser reads it too: other
 *  spellings of a dot or a letter open the same relay. */
export const isBlockedRelay = (url: string) =>
  config.blockedHostParts.some((b) => url.toLowerCase().includes(b) || hostOf(url).includes(b));

/** Drops blocked, dead and (on an https page) plain ws:// relays from a list the app will connect to. */
export const filterRelays = (relays: string[]): string[] => {
  const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';

  return relays.filter((r) => {
    const lower = r.toLowerCase();
    const isInsecureWs = isHttps && lower.startsWith('ws://');
    return !isInsecureWs && !isBlockedRelay(r) && !isDeadRelay(r);
  });
};

export const APP_RELAYS = {
  DEFAULT: config.default,
  MEDIA: config.media,
  DISCOVERY: config.discovery,
  MARKETPLACE: config.marketplace,
  /** NIP-50 relays (people and notes), connected only when someone searches: not in ALL_INITIAL_RELAYS. */
  SEARCH: config.search,
  STREAMING: config.streaming,
  /** Index relays for kind 0/3/10002 lookups (NDK's outbox model). */
  OUTBOX: config.outbox,
  /** Reactions/zaps/reposts counts. */
  STATS: config.stats,
  /** Counting followers from events (kind 3 #p) when no relay answers COUNT: the first of these that is up, one relay
   *  only, so 50-100 KB kind 3s aren't downloaded from many. */
  FOLLOWER_COUNT: config.followerCount,
  /** Relays asked NIP-45 COUNT for profile stats (damus + primal measured 2026-11-28, ditto 2026-12-22). */
  COUNT: config.count,
  FILM: config.film,
  VIDEO_ROOMS: config.videoRooms,
  /** Suggested relays on the Relays page picker (any wss relay can be pasted; the page reads only the one picked). */
  PAPER: config.paper,
  /** The relay hint zap.stream live events carry. */
  LIVE_HINT: config.liveHint,
};

// Unified list for global NDK initialization
export const ALL_INITIAL_RELAYS = filterRelays(
  Array.from(
    new Set([
      ...APP_RELAYS.DEFAULT,
      ...APP_RELAYS.MEDIA,
      ...APP_RELAYS.DISCOVERY,
      ...APP_RELAYS.MARKETPLACE,
      ...APP_RELAYS.STREAMING,
    ])
  )
);
