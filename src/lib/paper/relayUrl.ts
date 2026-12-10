// The relay a reader picks or pastes on the Relays page. Only a secure websocket is read (wss); a bare host gets the
// scheme added. Anything else (plain ws, http or https, text with spaces, a dead or blocked host) is refused, so the page never
// opens a plain socket from an https page.
import { filterRelays } from '../../utils/relay.ts';

const SCHEME = 'wss://';

/** The relay URL to read, normalised (lower-case host, no trailing slash), or null when it can't be read. */
export function paperRelayUrl(input: string | null | undefined): string | null {
  const raw = (input ?? '').trim();
  if (!raw || /\s/.test(raw)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : SCHEME + raw;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    return null;
  }
  if (u.protocol !== 'wss:' || !u.hostname || u.username || u.password) return null;
  if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null;
  const path = u.pathname.replace(/\/+$/, '');
  const url = `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
  return filterRelays([url]).length === 1 ? url : null; // dead or blocked hosts
}

/** The https address of a relay's NIP-11 document (same host and path). */
export const relayInfoUrl = (relayUrl: string) => relayUrl.replace(/^wss:/i, 'https:');
