import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useNostr } from '../../context/NostrContext';
import { NDKEvent } from '@nostr-dev-kit/ndk';
import { Navbar } from '../Shared/Navbar';
import { Avatar } from '../Shared/Avatar';
import { isBlockedUser, hasBlockedKeyword } from '../../utils/blockedUsers';
import '../Landing/LandingPage.css'; // Reuse Landing Page CSS directly
import { fetchEventsSettled } from '../../lib/relays/fetchSettled';
import { getProfile, wantProfiles } from '../../hooks/profileCache';
import { saveSnapshot, snapKey, snapshotEvents } from '../../lib/requests/snapshotNdk';
import './BrowsePage.css'; // Additional overrides if needed

interface BrowseProfile {
  pubkey: string;
  name?: string;
  picture?: string;
}

interface ExternalLink {
  name: string;
  url: string;
}

const POPULAR_SITES: ExternalLink[] = [
  { name: 'Damus', url: 'https://damus.io' },
  { name: 'Amethyst', url: 'https://github.com/vitorpamplona/amethyst' },
  { name: 'Snort', url: 'https://snort.social' },
  { name: 'Primal', url: 'https://primal.net' },
  { name: 'Nostr.band', url: 'https://nostr.band' },
  { name: 'Nostr.watch', url: 'https://nostr.watch' },
];

const CATEGORIES = [
  { name: 'Videos', link: '/videos', icon: '📺' },
  { name: 'Rooms', link: '/rooms', icon: '🎙️' },
  { name: 'Games', link: '/games', icon: '🎮' },
  { name: 'Music', link: '/music', icon: '🎵' },
  { name: 'Marketplace', link: '/marketplace', icon: '🛍️' },
  { name: 'Livestreams', link: '/livestreams', icon: '🔴' },
  { name: 'Blogs', link: '/blogs', icon: '📝' },
  { name: 'Recipes', link: '/recipes', icon: '🍳' },
  { name: 'Photos', link: '/photos', icon: '📸' },
  { name: 'Badges', link: '/badges', icon: '🏅' },
  { name: 'Search', link: '/search', icon: '🔍' },
  { name: 'Calendar', link: '/calendar', icon: '📅' },
  { name: 'Film', link: '/film', icon: '📽️' },
];

const NoteMedia = ({ content }: { content: string }) => {
  // Simple regex to find the first URL
  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const match = content.match(urlRegex);

  if (!match) return null;

  const url = match[0];
  const extension = url.split('.').pop()?.toLowerCase();

  // Image
  if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(extension || '')) {
    return (
      <div style={{ marginTop: '10px', textAlign: 'center' }}>
        <img
          src={url}
          alt="Note Attachment"
          style={{
            maxWidth: '100%',
            maxHeight: '300px',
            objectFit: 'contain',
            border: '1px solid #ccc',
          }}
        />
      </div>
    );
  }

  // Video
  if (['mp4', 'mov', 'webm'].includes(extension || '')) {
    return (
      <div style={{ marginTop: '10px', textAlign: 'center' }}>
        <video
          src={url}
          controls
          preload="metadata"
          style={{ maxWidth: '100%', maxHeight: '300px' }}
        />
      </div>
    );
  }

  // YouTube
  if (url.includes('youtube.com/watch') || url.includes('youtu.be/')) {
    let videoId = null;
    if (url.includes('v=')) {
      videoId = url.split('v=')[1]?.split('&')[0];
    } else if (url.includes('youtu.be/')) {
      videoId = url.split('youtu.be/')[1]?.split('?')[0];
    }

    if (videoId) {
      return (
        <div style={{ marginTop: '10px', textAlign: 'center' }}>
          <iframe
            width="100%"
            height="200"
            src={`https://www.youtube.com/embed/${videoId}`}
            frameBorder="0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            title="Embedded Video"
          ></iframe>
        </div>
      );
    }
  }

  return null;
};

/** Up to 8 people with a name or picture, newest kind 0 first, blocked ones out. */
function peopleFrom(profileEvents: Iterable<NDKEvent>): BrowseProfile[] {
  const uniquePubkeys = new Set<string>();
  const processedProfiles: BrowseProfile[] = [];
  const sortedProfiles = Array.from(profileEvents).sort(
    (a, b) => (b.created_at || 0) - (a.created_at || 0)
  );
  for (const event of sortedProfiles) {
    if (uniquePubkeys.has(event.pubkey) || isBlockedUser(event.pubkey)) continue;
    uniquePubkeys.add(event.pubkey);
    try {
      const content = JSON.parse(event.content);
      if (!content.name && !content.picture && !content.display_name) continue;
      if (
        hasBlockedKeyword(content.about || '') ||
        hasBlockedKeyword(content.name || '') ||
        hasBlockedKeyword(content.display_name || '')
      )
        continue;
      processedProfiles.push({
        pubkey: event.pubkey,
        name: content.name || content.display_name,
        picture: content.picture,
      });
    } catch {
      /* ignore */
    }
    if (processedProfiles.length >= 8) break; // Limit to 8 for 4x2 grid
  }
  return processedProfiles;
}

/** Top-level notes, newest first, blocked ones out, at most 20. */
function notesFrom(noteEvents: Iterable<NDKEvent>): NDKEvent[] {
  return Array.from(noteEvents)
    .filter(
      (event) =>
        !event.tags.some((tag) => tag[0] === 'e') &&
        !isBlockedUser(event.pubkey) &&
        !hasBlockedKeyword(event.content)
    )
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
    .slice(0, 20);
}

const PEOPLE_SNAP = snapKey('browse-people');
const NOTES_SNAP = snapKey('browse-notes');

export const BrowsePage = () => {
  const { ndk } = useNostr();
  // Last visit's people and notes on the first frame (lib/requests/screenSnapshot.ts); the relays replace them.
  const [peopleEvents, setPeopleEvents] = useState<NDKEvent[]>(() =>
    snapshotEvents(ndk, PEOPLE_SNAP)
  );
  const [recentNotes, setRecentNotes] = useState<NDKEvent[]>(() => snapshotEvents(ndk, NOTES_SNAP));
  const [loading, setLoading] = useState(true);
  const [, setProfilesIn] = useState(0); // re-render when the bylines' batch lands
  const profiles = peopleFrom(peopleEvents);
  const heldRef = useRef({ people: peopleEvents, notes: recentNotes });

  useEffect(() => {
    if (!ndk) return;
    let alive = true;
    const keepPeople = (evs: Iterable<NDKEvent>) => {
      if (!alive) return;
      const list = Array.from(evs);
      const shown = peopleFrom(list);
      const kept = list.filter((e) => shown.some((p) => p.pubkey === e.pubkey));
      setPeopleEvents(kept);
      saveSnapshot(PEOPLE_SNAP, kept);
    };
    const keepNotes = (evs: Iterable<NDKEvent>) => {
      if (!alive) return;
      const notes = notesFrom(evs);
      setRecentNotes(notes);
      saveSnapshot(NOTES_SNAP, notes);
      // Bylines in one batched ask; the notes don't wait for them.
      wantProfiles(
        ndk,
        notes.map((n) => n.pubkey)
      ).then(() => {
        if (alive) {
          setProfilesIn((v) => v + 1);
          saveSnapshot(NOTES_SNAP, notes);
        }
      });
    };

    // Both asks at once (they used to go one after the other, and the notes then waited on every author's profile).
    // Each list repaints once a frame as events arrive, from the first relay on; the settle only ends `loading`.
    // Held (snapshot) entries stay in the running until newer ones push them out, so the list doesn't shrink to the
    // first relay's one note and grow back.
    const people = new Map(heldRef.current.people.map((e) => [e.id, e]));
    const notes = new Map(heldRef.current.notes.map((e) => [e.id, e]));
    let raf: number | null = null;
    let dirtyPeople = false;
    let dirtyNotes = false;
    const flush = () => {
      raf = null;
      if (dirtyPeople) keepPeople(people.values());
      if (dirtyNotes) keepNotes(notes.values());
      dirtyPeople = dirtyNotes = false;
    };
    const later = () => {
      if (raf === null) raf = requestAnimationFrame(flush);
    };
    const p1 = fetchEventsSettled(
      ndk,
      { kinds: [0], limit: 50 },
      {
        onEvent: (e) => {
          people.set(e.id, e);
          dirtyPeople = true;
          later();
        },
      }
    );
    const p2 = fetchEventsSettled(
      ndk,
      { kinds: [1], limit: 100 },
      {
        onEvent: (e) => {
          notes.set(e.id, e);
          dirtyNotes = true;
          later();
        },
      }
    );
    Promise.all([p1, p2])
      .catch((err) => console.error('Browse fetch failed', err))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
      if (raf !== null) cancelAnimationFrame(raf);
    };
  }, [ndk]);

  return (
    <div className="landing-container">
      <div className="landing-nav-wrapper">
        <Navbar />
      </div>

      <div className="landing-body">
        {/* Sidebar (Left Column) */}
        <div className="landing-sidebar">
          {/* Categories */}
          <div className="content-box">
            <div className="content-box-header">Browse Categories</div>
            <div className="galaxy-grid">
              {CATEGORIES.map((cat) => (
                <Link key={cat.name} to={cat.link} className="galaxy-item">
                  <span style={{ fontSize: '24px' }}>{cat.icon}</span>
                  <span>{cat.name}</span>
                </Link>
              ))}
            </div>
          </div>

          {/* Popular Sites */}
          <div className="content-box">
            <div className="content-box-header">Popular Sites</div>
            <div className="galaxy-grid" style={{ gridTemplateColumns: '1fr' }}>
              {POPULAR_SITES.map((site) => (
                <a
                  key={site.url}
                  href={site.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="galaxy-item"
                  style={{ flexDirection: 'row', justifyContent: 'center' }}
                >
                  <span>{site.name}</span>
                </a>
              ))}
            </div>
          </div>
        </div>

        {/* Main Content (Right Column) */}
        <div className="landing-main">
          {/* People to Friend */}
          <div className="content-box">
            <div className="content-box-header">People to Friend</div>
            <div className="people-grid">
              {profiles.length > 0
                ? profiles.map((profile) => (
                    <div key={profile.pubkey} className="person-item">
                      <Link to={`/p/${profile.pubkey}`} className="person-link">
                        <div className="person-name">{profile.name || 'User'}</div>
                        <div className="person-pic">
                          {profile.picture ? (
                            <img src={profile.picture} alt="" />
                          ) : (
                            <Avatar
                              pubkey={profile.pubkey}
                              size={80}
                              style={{ margin: '0 auto' }}
                            />
                          )}
                        </div>
                      </Link>
                    </div>
                  ))
                : [...Array(8)].map((_, i) => (
                    <div key={i} className="person-item">
                      <div className="skeleton skeleton-name"></div>
                      <div className="person-pic">
                        <div className="skeleton skeleton-pic"></div>
                      </div>
                    </div>
                  ))}
            </div>
          </div>

          {/* Global Feed */}
          <div className="content-box">
            <div className="content-box-header">Global Feed</div>
            <div className="global-feed-list" style={{ maxHeight: '600px' }}>
              {recentNotes.map((note) => (
                <div
                  key={note.id}
                  className="feed-item"
                  style={{ flexDirection: 'column', gap: '5px' }}
                >
                  <div style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
                    <span className="feed-time">
                      {new Date((note.created_at || 0) * 1000).toLocaleDateString()}
                    </span>
                    <Link to={`/p/${note.pubkey}`} className="feed-author">
                      {getProfile(note.pubkey)?.name ||
                        note.author.profile?.name ||
                        note.pubkey.slice(0, 8)}
                    </Link>
                  </div>
                  <div className="feed-content">
                    {note.content.length > 280 ? note.content.slice(0, 280) + '...' : note.content}
                    <NoteMedia content={note.content} />
                  </div>
                </div>
              ))}
              {!loading && recentNotes.length === 0 && (
                <div style={{ padding: '10px' }}>No notes found.</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
