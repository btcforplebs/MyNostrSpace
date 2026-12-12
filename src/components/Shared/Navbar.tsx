import { Link, NavLink, useNavigate } from 'react-router-dom';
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
          <NavLink to="/" end>
            Home
          </NavLink>{' '}
          | <NavLink to="/browse">Browse</NavLink> | <NavLink to="/film">Film</NavLink> |{' '}
          <NavLink to="/blogs">Blog</NavLink> | <NavLink to="/calendar">Calendar</NavLink> |{' '}
          <NavLink to="/videos">Videos</NavLink> | <NavLink to="/photos">Photos</NavLink> |{' '}
          <NavLink to="/music">Music</NavLink> | <NavLink to="/recipes">Recipes</NavLink> |{' '}
          <NavLink to="/marketplace">Marketplace</NavLink> |{' '}
          <NavLink to="/livestreams">Livestreams</NavLink> | <NavLink to="/rooms">Rooms</NavLink> |{' '}
          <NavLink to="/games">Games</NavLink> | <NavLink to="/relays">Relays</NavLink> |{' '}
          <NavLink to="/badges">Badges</NavLink>
          {user && (
            <>
              {' '}
              | <NavLink to="/messages">Messages</NavLink> |{' '}
              <NavLink to={`/p/${user.pubkey}`}>My Profile</NavLink>
            </>
          )}
        </div>
      </nav>
    </div>
  );
};
