import { useEffect, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { useNostr } from '../../context/NostrContext';
import type { NDKEvent, NDKFilter } from '@nostr-dev-kit/ndk';
import { isBlockedUser, hasBlockedKeyword } from '../../utils/blockedUsers';
import { Navbar } from '../Shared/Navbar';
import { APP_RELAYS } from '../../utils/relay';
import './SearchPage.css';
import { fetchEventsSettled } from '../../lib/relays/fetchSettled';
import { askAside } from '../../lib/relays/asidePool';

interface SearchResult {
  id: string;
  pubkey: string;
  type: 'profile' | 'note';
  content: string;
  title?: string;
  image?: string;
  createdAt?: number;
  nip05?: string;
}

const newestFirst = (a: SearchResult, b: SearchResult) => (b.createdAt || 0) - (a.createdAt || 0);

/** The people in a relay answer, each once (their newest profile). */
const peopleIn = (events: Set<NDKEvent>): SearchResult[] => {
  const found = new Map<string, SearchResult>();
  for (const event of events) {
    if (isBlockedUser(event.pubkey)) continue;
    try {
      const profile = JSON.parse(event.content);
      const existing = found.get(event.pubkey);
      if (existing && (event.created_at || 0) <= (existing.createdAt || 0)) continue;
      found.set(event.pubkey, {
        id: event.pubkey,
        pubkey: event.pubkey,
        type: 'profile',
        title: profile.display_name || profile.name || '',
        image: profile.picture,
        content: profile.about || '',
        createdAt: event.created_at,
        nip05: profile.nip05,
      });
    } catch {
      // ignore malformed
    }
  }
  return [...found.values()].sort(newestFirst);
};

/** The posts in a relay answer; replies are left out. */
const postsIn = (events: Set<NDKEvent>): SearchResult[] =>
  [...events]
    .filter(
      (event) =>
        !event.tags.some((tag) => tag[0] === 'e') &&
        !isBlockedUser(event.pubkey) &&
        !hasBlockedKeyword(event.content)
    )
    .map((event) => ({
      id: event.id,
      pubkey: event.pubkey,
      type: 'note' as const,
      content: event.content,
      createdAt: event.created_at,
    }))
    .sort(newestFirst);

export const SearchPage = () => {
  const [searchParams] = useSearchParams();
  const query = searchParams.get('q') || '';
  const { ndk } = useNostr();
  // null: not answered yet.
  const [profileResults, setProfileResults] = useState<SearchResult[] | null>(null);
  const [postResults, setPostResults] = useState<SearchResult[] | null>(null);
  const loading = !!query && (profileResults === null || postResults === null);

  useEffect(() => {
    if (!query || !ndk) return;

    let over = false;
    setProfileResults(null);
    setPostResults(null);
    const relays = askAside(ndk, APP_RELAYS.SEARCH) ?? {};
    // People and posts are asked for together and each shows as soon as it is there, whatever happens to the other.
    const ask = (
      filter: NDKFilter,
      results: (events: Set<NDKEvent>) => SearchResult[],
      show: (found: SearchResult[]) => void
    ) =>
      // groupable off: NDK would send both as one request, answered when the slower half is done.
      fetchEventsSettled(ndk, { ...filter, search: query }, { ...relays, groupable: false })
        .then(results)
        .catch((err) => {
          console.error('Search failed', err);
          return [];
        })
        .then((found) => {
          if (!over) show(found);
        });
    void ask({ kinds: [0], limit: 50 }, peopleIn, setProfileResults);
    void ask({ kinds: [1], limit: 100 }, postsIn, setPostResults);
    return () => {
      over = true;
    };
  }, [query, ndk]);

  return (
    <div className="search-page-wrapper">
      <div style={{ maxWidth: '992px', margin: '0 auto', width: '100%' }}>
        <Navbar />
      </div>
      <div className="search-page-container">
        <h2 className="section-header">Search Results for "{query}"</h2>

        {loading && <div className="search-loading">Searching the cosmos...</div>}

        {!loading && !profileResults?.length && !postResults?.length && (
          <div className="search-no-results">No results found. Try a different term.</div>
        )}

        {/* People Section */}
        {profileResults && (
          <div className="search-section">
            <div className="search-section-header">👤 People ({profileResults.length})</div>
            <div className="search-section-body">
              {profileResults.length === 0 ? (
                <div className="search-section-empty">No profiles found</div>
              ) : (
                <div className="search-results-grid">
                  {profileResults.map((profile) => (
                    <div key={profile.id} className="profile-search-card">
                      <div className="profile-search-avatar">
                        {profile.image ? (
                          <img
                            src={profile.image}
                            alt={profile.title}
                            onError={(e) => {
                              (e.target as HTMLImageElement).style.display = 'none';
                            }}
                          />
                        ) : (
                          <div className="profile-search-avatar-fallback"></div>
                        )}
                      </div>
                      <Link
                        to={`/p/${profile.pubkey}`}
                        className="profile-search-name"
                        style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                      >
                        <span>{profile.title || profile.pubkey.slice(0, 8)}</span>
                        {profile.nip05 && (
                          <span
                            title={profile.nip05}
                            style={{ color: '#0099ff', fontSize: '1.1em' }}
                          >
                            ✓
                          </span>
                        )}
                      </Link>
                      {profile.content && (
                        <div className="profile-search-bio">{profile.content}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Posts Section */}
        {postResults && (
          <div className="search-section">
            <div className="search-section-header">📝 Posts ({postResults.length})</div>
            <div className="search-section-body">
              {postResults.length === 0 ? (
                <div className="search-section-empty">No posts found</div>
              ) : (
                <div className="search-results-list">
                  {postResults.map((post, index) => (
                    <div
                      key={post.id}
                      className={`post-search-card ${index % 2 === 0 ? 'even' : 'odd'}`}
                    >
                      <div className="post-search-header">
                        <Link to={`/p/${post.pubkey}`} className="post-search-author">
                          {post.pubkey.slice(0, 8)}...
                        </Link>
                        <span className="post-search-date">
                          {post.createdAt
                            ? new Date(post.createdAt * 1000).toLocaleDateString()
                            : ''}
                        </span>
                      </div>
                      <div className="post-search-content">
                        {post.content.length > 300
                          ? post.content.slice(0, 300) + '...'
                          : post.content}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
