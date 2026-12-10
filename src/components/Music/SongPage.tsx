// One Nostr song: /music/song/<naddr>. Plays it, zaps it, shares it, shows its notes and the artist's other songs.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { nip19 } from 'nostr-tools';
import { Navbar } from '../Shared/Navbar';
import { SEO } from '../Shared/SEO';
import { useNostr } from '../../context/NostrContext';
import { useProfile } from '../../hooks/useProfile';
import type { Song } from '../../lib/music/songs';
import { songFromNaddr } from '../../lib/music/songShare';
import { personSongs, songByAddress } from './nostrSongsRead';
import { NostrSongPlayer } from './NostrSongPlayer';
import { artistName, useSongQueue } from './songQueue';
import { NostrSongList } from './NostrSongList';
import { SongZap } from './SongZap';
import { SongShare } from './SongShare';
import './MusicPage.css';
import './NostrMusic.css';

export const SongPage = () => {
  const { naddr } = useParams();
  const { ndk, relays } = useNostr();
  const a = songFromNaddr(naddr);
  const key = a ? `${a.kind}:${a.pubkey}:${a.d}` : '';
  const [song, setSong] = useState<Song | null | undefined>(undefined);
  const [more, setMore] = useState<Song[]>([]);
  const { profile } = useProfile(a?.pubkey);
  const q = useSongQueue();

  useEffect(() => {
    if (!ndk || !a) return;
    let live = true;
    setSong(undefined);
    songByAddress(ndk, a, relays)
      .then((s) => live && setSong(s))
      .catch(() => live && setSong(null));
    personSongs(ndk, a.pubkey, relays)
      .then((s) => live && setMore(s))
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ndk, key, relays]);

  const playing = q.current ?? song ?? null;
  const others = more.filter((s) => s.address !== song?.address);

  return (
    <div className="home-page-container mp-page-container">
      <div className="home-wrapper mp-wrapper">
        <Navbar />
        <SEO
          title={song ? `${song.title}${song.artist ? ` by ${song.artist}` : ''}` : 'Song'}
          description="A song on Nostr."
        />
        <div className="home-content mp-content">
          <p>
            <Link to="/music">&laquo; Back to Music</Link>
          </p>
          {!a ? (
            <p>That isn't a song link.</p>
          ) : song === undefined ? (
            <p className="nsong-muted">Looking for the song…</p>
          ) : song === null ? (
            <p>This song couldn't be found on its relays. It may have been deleted.</p>
          ) : (
            <div className="nsong-page">
              <h2 className="mp-section-header">{song.title}</h2>
              <div className="nsong-page-by">
                by{' '}
                <Link to={`/p/${nip19.npubEncode(song.pubkey)}`}>{artistName(song, profile)}</Link>
                {song.album ? ` · ${song.album}` : ''}
                {song.trackNumber ? ` · track ${song.trackNumber}` : ''}
              </div>
              <NostrSongPlayer
                song={playing}
                autoplay={q.autoplay}
                onNext={q.next}
                onPrev={q.prev}
                count={q.queue.length}
              />
              <div className="nsong-actions nsong-page-actions">
                <SongZap song={song} />
                <SongShare song={song} />
              </div>
              {song.hashtags.length > 0 && (
                <p className="nsong-muted">{song.hashtags.map((h) => `#${h}`).join(' ')}</p>
              )}
              {song.notes.trim() && <div className="nsong-notes">{song.notes}</div>}
              {others.length > 0 && (
                <div className="nsong-block">
                  <h3 className="nsong-subhead">More from {artistName(song, profile)}</h3>
                  <NostrSongList
                    songs={others}
                    current={q.current}
                    onPlay={(s, list) => q.play(s, list)}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
