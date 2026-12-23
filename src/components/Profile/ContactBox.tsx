import { Mail, Send, UserPlus, Star, Ban, Users, Trophy } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import './ProfilePage.css';
import { useFriends } from '../../hooks/useFriends';
import { useBlockList } from '../../hooks/useBlockList';

interface ContactBoxProps {
  name?: string;
  pubkey?: string;
  onAwardBadge?: () => void;
  showAwardButton?: boolean;
}

export const ContactBox = ({ name, pubkey, onAwardBadge, showAwardButton }: ContactBoxProps) => {
  const navigate = useNavigate();
  // Only the function: no pubkey, so a profile visit doesn't download that person's whole contact list for it.
  const { followUser } = useFriends();
  const { blockUser } = useBlockList();

  const handleAddFriend = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (pubkey) {
      await followUser(pubkey);
    }
  };

  const handleBlock = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (pubkey) {
      if (window.confirm(`Are you sure you want to block ${name || 'this user'}?`)) {
        await blockUser(pubkey);
      }
    }
  };

  return (
    <div className="contact-box">
      <h3 className="section-header">Contacting {name}</h3>
      <div className="contact-grid">
        <div className="contact-item">
          <Mail size={16} />{' '}
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              if (pubkey) {
                navigate(`/messages/${pubkey}`);
              }
            }}
          >
            Send Message
          </a>
        </div>
        <div className="contact-item">
          <Send size={16} />{' '}
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              alert('Coming soon!');
            }}
          >
            Forward to Friend
          </a>
        </div>
        <div className="contact-item">
          <UserPlus size={16} />{' '}
          <a href="#" onClick={handleAddFriend}>
            Add to Friends
          </a>
        </div>
        <div className="contact-item">
          <Star size={16} />{' '}
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              alert('Coming soon!');
            }}
          >
            Add to Favorites
          </a>
        </div>

        <div className="contact-item">
          <Ban size={16} />{' '}
          <a href="#" onClick={handleBlock}>
            Block User
          </a>
        </div>
        <div className="contact-item">
          <Users size={16} />{' '}
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              alert('Coming soon!');
            }}
          >
            Add to Group
          </a>
        </div>
        {showAwardButton && (
          <div className="contact-item">
            <Trophy size={16} />{' '}
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                onAwardBadge?.();
              }}
            >
              Give Badge
            </a>
          </div>
        )}
      </div>
    </div>
  );
};
