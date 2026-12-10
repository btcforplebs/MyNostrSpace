// A relay's NIP-11 information document, for the paper's masthead (name, description, icon). Any failure is "no
// info": the masthead then falls back to the relay's host.
import { relayInfoUrl } from './relayUrl.ts';

export interface RelayInfo {
  name?: string;
  description?: string;
  icon?: string;
}

const text = (v: unknown, max: number) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

/** Only an https icon is shown (img-src allows https:, and a data: or javascript: URL is not a relay's icon). */
const httpsUrl = (v: unknown) => {
  const s = text(v, 2000);
  if (!s) return undefined;
  try {
    return new URL(s).protocol === 'https:' ? s : undefined;
  } catch {
    return undefined;
  }
};

export function parseRelayInfo(doc: unknown): RelayInfo {
  if (!doc || typeof doc !== 'object') return {};
  const d = doc as Record<string, unknown>;
  const info: RelayInfo = {
    name: text(d.name, 120),
    description: text(d.description, 600),
    icon: httpsUrl(d.icon),
  };
  return Object.fromEntries(Object.entries(info).filter(([, v]) => v !== undefined));
}

const MAX_BYTES = 64 * 1024;

/** The body as text, or null once it passes `max` bytes (stops reading there instead of buffering it all). */
async function readCapped(res: Response, max: number): Promise<string | null> {
  const reader = res.body?.getReader();
  if (!reader) {
    const t = await res.text();
    return t.length > max ? null : t;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

export async function fetchRelayInfo(
  relayUrl: string,
  { signal, fetchImpl = fetch }: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {}
): Promise<RelayInfo> {
  try {
    const res = await fetchImpl(relayInfoUrl(relayUrl), {
      headers: { Accept: 'application/nostr+json' },
      signal,
    });
    if (!res.ok) return {};
    const body = await readCapped(res, MAX_BYTES);
    return body == null ? {} : parseRelayInfo(JSON.parse(body));
  } catch {
    return {};
  }
}
