// One mute list (kind 10000) read per account, shared by every useBlockList: it used to fetch and subscribe once per
// hook call (the home page alone had three). The store holds the newest list's p tags; the first listener starts the
// read, the last one stops it. Pure: the reader is passed in.

export interface MuteSource {
  /** Start reading `pubkey`'s mute list; `onList` gets each newer copy's muted pubkeys. -> stop */
  start(pubkey: string, onList: (pubkeys: Set<string>, createdAt: number) => void): () => void;
}

export interface MuteStore {
  subscribe(pubkey: string, listener: () => void): () => void;
  get(pubkey: string): Set<string>;
  /** A write just published this list (useBlockList.blockUser). */
  set(pubkey: string, pubkeys: Set<string>, createdAt: number): void;
  listeners(pubkey: string): number;
}

const EMPTY: Set<string> = new Set();

export function muteStore(source: MuteSource): MuteStore {
  const entries = new Map<
    string,
    { list: Set<string>; at: number; listeners: Set<() => void>; stop: (() => void) | null }
  >();
  const entry = (pk: string) => {
    let e = entries.get(pk);
    if (!e) {
      e = { list: EMPTY, at: -1, listeners: new Set(), stop: null };
      entries.set(pk, e);
    }
    return e;
  };
  const update = (pk: string, list: Set<string>, at: number) => {
    const e = entry(pk);
    if (at < e.at) return; // an older copy never replaces a newer one
    e.list = list;
    e.at = at;
    for (const l of [...e.listeners]) l();
  };
  return {
    subscribe(pk, listener) {
      const e = entry(pk);
      e.listeners.add(listener);
      if (!e.stop) e.stop = source.start(pk, (list, at) => update(pk, list, at));
      return () => {
        e.listeners.delete(listener);
        if (!e.listeners.size && e.stop) {
          e.stop();
          e.stop = null;
        }
      };
    },
    get: (pk) => entries.get(pk)?.list ?? EMPTY,
    set: (pk, list, at) => update(pk, list, at),
    listeners: (pk) => entries.get(pk)?.listeners.size ?? 0,
  };
}
