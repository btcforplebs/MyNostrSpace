import { nip19 } from 'nostr-tools';
import type { Addressed } from './newest.ts';

/** Nostr Nests (its ROOM_APPS id): the one room app that refuses to be framed. */
export const NESTS_ID = 'nostrnests';

/** A room's own page on nostrnests.com, which names rooms by naddr (a bare room id opens nothing there). */
export const nestsRoomUrl = (e: Addressed) =>
  `https://nostrnests.com/room/${nip19.naddrEncode({
    kind: e.kind ?? 30312,
    pubkey: e.pubkey,
    identifier: e.tags.find((t) => t[0] === 'd')?.[1] ?? '',
  })}`;
