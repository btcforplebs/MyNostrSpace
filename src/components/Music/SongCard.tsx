// A song a note quotes (nostr:naddr of a kind 36787/31337) drawn as a playable card (Nostr Vault SongQuoteCard
// #3225): art, title, artist, a player, and a link to the song page.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useNostr } from '../../context/NostrContext';
import type { Song } from '../../lib/music/songs';
import { songFromNaddr, songPath } from '../../lib/music/songShare';
import { songByAddress } from './nostrSongsRead';
import './NostrMusic.css';

export default function SongCard({ naddr }: { naddr: string }) {
  const { ndk, relays } = useNostr();
  const a = songFromNaddr(naddr);
  const key = a ? `${a.kind}:${a.pubkey}:${a.d}` : '';
  const [song, setSong] = useState<Song | null | undefined>(undefined);
  const [linkAt, setLinkAt] = useState(0);
  useEffect(() => {
    if (!ndk || !a) return;
    let live = true;
    songByAddress(ndk, a, relays)
      .then((s) => live && setSong(s))
      .catch(() => live && setSong(null));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ndk, key]);

  if (!a) return null;
  if (!song)
    return (
      <Link className="nsong-card nsong-muted" to={songPath(naddr)}>
        {song === undefined ? '♫ Loading song…' : '♫ A song (not found)'}
      </Link>
    );
  const links = [song.audioUrl, ...song.fallbacks];
  return (
    <div className="nsong-card" onClick={(e) => e.stopPropagation()}>
      {song.art ? (
        <img className="nsong-card-art" src={song.art} alt="" referrerPolicy="no-referrer" />
      ) : (
        <div className="nsong-card-art nsong-art-empty" aria-hidden="true">
          ♫
        </div>
      )}
      <div className="nsong-card-body">
        <Link className="nsong-title" to={songPath(naddr)}>
          {song.title}
        </Link>
        {song.artist && <div className="nsong-sub">{song.artist}</div>}
        <audio
          key={links[linkAt]}
          src={links[linkAt]}
          controls
          preload="none"
          className="nsong-audio"
          onError={() => linkAt + 1 < links.length && setLinkAt(linkAt + 1)}
        />
      </div>
    </div>
  );
}
