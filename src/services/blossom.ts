// Blossom uploads (BUD-01/02/06), ported from Nostr Vault web-vault net/upload.js:
// - the location is removed first (lib/media/mediaPrivacy.ts); a file whose location can't be removed isn't uploaded;
// - one BUD-02 authorisation (kind 24242) per file, scoped to the file's hash (`x`) and good for an hour, used for
//   every server tried: it can't be replayed for another file;
// - BUD-06: `HEAD /upload` asks a server whether it takes the file before it is sent;
// - a server's answer is used only when it names the file's hash and gives an https link.
// The NIP-98 (kind 27235) fallback is gone: Blossom servers authorise with 24242.
import NDK, { NDKEvent, type NDKKind } from '@nostr-dev-kit/ndk';
import { withoutLocation } from '../lib/media/mediaPrivacy.ts';
import {
  precheckAllows,
  refusal,
  serverUrl,
  uploadAuthTemplate,
  authHeader,
} from '../lib/media/blossomRules.ts';

/** Servers used after the user's own list (kind 10063). */
export const DEFAULT_BLOSSOM_SERVERS = [
  'https://blossom.primal.net',
  'https://blossom.nostr.build',
];

/** The user's own Blossom servers (kind 10063 `server` tags, https only); [] also when the lookup failed. */
export const getUserServers = async (ndk: NDK, pubkey: string): Promise<string[]> => {
  let userServers: string[] = [];
  try {
    const event = await ndk.fetchEvent({ kinds: [10063 as NDKKind], authors: [pubkey], limit: 1 });
    if (event)
      userServers = event.tags.filter((t) => t[0] === 'server').map((t) => serverUrl(t[1]) ?? '');
  } catch (e) {
    console.warn('Failed to fetch user blossom servers:', e);
  }
  return [...new Set(userServers.filter(Boolean))];
};

/** Where uploads go: the user's own servers, then the defaults. Never what Settings shows or saves. */
export const getBlossomServers = async (ndk: NDK, pubkey: string): Promise<string[]> => [
  ...new Set([...(await getUserServers(ndk, pubkey)), ...DEFAULT_BLOSSOM_SERVERS]),
];

const sha256Hex = async (bytes: Uint8Array<ArrayBuffer>) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export interface Uploaded {
  url: string;
  /** The hash of the bytes that went up (after the location was removed): use it, not the picked file's. */
  sha256: string;
  size: number;
  type: string;
  server: string;
  [key: string]: unknown;
}

/**
 * Uploads `file` to the first server that takes it. Throws with every server's reason when none did, and before
 * anything is signed when the file has a location that can't be removed.
 */
export const uploadToBlossom = async (
  ndk: NDK,
  file: File,
  servers?: string[],
  { fetch = globalThis.fetch.bind(globalThis) }: { fetch?: typeof globalThis.fetch } = {}
): Promise<Uploaded> => {
  if (!ndk.signer) throw new Error('You need to be signed in to upload.');
  const user = await ndk.signer.user();
  const targets = (servers ?? (await getBlossomServers(ndk, user.pubkey)))
    .map((s) => serverUrl(s))
    .filter((s): s is string => !!s);
  if (!targets.length) throw new Error('No https media server to upload to.');

  const bytes = withoutLocation(
    new Uint8Array(await file.arrayBuffer())
  ) as Uint8Array<ArrayBuffer>;
  const sha256 = await sha256Hex(bytes);
  const mime = file.type || 'application/octet-stream';

  const template = uploadAuthTemplate(sha256);
  const authEvent = new NDKEvent(ndk, { ...template, pubkey: user.pubkey });
  await authEvent.sign();
  if (
    authEvent.pubkey !== user.pubkey ||
    !authEvent.tags.some((t) => t[0] === 'x' && t[1] === sha256)
  )
    throw new Error('Your signer signed something else, so nothing was uploaded.');
  const auth = authHeader(authEvent.rawEvent());

  const errors: string[] = [];
  for (const server of targets) {
    try {
      // BUD-06: does it take this file? Only a real "no" (size, type, not allowed) skips the server.
      let no = '';
      try {
        const head = await fetch(`${server}/upload`, {
          method: 'HEAD',
          headers: {
            Authorization: auth,
            'X-SHA-256': sha256,
            'X-Content-Length': String(bytes.length),
            'X-Content-Type': mime,
          },
        });
        no = precheckAllows(head.status) ? '' : refusal(head, bytes.length);
      } catch {
        /* a pre-check that can't run (CORS, network) lets the upload say */
      }
      if (no) {
        errors.push(`${hostOf(server)}: ${no}`);
        continue;
      }
      const res = await fetch(`${server}/upload`, {
        method: 'PUT',
        headers: { Authorization: auth, 'Content-Type': mime },
        body: bytes,
      });
      if (!res.ok) {
        errors.push(`${hostOf(server)}: ${refusal(res, bytes.length)}`);
        continue;
      }
      const d = await res.json();
      // A BUD-02 descriptor always names the hash; no hash is as unproven as a wrong one.
      if (d?.sha256 !== sha256) {
        errors.push(
          `${hostOf(server)}: ${d?.sha256 ? 'sent back a different file' : "didn't confirm the file's hash"}`
        );
        continue;
      }
      const url = typeof d?.url === 'string' ? serverUrl(d.url, { keepPath: true }) : null;
      // A Blossom link names the blob's hash (BUD-01): one that doesn't could serve anything (Tron, PR 12).
      if (!url || !url.includes(sha256)) {
        errors.push(
          `${hostOf(server)}: ${url ? "its link doesn't name the file's hash" : 'no https link in its answer'}`
        );
        continue;
      }
      return { ...d, url, sha256, size: bytes.length, type: d.type || mime, server };
    } catch (e) {
      errors.push(`${hostOf(server)}: ${(e as Error)?.message ?? e}`);
    }
  }
  throw new Error(`No media server took it. ${errors.join(' · ')}`);
};
