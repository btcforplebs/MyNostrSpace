import { useParams, Link, useNavigate } from 'react-router-dom';
import { useCallback, useState, useEffect } from 'react';
import { useProfile } from '../../hooks/useProfile';
import { useTop8 } from '../../hooks/useTop8';
import { nameOf } from '../../hooks/profileCache';
import { CommentWall } from './CommentWall';
import { useCustomLayout } from '../../hooks/useCustomLayout';
import { useExtendedProfile } from '../../hooks/useExtendedProfile';
import { useResolvedPubkey } from '../../hooks/useResolvedPubkey';
import { useRelationshipStatus } from '../../hooks/useRelationshipStatus';
import { useNostr } from '../../context/NostrContext';
import { WavlakePlayer } from '../Music/WavlakePlayer';
import { ContactBox } from './ContactBox';
import { Navbar } from '../Shared/Navbar';
import { NotFound } from '../Shared/NotFound';
import { RichTextRenderer } from '../Shared/RichTextRenderer';
import { SEO } from '../Shared/SEO';
import { useLightbox } from '../../context/LightboxContext';

// Modular Tab Sub-Components
import { ProfileRecipes } from './ProfileRecipes';
import { ProfileBlog } from './ProfileBlog';
import { ProfileFeed } from './ProfileFeed';
import { ProfilePhotos } from './ProfilePhotos';
import { ProfileVideos } from './ProfileVideos';
import { ProfileSongs } from '../Music/ProfileSongs';
import { ProfileLivestreams } from './ProfileLivestreams';
import { ProfileBadges } from './ProfileBadges';

import './ProfilePage.css';
import { isBlockedUser } from '../../utils/blockedUsers';
import { AwardBadgeModal } from '../Badges/AwardBadgeModal';
import { useProfileStats } from '../../hooks/useProfileStats';
import { splitByFilter } from '../../lib/requests/queryMany';
import type { Filter } from 'nostr-tools/filter';
import type { NDKEvent, NDKFilter } from '@nostr-dev-kit/ndk';
import { profileVideos } from '../../lib/content/profileVideos';

/** How long the tab check listens for relays that connect or answer late. */
const TAB_CHECK_MS = 8000;

const ProfilePage = () => {
  const { user, ndk } = useNostr();
  const navigate = useNavigate();
  const { pubkey: identifier } = useParams<{ pubkey: string }>();
  const { hexPubkey, loading: resolving } = useResolvedPubkey(identifier);
  const { openLightbox } = useLightbox();

  const { profile, loading: profileLoading } = useProfile(hexPubkey || '');
  const { top8, loading: top8Loading } = useTop8(hexPubkey || '');
  const { status: relationshipStatus, followsBack } = useRelationshipStatus(hexPubkey || '');

  const { layoutCss } = useCustomLayout(hexPubkey || '');
  const { data: extendedProfile } = useExtendedProfile(hexPubkey || '');

  // Build a set of blocked pubkeys for stats filtering
  const blockedSet = new Set<string>();
  if (user && hexPubkey) {
    if (isBlockedUser(hexPubkey, blockedSet)) {
      blockedSet.add(hexPubkey);
    }
  }

  const { stats, loadingStats, fetchStats } = useProfileStats(
    ndk,
    { pubkey: hexPubkey || '' },
    blockedSet
  );

  // Tab State
  const [activeTab, setActiveTab] = useState('home');
  // "Last Login" is the newest post seen from this person; left out until one is. A post dated ahead doesn't count.
  const [lastSeen, setLastSeen] = useState<{ pubkey: string; at: number } | null>(null);
  const sawPost = useCallback(
    (at: number) => {
      if (!hexPubkey || !at || at > Date.now() / 1000 + 60) return;
      setLastSeen((was) =>
        was?.pubkey === hexPubkey && was.at >= at ? was : { pubkey: hexPubkey, at }
      );
    },
    [hexPubkey]
  );
  const [hasPhotos, setHasPhotos] = useState(false);
  const [hasVideos, setHasVideos] = useState(false);
  const [hasRecipes, setHasRecipes] = useState(false);
  const [hasLivestreams, setHasLivestreams] = useState(false);
  const [hasBlog, setHasBlog] = useState(false);
  const [isBadgeCreator, setIsBadgeCreator] = useState(false);
  const [showAwardModal, setShowAwardModal] = useState(false);

  // Content Check Effect - keeping it to show/hide tabs as in 3bd8583
  useEffect(() => {
    if (!ndk || !hexPubkey) return;

    // These are lightweight checks, asked as ONE REQ per relay (six filters) instead of six in a row. Tabs appear as
    // answers land, for TAB_CHECK_MS: on a direct link no relay is connected yet, and a one-shot read ended empty.
    const found: NDKEvent[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const filters: NDKFilter[] = [
      { kinds: [1], authors: [hexPubkey], limit: 20 },
      { kinds: [1, 1063], authors: [hexPubkey], limit: 20 },
      {
        kinds: [30023 as number],
        authors: [hexPubkey],
        '#t': ['recipe', 'zapcooking', 'nostrcooking'],
        limit: 1,
      },
      { kinds: [30311 as number], authors: [hexPubkey], limit: 1 },
      { kinds: [30023 as number], authors: [hexPubkey], limit: 10 },
    ];
    if (user?.pubkey) filters.push({ kinds: [30009 as number], authors: [user.pubkey], limit: 1 });

    const showTabs = () => {
      timer = undefined;
      const [photosCheck, videosCheck, recipesCheck, streamsCheck, blogCheck, myBadges] =
        splitByFilter(found, filters as Filter[]);

      const hasP = photosCheck.some((e) =>
        e.content.match(/https?:\/\/[^\s]+\.(jpg|jpeg|png|webp|gif)/i)
      );
      setHasPhotos(hasP);

      setHasVideos(videosCheck.some((e) => profileVideos(e).length > 0));

      setHasRecipes(recipesCheck.length > 0);
      setHasLivestreams(streamsCheck.length > 0);

      const hasB = blogCheck.some((e) => {
        const tags = e.tags.map((t) => t[1]);
        return (
          !tags.includes('recipe') && !tags.includes('zapcooking') && !tags.includes('nostrcooking')
        );
      });
      setHasBlog(hasB);

      if (user?.pubkey) setIsBadgeCreator((myBadges ?? []).length > 0);
    };

    const showSoon = () => {
      timer ??= setTimeout(showTabs, 100);
    };
    showSoon(); // another profile's tabs go away even when nothing is found
    const sub = ndk.subscribe(filters, { closeOnEose: false, groupable: false }, false);
    sub.on('event', (event: NDKEvent) => {
      found.push(event);
      showSoon();
    });
    sub.start();
    const stop = setTimeout(() => sub.stop(), TAB_CHECK_MS);
    return () => {
      clearTimeout(timer);
      clearTimeout(stop);
      sub.stop();
    };
  }, [ndk, hexPubkey, user?.pubkey]);

  if (resolving) {
    return (
      <div className="loading-screen">
        <div className="loading-box">
          <div className="loading-header">MyNostrSpace.com</div>
          <div className="loading-body">
            <p>Loading Profile...</p>
            <p style={{ fontSize: '8pt' }}>(Please Wait)</p>
          </div>
        </div>
      </div>
    );
  }

  if (!hexPubkey)
    return (
      <NotFound
        title="Profile Not Found"
        text={`We couldn't find anyone called "${identifier}". Check the spelling, or search for them.`}
      />
    );

  if (isBlockedUser(hexPubkey)) {
    return (
      <div className="profile-container">
        <Navbar />
        <div className="profile-body" style={{ padding: '40px', textAlign: 'center' }}>
          <h2 className="section-header" style={{ background: '#cc0000', color: 'white' }}>
            Profile Blocked
          </h2>
          <p style={{ marginTop: '20px' }}>
            Content from this user has been blocked according to your settings.
          </p>
          <div style={{ marginTop: '20px' }}>
            <Link to="/" className="back-link" style={{ color: '#003399', fontWeight: 'bold' }}>
              &laquo; Back to Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // NIP-24: display_name first, then name (the Display Name field used to seem to do nothing).
  const displayName =
    profile?.displayName || profile?.name || (hexPubkey ? `${hexPubkey.slice(0, 8)}...` : 'User');
  const displayAbout =
    profile?.about ||
    (profileLoading ? 'Loading info...' : 'Currently building my brand new NostrSpace page.');

  const tabs = [
    { id: 'home', label: 'Home', visible: true },
    { id: 'notes', label: 'Notes', visible: true },
    { id: 'photos', label: 'Photos', visible: hasPhotos },
    { id: 'videos', label: 'Videos', visible: hasVideos },
    { id: 'recipes', label: 'Recipes', visible: hasRecipes },
    { id: 'music', label: 'Music', visible: true },
    { id: 'livestream', label: 'Livestream', visible: hasLivestreams },
    { id: 'blog', label: 'Blog', visible: hasBlog },
    { id: 'badges', label: 'Badges', visible: true },
  ].filter((t) => t.visible);

  const npub = hexPubkey ? ndk?.getUser({ pubkey: hexPubkey }).npub : '';

  return (
    <div className="profile-container">
      {layoutCss && <style>{layoutCss}</style>}

      <SEO
        title={displayName}
        description={`${displayName}'s profile on MyNostrSpace. ${profile?.about || ''}`}
        image={profile?.picture}
        url={window.location.href}
      />

      <div className="profile-header">
        <Navbar />
      </div>

      {profile?.banner && (
        <div className="profile-banner">
          <img
            src={profile.banner}
            alt=""
            onClick={() => openLightbox(profile.banner!)}
            style={{
              display: 'block',
              width: '100%',
              maxHeight: '220px',
              objectFit: 'cover',
              cursor: 'pointer',
            }}
          />
        </div>
      )}

      <div className="profile-body">
        {/* Left Column */}
        <div className="left-column">
          <div className="profile-pic-box">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                gap: '10px',
                flexWrap: 'wrap',
              }}
            >
              <h1 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {displayName}
                {profile?.nip05 && (
                  <span
                    title={profile.nip05}
                    style={{ color: '#0099ff', fontSize: '0.6em', verticalAlign: 'middle' }}
                  >
                    ✓
                  </span>
                )}
              </h1>
              <div style={{ display: 'flex', gap: '8px' }}>
                {user?.pubkey === hexPubkey && (
                  <Link
                    to="/edit-profile"
                    style={{ fontSize: '8pt', textDecoration: 'none', color: '#003399' }}
                  >
                    [ Edit Profile ]
                  </Link>
                )}
              </div>
            </div>

            <div className="profile-details-grid">
              {profile?.picture ? (
                <img
                  src={profile.picture}
                  alt={profile.name || 'Profile'}
                  className="profile-pic"
                  onClick={() => openLightbox(profile.picture!)}
                  style={{ cursor: 'pointer', width: '170px' }}
                />
              ) : (
                <div
                  className="profile-pic"
                  style={{
                    background: '#eee',
                    display: 'flex',
                    alignItems: 'center',
                    justifyItems: 'center',
                    width: '170px',
                    height: '170px',
                  }}
                >
                  ?
                </div>
              )}

              <div className="profile-text-details">
                <div className="personal-text" style={{ fontSize: '8pt' }}>
                  <RichTextRenderer content={extendedProfile?.headline || '...'} />
                  <p>{extendedProfile?.gender}</p>
                  <p>
                    {[extendedProfile?.city, extendedProfile?.region, extendedProfile?.country]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                </div>
                {profile?.nip05 && (
                  <div
                    className="nip05"
                    style={{ fontSize: '8pt', color: '#666', fontWeight: 'bold' }}
                  >
                    {profile.nip05}
                  </div>
                )}
                {lastSeen?.pubkey === hexPubkey && (
                  <div className="last-login" style={{ fontSize: '8pt', margin: '10px 0' }}>
                    Last Login: {new Date(lastSeen.at * 1000).toLocaleDateString()}
                  </div>
                )}
                <div
                  className="user-stats-clickable"
                  style={{
                    fontSize: '8pt',
                    marginTop: '5px',
                    cursor: 'pointer',
                    fontWeight: 'bold',
                  }}
                  onClick={fetchStats}
                  title="Click to load stats"
                >
                  {loadingStats ? (
                    <span>Loading stats...</span>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <span>Followers: {stats.followers ?? '0'}</span>
                      <span>Posts: {stats.posts ?? '0'}</span>
                      <span>Zaps Received: {stats.zaps ?? '0'} 丰</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <ContactBox
            name={profile?.name || ''}
            pubkey={hexPubkey || ''}
            showAwardButton={isBadgeCreator && user?.pubkey !== hexPubkey}
            onAwardBadge={() => setShowAwardModal(true)}
          />

          <div className="profile-box">
            <h3 className="section-header">My Apps</h3>
            <div className="profile-box-body">
              <ul className="my-apps-list">
                <li className="app-item" onClick={() => navigate('/blogs')}>
                  <span className="app-icon">✍️</span> Blogs
                </li>
                <li className="app-item" onClick={() => navigate('/videos')}>
                  <span className="app-icon">🎥</span> Videos
                </li>
                <li className="app-item" onClick={() => navigate('/music')}>
                  <span className="app-icon">🎵</span> Music
                </li>
                <li className="app-item" onClick={() => navigate('/recipes')}>
                  <span className="app-icon">🍳</span> Recipes
                </li>
                <li className="app-item" onClick={() => navigate('/livestreams')}>
                  <span className="app-icon">📺</span> Live
                </li>
                <li className="app-item" onClick={() => navigate('/badges')}>
                  <span className="app-icon">🏆</span> Badges
                </li>
                <li className="app-item" onClick={() => navigate('/marketplace')}>
                  <span className="app-icon">🛒</span> Shop
                </li>
                <li className="app-item" onClick={() => navigate('/photos')}>
                  <span className="app-icon">🖼️</span> Photos
                </li>
              </ul>
            </div>
          </div>

          <div className="url-box">
            <b>MyNostrSpace URL:</b>
            <br />
            http://mynostrspace.com/p/{npub || hexPubkey}
          </div>

          <div className="interests-box">
            <h3 className="section-header">{displayName}'s Interests</h3>
            <table className="interests-table myspace-table">
              <tbody>
                <tr>
                  <td className="label">General</td>
                  <td>
                    <RichTextRenderer content={extendedProfile?.interests?.general || 'N/A'} />
                  </td>
                </tr>
                <tr>
                  <td className="label">Music</td>
                  <td>
                    <RichTextRenderer content={extendedProfile?.interests?.music || 'N/A'} />
                  </td>
                </tr>
                <tr>
                  <td className="label">Movies</td>
                  <td>
                    <RichTextRenderer content={extendedProfile?.interests?.movies || 'N/A'} />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="badges-box">
            <h3 className="section-header">Badges</h3>
            <ProfileBadges ndk={ndk} pubkey={hexPubkey || ''} userNpub={user?.npub} />
          </div>

          {extendedProfile?.music &&
            (Array.isArray(extendedProfile.music) ? (
              <WavlakePlayer tracks={extendedProfile.music} />
            ) : (
              <WavlakePlayer trackUrl={extendedProfile?.music?.url} />
            ))}
        </div>

        {/* Right Column */}
        <div className="right-column">
          <div
            className="extended-network"
            style={{
              border: '1px solid black',
              padding: '10px',
              marginBottom: '15px',
              background: '#f5f5f5',
            }}
          >
            <h2 style={{ fontSize: '14pt', margin: 0 }}>
              {displayName} {relationshipStatus || 'is in your extended network'}
            </h2>
            {followsBack && relationshipStatus !== 'is you!' && (
              <div
                style={{
                  marginTop: '6px',
                  display: 'inline-block',
                  fontSize: '9pt',
                  fontWeight: 'bold',
                  color: '#0a7c2f',
                  background: '#e3f5e8',
                  border: '1px solid #9cd6ab',
                  borderRadius: '4px',
                  padding: '2px 8px',
                }}
              >
                ↩ Follows you back
              </div>
            )}
          </div>

          <div className="profile-tabs" style={{ marginBottom: '0', display: 'flex', gap: '0' }}>
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                style={{
                  padding: '5px 12px',
                  cursor: 'pointer',
                  fontWeight: 'bold',
                  fontSize: '9pt',
                  backgroundColor: activeTab === tab.id ? 'var(--myspace-orange)' : '#eee',
                  color: activeTab === tab.id ? 'white' : '#333',
                  border: '1px solid #ccc',
                  borderBottom: 'none',
                  borderRadius: '5px 5px 0 0',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div
            className="profile-tab-content-container"
            style={{ border: '1px solid #ccc', borderTop: 'none', background: 'white' }}
          >
            {activeTab === 'home' && (
              <>
                <div className="blurbs-section">
                  <h3 className="section-header">{displayName}'s Blurbs</h3>
                  <div className="blurb-content" style={{ padding: '10px' }}>
                    <h4>About me:</h4>
                    <RichTextRenderer content={displayAbout} />
                    {extendedProfile?.meet?.trim() && (
                      <>
                        <h4>Who I'd like to meet:</h4>
                        <RichTextRenderer content={extendedProfile.meet} />
                      </>
                    )}
                  </div>
                </div>

                <div className="top-8-section">
                  <h3 className="section-header">{displayName}'s Friend Space</h3>
                  <div className="top-8-grid">
                    {top8Loading ? (
                      <div>Loading Top 8...</div>
                    ) : (
                      top8.map((friend) => (
                        <div key={friend.pubkey} className="friend-slot">
                          <Link to={`/p/${friend.npub || friend.pubkey}`}>
                            <p className="friend-name">{nameOf(friend)}</p>
                            <div className="friend-pic-container">
                              {friend.profile?.image ? (
                                <img
                                  src={friend.profile.image}
                                  alt={nameOf(friend)}
                                  className="friend-pic"
                                  style={{
                                    width: '90px',
                                    height: '90px',
                                    objectFit: 'cover',
                                    border: '1px solid white',
                                  }}
                                />
                              ) : (
                                <div
                                  className="friend-pic"
                                  style={{ background: '#eee', width: '90px', height: '90px' }}
                                ></div>
                              )}
                            </div>
                          </Link>
                        </div>
                      ))
                    )}
                    {!top8Loading &&
                      top8.length < 8 &&
                      [...Array(8 - top8.length)].map((_, i) => (
                        <div key={`empty-${i}`} className="friend-slot empty">
                          <p className="friend-name" style={{ visibility: 'hidden' }}>
                            Top 8
                          </p>
                          <div
                            className="friend-pic-placeholder"
                            style={{ width: '90px', height: '90px' }}
                          ></div>
                        </div>
                      ))}
                  </div>
                  <div
                    style={{
                      textAlign: 'right',
                      marginTop: '10px',
                      fontSize: '10pt',
                      fontWeight: 'bold',
                    }}
                  >
                    View {displayName}'s Friends: <Link to={`/p/${hexPubkey}/friends`}>All</Link>
                  </div>
                </div>

                <div className="comment-wall-section" style={{ marginTop: '20px' }}>
                  <CommentWall pubkey={hexPubkey || ''} />
                </div>

                <ProfileFeed ndk={ndk} pubkey={hexPubkey || ''} onSeen={sawPost} />
              </>
            )}

            {activeTab === 'notes' && (
              <div className="profile-section-tab" style={{ padding: '10px' }}>
                <ProfileFeed ndk={ndk} pubkey={hexPubkey || ''} onSeen={sawPost} />
              </div>
            )}

            {activeTab === 'photos' && (
              <div className="profile-section-tab" style={{ padding: '10px' }}>
                <h3 className="section-header">{displayName}'s Photos</h3>
                <ProfilePhotos ndk={ndk} pubkey={hexPubkey || ''} />
              </div>
            )}

            {activeTab === 'videos' && (
              <div className="profile-section-tab" style={{ padding: '10px' }}>
                <h3 className="section-header">{displayName}'s Videos</h3>
                <ProfileVideos ndk={ndk} pubkey={hexPubkey || ''} />
              </div>
            )}

            {activeTab === 'recipes' && (
              <div className="profile-section-tab" style={{ padding: '10px' }}>
                <h3 className="section-header">{displayName}'s Recipes</h3>
                <ProfileRecipes ndk={ndk} pubkey={hexPubkey || ''} />
              </div>
            )}

            {activeTab === 'music' && (
              <div className="profile-section-tab" style={{ padding: '10px' }}>
                <h3 className="section-header">{displayName}'s Songs</h3>
                <ProfileSongs ndk={ndk} pubkey={hexPubkey || ''} />
              </div>
            )}

            {activeTab === 'livestream' && (
              <div className="profile-section-tab" style={{ padding: '10px' }}>
                <h3 className="section-header">{displayName}'s Livestreams</h3>
                <ProfileLivestreams ndk={ndk} pubkey={hexPubkey || ''} />
              </div>
            )}

            {activeTab === 'blog' && (
              <div className="profile-section-tab" style={{ padding: '10px' }}>
                <h3 className="section-header">{displayName}'s Blog Posts</h3>
                <ProfileBlog ndk={ndk} pubkey={hexPubkey || ''} />
              </div>
            )}

            {activeTab === 'badges' && (
              <div className="profile-section-tab" style={{ padding: '10px' }}>
                <ProfileBadges ndk={ndk} pubkey={hexPubkey || ''} userNpub={user?.npub} />
              </div>
            )}
          </div>
        </div>
      </div>

      {showAwardModal && hexPubkey && (
        <AwardBadgeModal
          recipientPubkey={hexPubkey}
          onClose={() => setShowAwardModal(false)}
          onSuccess={() => {}}
        />
      )}
    </div>
  );
};

export default ProfilePage;
