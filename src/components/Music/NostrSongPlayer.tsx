// The player for Nostr songs: one HTML5 <audio> with the browser's own controls (Safari and Chrome both play the
// mp3/m4a/ogg links songs carry), the song's Blossom mirrors tried in turn when a link won't play, next song on end.
// Only one audio plays on the page at a time: starting this pauses any other <audio> (the Wavlake player) and the
// other way round.
import { useEffect, useRef, useState } from 'react';
import { artistName } from './songQueue';
import { Link } from 'react-router-dom';
import { nip19 } from 'nostr-tools';
import type { Song } from '../../lib/music/songs';
import { songNaddr, songPath } from '../../lib/music/songShare';
import { MUSIC_RELAYS } from './nostrSongsRead';
import { useProfile } from '../../hooks/useProfile';
import './WavlakePlayer.css';
import './NostrMusic.css';

/** Pause every other <audio> on the page when one starts. */
function useOneAtATime() {
  useEffect(() => {
    const onPlay = (e: Event) => {
      document.querySelectorAll('audio').forEach((a) => {
        if (a !== e.target && !a.paused) a.pause();
      });
    };
    document.addEventListener('play', onPlay, true);
    return () => document.removeEventListener('play', onPlay, true);
  }, []);
}

export function NostrSongPlayer({
  song,
  autoplay,
  onNext,
  onPrev,
  count = 1,
}: {
  song: Song | null;
  autoplay: boolean;
  onNext?: () => void;
  onPrev?: () => void;
  count?: number;
}) {
  useOneAtATime();
  const audio = useRef<HTMLAudioElement>(null);
  const [linkAt, setLinkAt] = useState(0);
  const [failed, setFailed] = useState(false);
  const { profile } = useProfile(song?.pubkey) ?? {};
  const [shownFor, setShownFor] = useState<string | null>(null);
  // A new song starts at its first link.
  if (song && shownFor !== song.address) {
    setShownFor(song.address);
    setLinkAt(0);
    setFailed(false);
  }
  const links = song ? [song.audioUrl, ...song.fallbacks] : [];
  const src = links[linkAt];

  useEffect(() => {
    if (!autoplay || !src || !audio.current) return;
    audio.current.play().catch(() => {
      /* the browser wants a tap first: the controls are there */
    });
  }, [src, autoplay]);

  if (!song) return null;
  const naddr = songNaddr(song.address, MUSIC_RELAYS);
  return (
    <div className="nsong-player retro-player-box" aria-label="Now playing">
      <div className="player-top">
        <div className="player-brand">MyNostrSpace Music · on Nostr</div>
        <div className="player-controls-dots">
          <span>_</span>
          <span>□</span>
          <span>X</span>
        </div>
      </div>
      <div className="nsong-player-body">
        {song.art ? (
          <img className="nsong-player-art" src={song.art} alt="" referrerPolicy="no-referrer" />
        ) : (
          <div className="nsong-player-art nsong-art-empty" aria-hidden="true">
            ♫
          </div>
        )}
        <div className="nsong-player-text">
          <div className="nsong-player-title">
            {naddr ? <Link to={songPath(naddr)}>{song.title}</Link> : song.title}
          </div>
          <div className="nsong-player-artist">
            <Link to={`/p/${nip19.npubEncode(song.pubkey)}`}>{artistName(song, profile)}</Link>
            {song.album ? ` · ${song.album}` : ''}
          </div>
          {song.isPreview && <div className="nsong-note">Preview only</div>}
          {failed && <div className="nsong-note">This song won't play from any of its links.</div>}
        </div>
      </div>
      <audio
        ref={audio}
        key={src ?? 'none'}
        src={src}
        controls
        preload="metadata"
        className="nsong-audio"
        onError={() => {
          if (linkAt + 1 < links.length) setLinkAt(linkAt + 1);
          else setFailed(true);
        }}
        onEnded={() => count > 1 && onNext?.()}
      />
      {count > 1 && (
        <div className="nsong-player-steps">
          <button type="button" onClick={onPrev}>
            |&lt; Prev
          </button>
          <button type="button" onClick={onNext}>
            Next &gt;|
          </button>
        </div>
      )}
    </div>
  );
}
