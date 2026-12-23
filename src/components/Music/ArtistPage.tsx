import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Navbar } from '../Shared/Navbar';
import { fallbackOnce } from '../../lib/media/pictures';
import { WavlakePlayer } from './WavlakePlayer';
import { artistTracks, type WavlakeTrack } from '../../lib/music/artistTracks';
import './MusicPage.css';

interface ArtistData {
  id: string;
  name: string;
  bio?: string;
  artistArtUrl?: string;
  artistHeaderUrl?: string;
  tracks: any[];
}

export const ArtistPage = () => {
  const { artistId } = useParams<{ artistId: string }>();
  const [artist, setArtist] = useState<ArtistData | null>(null);
  const [tracks, setTracks] = useState<WavlakeTrack[]>([]);
  const [loading, setLoading] = useState(true);
  // By id: albums land in any order, and one landing above the playing track moves its place in the list.
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(null);
  const [shouldAutoplay, setShouldAutoplay] = useState(false);

  useEffect(() => {
    if (!artistId) return;
    const page = new AbortController();
    const get = async (path: string) => {
      const res = await fetch(`https://wavlake.com/api/v1/content/${path}`, {
        signal: page.signal,
      });
      if (!res.ok) throw new Error(`Wavlake answered ${res.status} for ${path}`);
      return res.json();
    };
    const show = (list: WavlakeTrack[]) => {
      if (page.signal.aborted) return;
      setTracks(list);
      // The first track shown stays the one in the player.
      setCurrentTrackId((id) => id ?? list[0]?.id ?? null);
      if (list.length > 0) setLoading(false);
    };

    const fetchArtist = async () => {
      const data = await get(`artist/${artistId}`);
      if (page.signal.aborted) return;
      setArtist(data);
      if (!Array.isArray(data.albums)) return show(artistTracks(data));
      // Each album's tracks show as it arrives, in the artist's own album order; one that fails is left out.
      const albums: unknown[] = data.albums.map(() => null);
      await Promise.all(
        data.albums.map(async (album: { id: string }, i: number) => {
          try {
            albums[i] = await get(`album/${album.id}`);
            show(artistTracks(data, albums));
          } catch (err) {
            if (!page.signal.aborted) console.warn('Failed to fetch album', album.id, err);
          }
        })
      );
    };

    setLoading(true);
    setArtist(null);
    setTracks([]);
    setCurrentTrackId(null);
    setShouldAutoplay(false);
    fetchArtist()
      .catch((err) => {
        if (!page.signal.aborted) console.error('Failed to fetch artist', err);
      })
      .then(() => {
        if (!page.signal.aborted) setLoading(false);
      });
    return () => page.abort();
  }, [artistId]);

  const currentTrackIndex = Math.max(
    0,
    tracks.findIndex((t) => t.id === currentTrackId)
  );

  const handleTrackSelect = (index: number) => {
    setCurrentTrackId(tracks[index].id);
    setShouldAutoplay(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (loading) {
    return (
      <div className="home-page-container mp-page-container">
        <div className="home-wrapper mp-wrapper">
          <Navbar />
          <div className="home-content mp-content" style={{ textAlign: 'center', padding: '50px' }}>
            Loading Artist...
          </div>
        </div>
      </div>
    );
  }

  if (!artist) {
    return (
      <div className="home-page-container mp-page-container">
        <div className="home-wrapper mp-wrapper">
          <Navbar />
          <div className="home-content mp-content" style={{ textAlign: 'center', padding: '50px' }}>
            Artist not found.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="home-page-container mp-page-container">
      <div className="home-wrapper mp-wrapper">
        <Navbar />

        <div className="home-content mp-content">
          <div className="artist-header-section">
            {artist.artistHeaderUrl && (
              <div className="artist-banner">
                <img src={artist.artistHeaderUrl} alt="" className="banner-img" />
              </div>
            )}
            <div className="artist-info-bar">
              <img
                src={artist.artistArtUrl || `https://robohash.org/${artist.id}.png?set=set4`}
                alt=""
                className="artist-avatar"
              />
              <div className="artist-text">
                <h2 className="mp-section-header">{artist.name}</h2>
                {artist.bio && <p className="artist-bio">{artist.bio}</p>}
              </div>
            </div>
          </div>

          {tracks.length > 0 && (
            <div className="sticky-player-container">
              <WavlakePlayer
                tracks={tracks}
                currentTrackIndex={currentTrackIndex}
                onTrackSelect={(index) => setCurrentTrackId(tracks[index].id)}
                hidePlaylist={true}
                autoplay={shouldAutoplay}
              />
            </div>
          )}

          <div className="music-grid">
            {tracks.map((track, index) => (
              <div
                key={track.id}
                className={`music-card ${currentTrackIndex === index ? 'active-track' : ''}`}
                onClick={(e) => {
                  // Prevent playback if clicking a link
                  if ((e.target as HTMLElement).tagName === 'A') return;
                  handleTrackSelect(index);
                }}
              >
                <div className="album-art-wrapper">
                  <img
                    src={track.albumArtUrl || `https://robohash.org/${track.id}.png?set=set4`}
                    alt={`${track.title} Album Art`}
                    className="album-art"
                    onError={fallbackOnce(`https://robohash.org/${track.id}.png?set=set4`)}
                  />
                  <div
                    className="card-overlay"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleTrackSelect(index);
                    }}
                  >
                    <button className="play-overlay-btn">Play</button>
                  </div>
                </div>
                <div className="track-info">
                  <Link to={`/music/track/${track.id}`} className="track-title" title={track.title}>
                    {track.title}
                  </Link>
                  <div className="card-actions">{/* Removed redundant buttons */}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
