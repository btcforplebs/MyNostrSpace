import { Link } from 'react-router-dom';
import { Navbar } from './Navbar';
import '../Profile/ProfilePage.css';

/** A page for an address with nothing behind it: an unknown URL, or a name that belongs to nobody. */
export const NotFound = ({ title, text }: { title: string; text: string }) => (
  <div className="profile-container">
    <Navbar />
    <div
      className="profile-body"
      style={{ padding: '40px', display: 'block', textAlign: 'center' }}
    >
      <h2 className="section-header">{title}</h2>
      <p style={{ marginTop: '20px', overflowWrap: 'anywhere' }}>{text}</p>
      <p style={{ marginTop: '20px' }}>
        <Link to="/" style={{ color: '#003399', fontWeight: 'bold' }}>
          &laquo; Back to Home
        </Link>
      </p>
    </div>
  </div>
);
