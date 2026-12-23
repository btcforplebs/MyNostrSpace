// A kind 0 (NIP-01/NIP-24) content built from the raw copy on the relays plus only the fields the form changed.
// NDK's parsed profile is not a kind 0: it uses `displayName` for `display_name`, and carries `profileEvent` (the
// whole old event as a string) and `created_at`; writing it back grows the event each save and drops nothing it
// doesn't know. Pure functions only (tested with `node --test`).
import type { Refusal } from './listSafety.ts';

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

/**
 * Whether the profile form may be saved over the kind 0 the relays hold now (`base`, from a trusted read), or why
 * not. Compared by created_at, never by id: NDK's parsed profile takes `profileEvent` from the content when the
 * content has one (old MyNostrSpace saves nested the previous event there), so its id can be an older event's.
 * NDK sets `created_at` from the real event after reading the content.
 */
export function profileSaveRefusal(
  base: { created_at: number } | undefined,
  loaded: { created_at?: unknown } | null
): Refusal | null {
  if (!loaded)
    return base
      ? {
          code: 'notLoaded',
          text: 'Your profile had not loaded when you saved, so saving would have replaced it. It has been reloaded; make your change again. Nothing was changed.',
        }
      : null;
  if (!base)
    return {
      code: 'relays',
      text: "Your profile wasn't found on your relays just now, so nothing was changed. Try again shortly.",
    };
  if (typeof loaded.created_at !== 'number' || base.created_at > loaded.created_at)
    return {
      code: 'changed',
      text: 'Your profile changed in another app since this page loaded. It has been reloaded; make your change again. Nothing was changed.',
    };
  // The relay with the copy the page loaded isn't answering. Building on the older one would undo the newer edits.
  if (base.created_at < loaded.created_at)
    return {
      code: 'older',
      text: "A relay is missing: the ones that answered don't have your newest profile, only an older one. Nothing was changed, and your edits are still here. Try again when it's back.",
    };
  return null;
}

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
