# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install          # requires legacy-peer-deps (set via .npmrc) for React 19 compat
npm run dev           # Vite dev server
npm run build         # tsc -b && vite build (type-check then bundle)
npm run lint          # eslint .
npm run format        # prettier --write .
npm run format:check  # prettier --check .
npm run preview       # preview a production build locally
npm test              # node --test test/ (Node 22.18+ runs the .ts tests directly; --test-force-exit because NDK keeps timers alive; --test-timeout so a hang fails)
```

Tests live in `test/` and cover the pure Nostr helpers in `src/utils/` (list-safety rules for kind 3/10000/10002/10050 writes, kind 0 serialization). Keep tested utils free of NDK/React imports and import siblings with an explicit `.ts` extension so `node --test` can load them.

Relays: every relay set lives in `src/config/relays.json` (read by `src/utils/relay.ts` and by `server.js`); a `wss://` literal elsewhere fails `test/relayConfig.test.ts`. `src/lib/relays/` holds the relay rules (connect gate with dead hosts + failure cool-down, damus request budget, hidden-tab parking, resume of live subscriptions after a reconnect, NIP-42 AUTH once per connection on auth-required) wired into NDK by `attachRelayPlumbing` in `NostrContext`. `search` relays are proven NIP-50 relays, connected only when someone searches. Count, search and stranger-named relays for a linked address are asked through `src/lib/relays/asidePool.ts`, never added to `ndk.pool`: feeds and a bare `publish()` go to every relay connected there. Screens read with `fetchEventsSettled` (settles when half the relays answered or 1.5 s after the first); paging and reads that feed a write keep `ndk.fetchEvents`.

Requests (`src/lib/requests/`): profile lookups go through `wantProfiles`/profileCache (one batched kind 0 REQ, 50 ms window, ≤200 authors); author lists over 250 split into several filters of one REQ (`authorFilters`); several one-shot filters go out as one REQ and come back split (`splitByFilter`); the feed and media lists cap at 500 (`capNotes` for live joins, `capOlder` for load-more); one shared mute-list read (`muteStore`); profile stats use NIP-45 COUNT (`countOn`) before counting events. A subscription opened outside an effect is wrapped in `track()` from `useSubscriptionScope`; `test/subscriptions.test.ts` fails on any `ndk.subscribe` that is never stopped.

Relays page (`/relays?r=<relay>`, `src/components/Relays/`): reads ONE relay on its own nostr-tools socket (`useRelayPaper`), not the app's NDK pool (NDK drops a temporary relay after 30 s even mid-subscription, and would offer it to other reads) and not the IndexedDB cache; events still pass `verifyRelayEvent`. Kind → section and story fields are in `src/lib/paper/sections.ts`, the live "N new stories" queue in `src/lib/paper/storyQueue.ts` (tests: `test/paper*.test.ts`). Suggested relays are `paper` in `relays.json`.

Music (`/music`, `src/components/Music/`, pure rules in `src/lib/music/`): Wavlake's chart plus songs on Nostr (kinds 36787/31337, ported from Nostr Vault web's Music tab). Follows' and own songs are read from each author's NIP-65 write relays plus `music` in `relays.json` (`musicFallback` only for follows with nothing elsewhere), one subscription per relay (`querySongsOn`). Songs play in an HTML5 `<audio>` that falls back through the song's Blossom mirrors; zaps name the song (`a` tag) and honour NIP-57 `zap` split tags; `/music/song/<naddr>` is a song's page and a quoted song naddr in a note draws as `SongCard`. `/music/publish` uploads once to the first public server on the user's media list, BUD-04-mirrors to the rest, then signs a kind 36787 (`test/music.test.ts`).

Note media (`src/lib/content/`): `linkKind` decides what a bare link is drawn as (picture, video, `.mp3` player), `attachedMedia` finds imeta pictures/videos the text doesn't show (`AttachedMedia` in `RichTextRenderer.tsx`), `markdownImageParts` reads `![alt](url)` in blog bodies only (http(s) only, never HTML), and `addressPath` is where a `nostr:naddr` opens (blog, live, else `/thread/<naddr>`). `profileVideos` (`profileVideos.ts`) is both a profile's video list and whether its Videos tab shows. `findAddress` (`src/lib/requests/findEvent.ts`) asks the link's relay hints and the author's write relays only when the app's relays miss, and gives null ("not found") only once every relay answered, failed or timed out: never look one event up with a bare `ndk.fetchEvent` on a direct link, it gives up while relays are still connecting.

Account + verification (`src/lib/account/`, `src/lib/verify/`): account data in localStorage goes under `mns:<pubkey>:` (`accountKey`) and `forgetAccount` wipes it at sign-out; other tabs reload on `onSignedOutElsewhere`. The account's kinds 0/3/10002/10006 are asked once at startup (`accountEvents`) and shared; the follow list gets 3 s, then `withLateRetry` reopens the feeds when it lands. Every relay event passes `verifyRelayEvent` (id recomputed + sig, wasm when loaded, repeats known by id+sig) in front of `ndk.subManager.dispatchEvent` — NDK's own check never compares the id.

Own-list writes (kind 3 / 10000 / 10002 / 10050) must go through `writeSafeList` (`src/utils/safeListWrite.ts`), never a bare `NDKEvent.publish()`: a replaceable list replaces the whole list, and a stale or missing base wipes it. Edit Profile's whole-event saves (Top 8 = kind 30000 `d=top8`, extended details = kind 30001 `d=mynostrspace_v1`) and Customize Design's CSS (kind 30078 `d=mynostrspace_layout`, Save locked until it has loaded, blank CSS refused) go through `saveOwnAddressable` (`src/utils/addressableWrite.ts`, rule in `src/utils/addressable.ts`): built on the copy the page loaded and refused when the relays hold another one or never answered (`test/editProfile.test.ts`).

Docker: `docker-compose up --build -d` serves the production build via `server.js` on port 6767 (multi-stage `Dockerfile`). `security.js` holds the Content-Security-Policy, security headers and cache rules that `server.js` sends (hashed `/assets` immutable, HTML `no-cache`); `index.html`'s meta CSP and `nginx.conf` (not used by the Dockerfile) must match it, and `test/security.test.ts` checks both. The CSP has no `'unsafe-eval'`: NDK's emitter is aliased to tseep's eval-free build in `vite.config.ts`.

CI (`.github/workflows/ci.yml`): `npm run lint` (errors fail, React Compiler advisories are warnings), `npm run format:check`, `npm run build`, `npm run test:ci` (fails on any skipped/todo test). `test/support/fakeRelay.ts` is an in-process relay for socket-level tests.

## Architecture

This is a client-heavy React 19 + TypeScript SPA (Vite) that recreates a MySpace-style social network entirely on top of the **Nostr protocol** — there is no app-specific backend/database; all data (profiles, posts, follows, DMs, badges, etc.) is read from and written to Nostr relays.

- **`src/context/NostrContext.tsx`** is the root of the app's data layer. It owns a single long-lived `NDK` instance (from `@nostr-dev-kit/ndk`) with an IndexedDB cache adapter (`ndk-cache-dexie`, db name `mynostrspace-ndk-cache`), the user's relay list (persisted to `localStorage` under `mynostrspace_relays`), and auth state. Consume it via the `useNostr()` hook rather than reaching for NDK directly.
- **Auth has two paths**, both funnelled through `NostrContext`:
  - NIP-07 browser extension signing (`NDKNip07Signer`), auto-restored on load if `mynostrspace_pubkey` is in `localStorage`.
  - NIP-46 remote signer/"bunker" (`src/lib/nip46-client.ts`), auto-reconnected from `mynostrspace_semiconnected_bunker`. Login state, relay list, and cached DM plaintext are all persisted client-side and explicitly purged on `logout()` — cross-account leakage of decrypted DMs is treated as a real risk here (see `clearAllMessages()`).
- **Routing/pages**: `src/App.tsx` route-lazy-loads one page component per feature area under `src/components/<Feature>/` (Profile, Messages, Rooms, Music, Film, Marketplace, Calendar, Badges, Live, etc.). Vendor code is manually chunked in `vite.config.ts` (`react-vendor`, `nostr-vendor`) specifically to keep the logged-out `LandingPage`'s first paint light.
- **Data fetching** is hook-driven: `src/hooks/` has one hook per subscription/query concern (`useFeedSubscription`, `useProfile`, `useFollows`, `useMessages`, `useNotificationSubscription`, etc.), generally wrapping NDK subscriptions plus the caches in `src/hooks/profileCache.ts` / `statsCache.ts` and `src/services/messageCache.ts`.
- **`src/utils/`** holds Nostr protocol details split out from UI/hooks: `nip44.ts`/`nip17.ts` (encrypted DMs), `signerEncryption.ts`, `relay.ts` (relay list filtering — `ALL_INITIAL_RELAYS`/`filterRelays`, used by `NostrContext`), `publishWithDiscovery.ts`, `mentions.ts`, `blockedUsers.ts`.
- **`src/services/blossom.ts`** handles media uploads via the Blossom protocol (profile backgrounds, photos, etc.).
- **Server-side rendering shim**: `server.js` is _not_ a real SSR server — it serves the static `dist/` build with a per-URL `<head>` from `seo.js`: title, description, canonical, robots (noindex + `X-Robots-Tag` on DMs/settings/edit/search, 404 for unknown paths), Open Graph/Twitter and JSON-LD. Only allowed search and link-preview crawlers (`ALLOWED_CRAWLERS`) get profile/note/article/stream text from relays (`serverPreview` pool, cached an hour); every other crawler gets a 403, and `public/robots.txt` must equal `robotsTxt()`. `/sitemap.xml` is generated (public pages + profiles/articles an allowed crawler's lookup found; `SEO_STATE_FILE` keeps them across deploys). URL relay hints are never dialled. Everything from Nostr is escaped in `renderHead`; `test/seo.test.ts` covers it, and every `src/App.tsx` route must be known to `routeFor`.
- Custom per-profile theming (CSS editor, "Classic MySpace/Matrix/Y2K Glitter/Emo/GeoCities/Cyberpunk" presets) lives under `src/components/Customization/`.
