import { Link, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { useNostr } from '../../context/NostrContext';
import './Navbar.css';

export const Navbar = () => {
  const { user, logout, login } = useNostr();

  const [searchQuery, setSearchQuery] = useState('');
  const navigate = useNavigate();

  const handleLogin = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (window.nostr) {
      try {
        await login();
      } catch (err) {
        console.error('Navbar login error:', err);
      }
    } else {
      window.location.href = '/#login-section';
    }
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      navigate(`/search?q=${encodeURIComponent(searchQuery.trim())}`);
      setSearchQuery('');
    }
  };

  return (
    <div className="navbar-wrapper">
      {/* Header Area (Logo, Search, Auth) */}
      <header className="navbar-header">
        <div className="logo-area">
          <Link to="/" style={{ textDecoration: 'none' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <img src="/mynostrspace_logo.png" alt="MyNostrSpace" className="landing-logo" />
              <h1>MyNostrSpace</h1>
            </div>
            <span className="slogan">use nostr like its 2009</span>
          </Link>
        </div>

        <div className="header-right">
          <div className="header-links">
            <a href="https://www.joinnostr.com" target="_blank" rel="noopener noreferrer">
              Help
            </a>{' '}
            |{' '}
            {user ? (
              <a
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  logout();
                }}
              >
                Sign Out
              </a>
            ) : (
              // If not logged in, show Sign Up / Login
              // Clicking "Sign Up" or "Login" simply goes to homepage or triggers login
              <>
                <Link to="/" onClick={handleLogin}>
                  Login
                </Link>{' '}
                | <Link to="/">Sign Up</Link>
              </>
            )}
          </div>
          <div className="header-search">
            <form onSubmit={handleSearch}>
              <input
                type="text"
                placeholder="People"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </form>
            <div className="powered-by">
              powered by <span>Nostr</span>
            </div>
          </div>
        </div>
      </header>

      {/* Blue Nav Bar */}
      <nav className="navbar-container">
        <div className="navbar-container-inner">
          <Link to="/">Home</Link> | <Link to="/browse">Browse</Link> | <Link to="/film">Film</Link>{' '}
          | <Link to="/blogs">Blog</Link> | <Link to="/calendar">Calendar</Link> |{' '}
          <Link to="/videos">Videos</Link> | <Link to="/photos">Photos</Link> |{' '}
          <Link to="/music">Music</Link> | <Link to="/recipes">Recipes</Link> |{' '}
          <Link to="/marketplace">Marketplace</Link> | <Link to="/livestreams">Livestreams</Link> |{' '}
          <Link to="/rooms">Rooms</Link> | <Link to="/games">Games</Link> |{' '}
          <Link to="/relays">Relays</Link> | <Link to="/badges">Badges</Link>
          {user && (
            <>
              {' '}
              | <Link to="/messages">Messages</Link> |{' '}
              <Link to={`/p/${user.pubkey}`}>My Profile</Link>
            </>
          )}
        </div>
      </nav>
    </div>
  );
};
