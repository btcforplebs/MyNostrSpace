import { useEffect, useState, useRef, useCallback } from 'react';
import { useNostr } from '../../context/NostrContext';
import type { NDKEvent, NDKFilter } from '@nostr-dev-kit/ndk';
import NDK, { NDKSubscriptionCacheUsage } from '@nostr-dev-kit/ndk';
import ReactPlayer from 'react-player';
import { Navbar } from '../Shared/Navbar';
import { fallbackOnce } from '../../lib/media/pictures';
import './FilmPage.css';
import { APP_RELAYS } from '../../utils/relay';

// Castr Movie Curator NPUB
const MOVIE_PUBKEY = '5cd5f8052c6791e4879f0e4db913465d711d5f5fe0c0ab99049c6064c5a395a2';

// Critical relays for movie content
const FILM_RELAYS = APP_RELAYS.FILM;

const NO_POSTER =
  'data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20300%20450%22%3E%3Crect%20fill%3D%22%23ccc%22%20width%3D%22300%22%20height%3D%22450%22%2F%3E%3Ctext%20fill%3D%22%23777%22%20font-family%3D%22sans-serif%22%20font-size%3D%2230%22%20x%3D%2250%25%22%20y%3D%2250%25%22%20text-anchor%3D%22middle%22%3ENo%20Poster%3C%2Ftext%3E%3C%2Fsvg%3E';

/** How long the page says it is loading while no relay has answered. */
const NO_ANSWER_MS = 12_000;

interface Movie {
  id: string;
  title: string;
  year: string;
  poster: string;
  videoUrl: string;
  event: NDKEvent;
}

const cleanVideoUrl = (url: string): string => {
  try {
    // eslint-disable-next-line no-control-regex
    const decoded = decodeURIComponent(url).replace(/\u0000/g, '');
    return encodeURI(decoded);
  } catch {
    console.warn('Failed to clean video URL:', url);
    return encodeURI(url);
  }
};

const parseMovieEvent = (event: NDKEvent): Movie | null => {
  const content = event.content;

  // Relaxed regex to match more formats, but still look for Title (Year) pattern
  // roughly match start of line, some text, then (Year)
  const titleMatch = content.match(/^(.*?)\s*\((\d{4})\)/m);

  if (!titleMatch) return null;

  const title = titleMatch[1].trim();
  const year = titleMatch[2];

  let poster = '';
  // Look for image extensions
  const imgMatch = content.match(/https?:\/\/\S+\.(?:jpg|jpeg|png|webp)/i);
  if (imgMatch) {
    poster = imgMatch[0];
  }

  let videoUrl = '';
  // Priority 1: 'r' tags with .mp4 or archive.org
  const rTags = event.tags.filter((t) => t[0] === 'r');
  const videoTag = rTags.find((t) => t[1].endsWith('.mp4') || t[1].includes('archive.org'));

  if (videoTag) {
    videoUrl = videoTag[1];
  } else {
    // Priority 2: In-content link
    const vidMatch = content.match(/https?:\/\/\S+\.(?:mp4|m3u8)/i);
    if (vidMatch) {
      videoUrl = vidMatch[0];
    }
  }

  if (!videoUrl) return null;

  return {
    id: event.id,
    title,
    year,
    poster,
    videoUrl: cleanVideoUrl(videoUrl),
    event,
  };
};

export const FilmPage = () => {
  const { ndk } = useNostr();
  const [movies, setMovies] = useState<Movie[]>([]);
  const [loading, setLoading] = useState(true);
  const [noAnswer, setNoAnswer] = useState(false);
  const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null);
  const mountedRef = useRef(true);

  const fetchMovies = useCallback((ndk: NDK) => {
    const filter: NDKFilter = {
      authors: [MOVIE_PUBKEY],
      kinds: [1], // Text notes containing movie info
      limit: 2000, // Significantly increased limit
    };

    // Open until the page is left: closing on EOSE ended the read once the relays without films had answered, before
    // slower ones sent theirs. CACHE_FIRST shows the last visit's films at once.
    const sub = ndk.subscribe(filter, {
      closeOnEose: false,
      cacheUsage: NDKSubscriptionCacheUsage.CACHE_FIRST,
    });

    // Batch updates to prevent UI freezing
    let eventBuffer: Movie[] = [];
    let isUpdatePending = false;

    const flushBuffer = () => {
      if (!mountedRef.current) return;
      setNoAnswer(false);
      if (eventBuffer.length === 0) {
        // Called on EOSE too — just clear the spinner (no-op if already false).
        setLoading(false);
        return;
      }

      // React may run the update after the buffer is emptied: it reads this copy.
      const batch = eventBuffer;
      eventBuffer = [];
      isUpdatePending = false;
      setMovies((prev) => {
        const held = new Set(prev.map((m) => m.id));
        const added = batch.filter((m) => !held.has(m.id) && held.add(m.id));
        if (added.length === 0) return prev;
        return [...prev, ...added].sort(
          (a, b) => (b.event.created_at || 0) - (a.event.created_at || 0)
        );
      });

      setLoading(false); // First batch received, stop loading spinner
    };

    sub.on('event', (event: NDKEvent) => {
      // console.log('DEBUG: Event received', event.id);
      const movie = parseMovieEvent(event);
      if (movie) {
        eventBuffer.push(movie);
        if (!isUpdatePending) {
          isUpdatePending = true;
          setTimeout(flushBuffer, 500); // Debounce updates
        }
      }
    });

    sub.on('eose', () => {
      flushBuffer();
    });

    return sub;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let sub: ReturnType<typeof fetchMovies> | undefined;

    if (ndk) {
      // Ensure we are connected to the film relays
      FILM_RELAYS.forEach((url) => {
        try {
          ndk.addExplicitRelay(url, undefined);
        } catch (e) {
          console.warn(`Failed to add relay ${url}:`, e);
        }
      });

      sub = fetchMovies(ndk);
    }
    // The request stays open: films a slow relay sends later still show.
    const timer = setTimeout(() => setNoAnswer(true), NO_ANSWER_MS);

    return () => {
      mountedRef.current = false;
      clearTimeout(timer);
      if (sub) sub.stop();
    };
  }, [fetchMovies, ndk]);

  return (
    <div className="home-page-container fp-page-container">
      <div className="home-wrapper fp-wrapper">
        <Navbar />

        <div className="home-content fp-content">
          <div
            className="fp-header-row"
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
          >
            <h2 className="section-header">My Private Movie Collection</h2>
            {!loading && <div style={{ color: '#666' }}>Found {movies.length} films</div>}
          </div>

          {loading && movies.length === 0 ? (
            noAnswer ? (
              <div role="alert">
                The films couldn't be loaded: no relay answered. Try again in a while.
              </div>
            ) : (
              <div className="loading-spiral">Loading latest films...</div>
            )
          ) : (
            <div className="film-grid">
              {movies.map((movie) => (
                <div key={movie.id} className="film-card" onClick={() => setSelectedMovie(movie)}>
                  <div className="film-poster-wrapper">
                    {movie.poster ? (
                      <img
                        src={movie.poster}
                        alt={movie.title}
                        className="film-poster"
                        loading="lazy"
                        onError={fallbackOnce(NO_POSTER)}
                      />
                    ) : (
                      <div className="film-poster-placeholder">
                        <span>{movie.title}</span>
                      </div>
                    )}
                  </div>
                  <div className="film-info">
                    <h3 className="film-title">{movie.title}</h3>
                    <div className="film-year">{movie.year}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {selectedMovie && (
        <div className="film-modal-overlay" onClick={() => setSelectedMovie(null)}>
          <div className="film-modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="film-modal-header">
              <h3>
                {selectedMovie.title} ({selectedMovie.year})
              </h3>
              <button className="close-modal-btn" onClick={() => setSelectedMovie(null)}>
                ×
              </button>
            </div>
            <div className="film-player-wrapper">
              {selectedMovie.videoUrl.match(/\.(mp4|webm|ogg)$/i) ? (
                <video
                  src={selectedMovie.videoUrl}
                  className="film-player"
                  width="100%"
                  height="100%"
                  controls
                  autoPlay
                  playsInline
                >
                  Your browser does not support the video tag.
                </video>
              ) : selectedMovie.videoUrl.includes('archive.org') &&
                !selectedMovie.videoUrl.match(/\.mp4$/) ? (
                <iframe
                  src={selectedMovie.videoUrl.replace('/details/', '/embed/')}
                  className="film-player"
                  width="100%"
                  height="100%"
                  frameBorder="0"
                  allowFullScreen
                  title={selectedMovie.title}
                />
              ) : (
                <ReactPlayer
                  // @ts-expect-error ReactPlayer types are notoriously tricky with strict mode
                  url={selectedMovie.videoUrl}
                  className="film-player"
                  width="100%"
                  height="100%"
                  controls
                  playing
                />
              )}
            </div>
            <div className="film-details">
              <p className="film-meta">Event ID: {selectedMovie.id}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
