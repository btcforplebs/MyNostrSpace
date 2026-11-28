// A kind 0 (NIP-01/NIP-24) content built from the raw copy on the relays plus only the fields the form changed.
// NDK's parsed profile is not a kind 0: it uses `displayName` for `display_name`, and carries `profileEvent` (the
// whole old event as a string) and `created_at`; writing it back grows the event each save and drops nothing it
// doesn't know. Pure functions only (tested with `node --test`).

/** Form field -> spec key. */
export const PROFILE_FIELDS: Record<string, string> = {
  name: 'name',
  displayName: 'display_name',
  image: 'picture',
  picture: 'picture',
  about: 'about',
  banner: 'banner',
  website: 'website',
  nip05: 'nip05',
  lud06: 'lud06',
  lud16: 'lud16',
};

/** Keys NDK adds to its parsed profile that never belong in a kind 0's content. */
const NOT_CONTENT = ['profileEvent', 'created_at'];

type Fields = Record<string, unknown>;

/** The spec keys whose value the form changed from what the page loaded, with the new value. */
export function changedFields(
  loaded: Fields | null | undefined,
  form: Fields
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [field, key] of Object.entries(PROFILE_FIELDS)) {
    if (!(field in form)) continue;
    const now = form[field] ?? '';
    const was = loaded?.[field] ?? '';
    if (typeof now === 'string' && now !== was) out[key] = now;
  }
  return out;
}

/** The raw content's object, or {} when it isn't a JSON object. */
export function parseProfileContent(raw: string | undefined): Fields {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Fields) : {};
  } catch {
    return {};
  }
}

/**
 * The new kind 0 content: every key of `raw` kept (unknown ones too), NDK-only keys removed, a stray camelCase
 * `displayName` (written by earlier saves) moved to `display_name`, then `changes` (spec keys) applied. A changed
 * picture also updates a legacy `image` key when the raw copy has one, so other apps don't show the old picture.
 */
export function serializeProfile(raw: string | undefined, changes: Record<string, string>): string {
  const out: Fields = { ...parseProfileContent(raw) };
  for (const k of NOT_CONTENT) delete out[k];
  if ('displayName' in out) {
    if (out.display_name === undefined) out.display_name = out.displayName;
    delete out.displayName;
  }
  for (const [key, value] of Object.entries(changes)) {
    out[key] = value;
    if (key === 'picture' && 'image' in out) out.image = value;
  }
  return JSON.stringify(out);
}
