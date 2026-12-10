// A list of Nostr songs: art, title (to the song page), artist (to their profile), length, Play, Zap and Share.
import { Link } from 'react-router-dom';
import { nip19 } from 'nostr-tools';
import { clock, type Song } from '../../lib/music/songs';
import { songNaddr, songPath } from '../../lib/music/songShare';
import { useProfile } from '../../hooks/useProfile';
import { MUSIC_RELAYS } from './nostrSongsRead';
import { artistName } from './songQueue';
import { SongZap } from './SongZap';
import { SongShare } from './SongShare';

function Row({ song, playing, onPlay }: { song: Song; playing: boolean; onPlay: () => void }) {
  const { profile } = useProfile(song.pubkey);
  const naddr = songNaddr(song.address, MUSIC_RELAYS);
  return (
    <li className={`nsong-row${playing ? ' playing' : ''}`}>
      <button
        type="button"
        className="nsong-cover"
        onClick={onPlay}
        aria-label={`Play ${song.title}`}
      >
        {song.art ? (
          <img src={song.art} alt="" loading="lazy" referrerPolicy="no-referrer" />
        ) : (
          <span className="nsong-art-empty" aria-hidden="true">
            ♫
          </span>
        )}
        <span className="nsong-play" aria-hidden="true">
          {playing ? '♫' : '▶'}
        </span>
      </button>
      <div className="nsong-text">
        {naddr ? (
          <Link className="nsong-title" to={songPath(naddr)} title={song.title}>
            {song.title}
          </Link>
        ) : (
          <span className="nsong-title">{song.title}</span>
        )}
        <span className="nsong-sub">
          <Link to={`/p/${nip19.npubEncode(song.pubkey)}`}>{artistName(song, profile)}</Link>
          {song.album ? ` · ${song.album}` : ''}
          {song.duration ? ` · ${clock(song.duration)}` : ''}
          {song.isPreview ? ' · preview' : ''}
        </span>
        <span className="nsong-actions">
          <SongZap song={song} />
          <SongShare song={song} />
        </span>
      </div>
    </li>
  );
}

export function NostrSongList({
  songs,
  current,
  onPlay,
}: {
  songs: Song[];
  current: Song | null;
  onPlay: (song: Song, list: Song[]) => void;
}) {
  return (
    <ul className="nsong-list">
      {songs.map((s) => (
        <Row
          key={s.address}
          song={s}
          playing={current?.address === s.address}
          onPlay={() => onPlay(s, songs)}
        />
      ))}
    </ul>
  );
}
