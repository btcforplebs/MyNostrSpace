// A profile's Music tab: that person's songs on Nostr (their write relays, our music relays, your read relays).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type NDK from '@nostr-dev-kit/ndk';
import { useNostr } from '../../context/NostrContext';
import type { Song } from '../../lib/music/songs';
import { personSongs } from './nostrSongsRead';
import { NostrSongPlayer } from './NostrSongPlayer';
import { useSongQueue } from './songQueue';
import { NostrSongList } from './NostrSongList';
import './NostrMusic.css';

export const ProfileSongs = ({ ndk, pubkey }: { ndk: NDK | undefined; pubkey: string }) => {
  const { relays, user } = useNostr();
  const [got, setGot] = useState<{ pk: string; songs: Song[] } | null>(null);
  const q = useSongQueue();
  useEffect(() => {
    if (!ndk || !pubkey) return;
    let live = true;
    personSongs(ndk, pubkey, relays)
      .then((s) => live && setGot({ pk: pubkey, songs: s }))
      .catch(() => live && setGot({ pk: pubkey, songs: [] }));
    return () => {
      live = false;
    };
  }, [ndk, pubkey, relays]);

  const songs = got?.pk === pubkey ? got.songs : null;
  const own = user?.pubkey === pubkey;
  if (songs == null) return <div style={{ padding: '20px' }}>Looking for songs…</div>;
  return (
    <div className="nsong-section">
      {own && (
        <p>
          <Link className="nsong-btn nsong-publish-link" to="/music/publish">
            + Publish a song
          </Link>
        </p>
      )}
      {!songs.length ? (
        <div style={{ padding: '20px' }}>No songs on Nostr yet.</div>
      ) : (
        <>
          {q.current && (
            <NostrSongPlayer
              song={q.current}
              autoplay={q.autoplay}
              onNext={q.next}
              onPrev={q.prev}
              count={q.queue.length}
            />
          )}
          <NostrSongList songs={songs} current={q.current} onPlay={q.play} />
        </>
      )}
    </div>
  );
};
