import { useState, useEffect, useMemo } from 'react';
import { profileFromEvent, type NDKEvent, type NDKUserProfile } from '@nostr-dev-kit/ndk';
import { nip19 } from 'nostr-tools';
import { useFriends } from '../../hooks/useFriends';
import { useBlockList } from '../../hooks/useBlockList';
import { useNostr } from '../../context/NostrContext';
import { Avatar } from '../Shared/Avatar';
import { getProfile, wantProfiles } from '../../hooks/profileCache';
import type { Top8Status } from '../../hooks/useTop8';
import { moveItem } from '../../utils/addressable';
import { APP_RELAYS } from '../../utils/relay';
import { askAside } from '../../lib/relays/asidePool';
import { isBlockedUser } from '../../utils/blockedUsers';
import { fetchEventsSettled } from '../../lib/relays/fetchSettled';
import { classifyQuery, matchByName, RELAY_SEARCH_MIN } from '../../lib/profile/peopleSearch';

interface Row {
  pubkey: string;
  follows: boolean;
}

const short = (pk: string) => {
  try {
    return `${nip19.npubEncode(pk).slice(0, 12)}…`;
  } catch {
    return `${pk.slice(0, 8)}…`;
  }
};

/**
 * The Top 8 part of Edit Profile. Controlled: the page holds the list (`value`, null until it has loaded) and saves
 * it with the rest of the page (one Save). One search box finds follows by name, anyone by npub / nprofile / hex /
 * NIP-05, and (3+ letters) people you don't follow on the search relays (NIP-50).
 */
export const Top8Editor = ({
  value,
  onChange,
  status,
}: {
  value: string[] | null;
  onChange: (next: string[]) => void;
  status: Top8Status;
}) => {
  const { user, ndk } = useNostr();
  const { friends: friendPubkeys, loading: friendsLoading } = useFriends(user?.pubkey);
  const { allBlockedPubkeys } = useBlockList();

  const [search, setSearch] = useState('');
  // Profiles found here (relay search) that profileCache may not hold; and a tick to re-read the cache.
  const [found, setFound] = useState<Map<string, NDKUserProfile>>(() => new Map());
  const [tick, setTick] = useState(0);
  const [remote, setRemote] = useState<Row[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchNote, setSearchNote] = useState('');

  const profileOf = (pk: string): NDKUserProfile | null => getProfile(pk) ?? found.get(pk) ?? null;
  const nameOf = (pk: string) => {
    const p = profileOf(pk);
    return ((p?.displayName || p?.name || '') as string).trim() || short(pk);
  };

  // Names and pictures for the follows and the current eight (one batched lookup).
  useEffect(() => {
    if (!ndk) return;
    const want = [...new Set([...friendPubkeys, ...(value ?? [])])];
    if (!want.length) return;
    let live = true;
    wantProfiles(ndk, want)
      .then(() => live && setTick((t) => t + 1))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [ndk, friendPubkeys, value]);

  const query = useMemo(() => classifyQuery(search), [search]);
  const followSet = useMemo(() => new Set(friendPubkeys), [friendPubkeys]);

  // Keys, NIP-05 addresses and relay search: not in the follow list, so asked out (debounced).
  useEffect(() => {
    if (!ndk) return;
    let live = true;
    const done = (rows: Row[], note = '') => {
      if (!live) return;
      setRemote(rows);
      setSearchNote(note);
      setSearching(false);
    };
    if (query.type === 'empty' || (query.type === 'name' && query.text.length < RELAY_SEARCH_MIN)) {
      done([]);
      return;
    }
    if (query.type === 'pubkey') {
      done([{ pubkey: query.pubkey, follows: followSet.has(query.pubkey) }]);
      wantProfiles(ndk, [query.pubkey])
        .then(() => live && setTick((t) => t + 1))
        .catch(() => {});
      return () => {
        live = false;
      };
    }
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        if (query.type === 'nip05') {
          const u = await ndk.getUserFromNip05(query.address);
          if (!u?.pubkey) return done([], `No one found for ${query.address}.`);
          await wantProfiles(ndk, [u.pubkey]).catch(() => {});
          return done([{ pubkey: u.pubkey, follows: followSet.has(u.pubkey) }]);
        }
        if (query.type !== 'name') return;
        const events = await fetchEventsSettled(
          ndk,
          { kinds: [0], search: query.text, limit: 20 },
          askAside(ndk, APP_RELAYS.SEARCH) ?? {}
        );
        const newest = new Map<string, NDKEvent>();
        for (const ev of events) {
          if (
            ev.pubkey === user?.pubkey ||
            isBlockedUser(ev.pubkey, allBlockedPubkeys) ||
            followSet.has(ev.pubkey)
          )
            continue;
          const had = newest.get(ev.pubkey);
          if (!had || (ev.created_at ?? 0) > (had.created_at ?? 0)) newest.set(ev.pubkey, ev);
        }
        const profiles = new Map<string, NDKUserProfile>();
        for (const [pk, ev] of newest) {
          try {
            profiles.set(pk, profileFromEvent(ev));
          } catch {
            /* content that isn't JSON */
          }
        }
        if (!live) return;
        setFound((prev) => new Map([...prev, ...profiles]));
        done([...profiles.keys()].map((pk) => ({ pubkey: pk, follows: false })));
      } catch (e) {
        console.error('Top 8 search failed', e);
        done([], 'Search failed. Try again.');
      }
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [ndk, query, followSet, allBlockedPubkeys, user?.pubkey]);

  const rows: Row[] = useMemo(() => {
    void tick; // re-read profileCache after a lookup answered
    const follows: Row[] = friendPubkeys.map((pk) => ({ pubkey: pk, follows: true }));
    if (query.type === 'empty') return follows;
    if (query.type === 'name') {
      const local = matchByName(follows, query.text, (r) => getProfile(r.pubkey));
      // Only people whose name (or NIP-05) matches: NIP-50 relays also match on the about text.
      const more = matchByName(remote, query.text, (r) => profileOf(r.pubkey));
      return [...local, ...more];
    }
    return remote;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [friendPubkeys, query, remote, tick, found]);

  if (value === null) {
    return (
      <div className="top8-editor">
        <h3>Manage Your Top 8</h3>
        <div className="top8-wait" role="status">
          {status === 'timedOut'
            ? "Your Top 8 hasn't come in from your relays yet. Still trying; it can be changed once it has loaded."
            : 'Loading your Top 8...'}
        </div>
        <style>{STYLES}</style>
      </div>
    );
  }

  const inTop8 = new Set(value);
  const add = (pk: string) => {
    if (inTop8.has(pk)) return;
    if (value.length >= 8) {
      alert('Top 8 is full! Remove someone first.');
      return;
    }
    onChange([...value, pk]);
  };

  return (
    <div className="top8-editor">
      <h3>Manage Your Top 8</h3>

      <div className="current-top8-container">
        {value.map((pk, idx) => {
          const name = nameOf(pk);
          return (
            <div key={pk} className="top8-slot-editor">
              <span className="slot-number">{idx + 1}</span>
              <Avatar pubkey={pk} src={profileOf(pk)?.image} size={50} />
              <div className="name" title={name}>
                {name}
              </div>
              <div className="slot-moves">
                <button
                  type="button"
                  aria-label={`Move ${name} earlier`}
                  disabled={idx === 0}
                  onClick={() => onChange(moveItem(value, idx, -1))}
                >
                  ‹
                </button>
                <button
                  type="button"
                  aria-label={`Move ${name} later`}
                  disabled={idx === value.length - 1}
                  onClick={() => onChange(moveItem(value, idx, 1))}
                >
                  ›
                </button>
              </div>
              <button
                type="button"
                className="remove-btn"
                aria-label={`Remove ${name}`}
                onClick={() => onChange(value.filter((p) => p !== pk))}
              >
                ×
              </button>
            </div>
          );
        })}
        {[...Array(Math.max(0, 8 - value.length))].map((_, i) => (
          <div key={`empty-${i}`} className="top8-slot-editor empty">
            <span className="slot-number">{value.length + i + 1}</span>
            <div className="empty-circle"></div>
            <div className="name">Empty</div>
          </div>
        ))}
      </div>
      <div className="top8-hint">Saved with "Save Changes" at the top of the page.</div>

      <hr />

      <div className="friend-selector">
        <h4>Add Someone</h4>
        <input
          type="search"
          placeholder="Name, npub or name@domain"
          aria-label="Search people for your Top 8"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ marginBottom: 10, width: '100%', boxSizing: 'border-box' }}
        />

        <div className="friend-list-scroll">
          {friendsLoading && query.type === 'empty' ? (
            <div className="friend-note">Loading your friends...</div>
          ) : (
            <>
              {rows.map((row) => {
                const name = nameOf(row.pubkey);
                const nip05 = profileOf(row.pubkey)?.nip05;
                const already = inTop8.has(row.pubkey);
                return (
                  <button
                    type="button"
                    key={row.pubkey}
                    className={`friend-select-item${already ? ' in-top8' : ''}`}
                    onClick={() => add(row.pubkey)}
                    disabled={already}
                  >
                    <Avatar pubkey={row.pubkey} src={profileOf(row.pubkey)?.image} size={30} />
                    <span className="friend-text">
                      <span className="friend-name">{name}</span>
                      {nip05 && <span className="friend-sub">{String(nip05)}</span>}
                      {!row.follows && <span className="friend-sub">Not followed</span>}
                    </span>
                    <span className="add-icon">{already ? 'In Top 8' : '+'}</span>
                  </button>
                );
              })}
              {searching && <div className="friend-note">Searching...</div>}
              {!searching && searchNote && <div className="friend-note">{searchNote}</div>}
              {!searching && !searchNote && rows.length === 0 && (
                <div className="friend-note">
                  {query.type === 'empty'
                    ? 'You follow no one yet. Search by name, npub or name@domain.'
                    : query.type === 'name' && query.text.length < RELAY_SEARCH_MIN
                      ? 'No friend matches. Type 3 letters to search everyone.'
                      : 'No one found.'}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <style>{STYLES}</style>
    </div>
  );
};

const STYLES = `
  .top8-editor {
    background: #fff;
    padding: 15px;
    border: 1px solid #ccc;
    margin-bottom: 20px;
  }
  .top8-wait, .friend-note {
    padding: 8px;
    font-size: 9pt;
    color: #555;
  }
  .current-top8-container {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    margin-bottom: 6px;
    background: #f0f0f0;
    padding: 12px;
  }
  .top8-slot-editor {
    width: 76px;
    text-align: center;
    position: relative;
    background: white;
    padding: 5px;
    border: 1px solid #ccc;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .top8-slot-editor .slot-number {
    position: absolute;
    top: 2px;
    left: 4px;
    font-size: 8pt;
    color: #666;
  }
  .top8-slot-editor .name {
    font-size: 8pt;
    width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .top8-hint {
    font-size: 8pt;
    color: #666;
    margin-bottom: 10px;
  }
  .slot-moves {
    display: flex;
    gap: 4px;
    margin-top: 3px;
  }
  .top8-editor .slot-moves button {
    width: 30px;
    height: 28px;
    padding: 0;
    font-size: 13pt;
    line-height: 1;
    border: 1px solid #999;
    background: #eee;
  }
  .top8-editor .slot-moves button:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .top8-editor .remove-btn {
    position: absolute;
    top: -10px;
    right: -10px;
    background: #c00;
    color: white;
    border: 2px solid #fff;
    border-radius: 50%;
    width: 28px;
    height: 28px;
    font-size: 13pt;
    cursor: pointer;
    line-height: 1;
    padding: 0;
  }
  .top8-slot-editor.empty .empty-circle {
    width: 50px;
    height: 50px;
    background: #ddd;
    margin: 0 auto;
    border-radius: 50%;
  }
  .friend-list-scroll {
    max-height: 240px;
    overflow-y: auto;
    border: 1px solid #ccc;
    position: relative;
  }
  .top8-editor .friend-select-item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 6px;
    cursor: pointer;
    border: none;
    border-bottom: 1px solid #eee;
    background: #fff;
    text-align: left;
    font-weight: normal;
    min-height: 44px;
  }
  .top8-editor .friend-select-item:hover {
    background: #e5f0ff;
  }
  .top8-editor .friend-select-item.in-top8 {
    cursor: default;
    background: #f7f7f7;
    color: #777;
  }
  .friend-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .friend-name, .friend-sub {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .friend-sub {
    font-size: 8pt;
    color: #777;
  }
  .friend-select-item .add-icon {
    margin-left: auto;
    font-weight: bold;
    color: green;
    flex-shrink: 0;
  }
  .friend-select-item.in-top8 .add-icon {
    color: #777;
    font-size: 8pt;
  }
`;
