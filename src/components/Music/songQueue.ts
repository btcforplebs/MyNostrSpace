// The song now playing and the list it was picked from, and how an artist is named on a row.
import { useCallback, useState } from 'react';
import type { Song } from '../../lib/music/songs';

/** The song now playing and the list it was picked from. */
export function useSongQueue() {
  const [queue, setQueue] = useState<Song[]>([]);
  const [index, setIndex] = useState(-1);
  const [autoplay, setAutoplay] = useState(false);
  const play = useCallback((song: Song, list: Song[]) => {
    const at = list.findIndex((s) => s.address === song.address);
    setQueue(at >= 0 ? list : [song, ...list]);
    setIndex(at >= 0 ? at : 0);
    setAutoplay(true);
  }, []);
  const step = useCallback(
    (by: number) => setIndex((i) => (queue.length ? (i + by + queue.length) % queue.length : -1)),
    [queue.length]
  );
  const current = index >= 0 ? (queue[index] ?? null) : null;
  return { current, queue, play, next: () => step(1), prev: () => step(-1), autoplay };
}

export const artistName = (song: Song, profile?: { name?: string; displayName?: string } | null) =>
  song.artist || profile?.displayName || profile?.name || `${song.pubkey.slice(0, 8)}…`;
