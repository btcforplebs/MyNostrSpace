import { useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useNostr } from '../../context/NostrContext';
import { Navbar } from '../Shared/Navbar';
import { useLiveEvent } from '../../hooks/useLiveEvent';
import { useNip07Proxy } from '../../hooks/useNip07Proxy';
import './RoomPage.css';
import '../Games/GamesPage.css'; // Re-use game player styles

const NOSTRNESTS_ORIGIN = 'https://nostrnests.com';

export const RoomPage = () => {
  const { pubkey, identifier } = useParams();
  const dTag = identifier;
  const { user } = useNostr();
  const { event: roomEvent, missing } = useLiveEvent([30311, 30312], pubkey, identifier);
  const connectionStatus = missing ? 'Room not found on connected relays.' : 'Loading Room...';
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // Bridge the room iframe to the user's NIP-07 extension. The room app is
  // always served from nostrnests.com, so the bridge is scoped to that origin.
  useNip07Proxy(iframeRef, NOSTRNESTS_ORIGIN);

  if (!roomEvent) {
    return (
      <div className="home-page-container audio-room-page-container">
        <Navbar />
        <div
          className="loading-content"
          style={{ padding: '20px', textAlign: 'center', color: 'white' }}
        >
          <p>{connectionStatus}</p>
          <Link to="/rooms" style={{ color: 'var(--myspace-blue)' }}>
            &larr; Back to Rooms
          </Link>
        </div>
      </div>
    );
  }

  const roomId = roomEvent.getMatchingTags('d')[0]?.[1] || dTag;
  const title = roomEvent.getMatchingTags('title')[0]?.[1] || 'Untitled Room';

  // Construct NostrNests URL
  // Default to the known NostrNests URL structure
  let appUrl = `https://nostrnests.com/room/${roomId}`;

  // Append pubkey if user is logged in
  if (user?.pubkey) {
    appUrl = `${appUrl}?pubkey=${user.pubkey}`;
  }

  return (
    <div className="game-player-container">
      <div className="games-header-area">
        <Navbar />
      </div>

      <div className="player-controls-bar">
        <div className="player-controls-left">
          <Link to="/rooms" className="player-breadcrumbs-link">
            ← Rooms
          </Link>
          <span className="player-breadcrumbs-separator">|</span>
          <span className="player-app-title">{title}</span>
        </div>

        <a
          href={appUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="external-link-button"
          style={{
            fontSize: '0.8rem',
            padding: '6px 12px',
            background: '#333',
            borderRadius: '4px',
            color: '#fff',
            textDecoration: 'none',
          }}
        >
          Open in New Tab ↗
        </a>
      </div>

      {/* Warning Banner */}
      <div className="player-warning-banner">
        ⚠️ To log in, you must use a remote signer (like proper Nostr extension) or visit the page
        directly.
      </div>

      <div className="game-frame-wrapper">
        <iframe
          ref={iframeRef}
          src={appUrl}
          className="game-iframe"
          title={title}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; microphone"
          allowFullScreen
        ></iframe>
      </div>
    </div>
  );
};
