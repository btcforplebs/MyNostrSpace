import { useParams, Link } from 'react-router-dom';
import { Navbar } from '../Shared/Navbar';
import { useLiveEvent } from '../../hooks/useLiveEvent';
import { nestsRoomUrl } from '../../lib/content/nests';
import { NestsButton } from './NestsButton';
import './RoomPage.css';
import '../Games/GamesPage.css'; // Re-use game player styles

export const RoomPage = () => {
  const { pubkey, identifier } = useParams();
  const { event: roomEvent, missing } = useLiveEvent([30311, 30312], pubkey, identifier);
  const connectionStatus = missing ? 'Room not found on connected relays.' : 'Loading Room...';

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

  const title = roomEvent.getMatchingTags('title')[0]?.[1] || 'Untitled Room';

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
      </div>

      <NestsButton url={nestsRoomUrl(roomEvent)} />
    </div>
  );
};
