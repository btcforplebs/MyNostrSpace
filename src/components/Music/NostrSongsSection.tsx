// Songs on Nostr at the top of /music (Nostr Vault Music tab #3222): your follows' songs and your own (signed in),
// then the newest songs on our music relays. Each plays here (Blossom links, mirrors as fallback), zaps (split
// zaps too) and shares. Blocked people's songs are left out; Wavlake's own chart below already shows its tracks.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useNostr } from '../../context/NostrContext';
import { useFollows } from '../../hooks/useFollows';
import { useBlockList } from '../../hooks/useBlockList';
import { visibleSongs, type Song } from '../../lib/music/songs';
import { followsSongs, newestSongs } from './nostrSongsRead';
import { NostrSongPlayer } from './NostrSongPlayer';
import { useSongQueue } from './songQueue';
import { NostrSongList } from './NostrSongList';
import './NostrMusic.css';

const SHORT = 8;

export function NostrSongsSection() {
  const { ndk, user, relays } = useNostr();
  const { getFollows } = useFollows(ndk, user);
  const { allBlockedPubkeys } = useBlockList();
  const me = user?.pubkey ?? null;
  const [got, setGot] = useState<{ me: string; songs: Song[] } | null>(null);
  const [fresh, setFresh] = useState<Song[] | null>(null);
  const [allMine, setAllMine] = useState(false);
  const [allFresh, setAllFresh] = useState(false);
  const q = useSongQueue();

  useEffect(() => {
    if (!ndk || !me) return;
    let live = true;
    getFollows()
      .then((follows) => followsSongs(ndk, { follows, me, readRelays: relays }))
      .then((s) => live && setGot({ me, songs: s }))
      .catch(() => live && setGot({ me, songs: [] }));
    return () => {
      live = false;
    };
  }, [ndk, me, getFollows, relays]);

  useEffect(() => {
    if (!ndk) return;
    let live = true;
    newestSongs(ndk)
      .then((s) => live && setFresh(s))
      .catch(() => live && setFresh([]));
    return () => {
      live = false;
    };
  }, [ndk]);

  const mine = me && got?.me === me ? got.songs : null;
  const follows = useMemo(
    () => visibleSongs(mine ?? [], allBlockedPubkeys),
    [mine, allBlockedPubkeys]
  );
  const newest = useMemo(() => {
    const shown = new Set(follows.map((s) => s.address));
    // Wavlake's tracks are in its own chart below; this row is for songs hosted on Nostr (Blossom and the like).
    return visibleSongs(fresh ?? [], allBlockedPubkeys).filter(
      (s) => !shown.has(s.address) && !s.wavlakeId
    );
  }, [fresh, follows, allBlockedPubkeys]);

  return (
    <section className="nsong-section" aria-label="Songs on Nostr">
      <div className="nsong-head-row">
        <h2 className="mp-section-header nsong-h">Songs on Nostr</h2>
        {me ? (
          <Link className="nsong-btn nsong-publish-link" to="/music/publish">
            + Publish a song
          </Link>
        ) : null}
      </div>

      {q.current && (
        <div className="nsong-sticky">
          <NostrSongPlayer
            song={q.current}
            autoplay={q.autoplay}
            onNext={q.next}
            onPrev={q.prev}
            count={q.queue.length}
          />
        </div>
      )}

      {me && (
        <div className="nsong-block">
          <h3 className="nsong-subhead">
            From your follows
            {follows.length > SHORT && (
              <button type="button" className="nsong-link" onClick={() => setAllMine(!allMine)}>
                {allMine ? 'Show less' : `Show all ${follows.length}`}
              </button>
            )}
          </h3>
          {mine == null ? (
            <p className="nsong-muted">Looking for songs from people you follow…</p>
          ) : follows.length ? (
            <NostrSongList
              songs={allMine ? follows : follows.slice(0, SHORT)}
              current={q.current}
              onPlay={q.play}
            />
          ) : (
            <p className="nsong-muted">No one you follow has posted a song on Nostr yet.</p>
          )}
        </div>
      )}

      <div className="nsong-block">
        <h3 className="nsong-subhead">
          New on Nostr
          {newest.length > SHORT && (
            <button type="button" className="nsong-link" onClick={() => setAllFresh(!allFresh)}>
              {allFresh ? 'Show less' : `Show all ${newest.length}`}
            </button>
          )}
        </h3>
        {fresh == null ? (
          <p className="nsong-muted">Loading songs…</p>
        ) : newest.length ? (
          <NostrSongList
            songs={allFresh ? newest : newest.slice(0, SHORT)}
            current={q.current}
            onPlay={q.play}
          />
        ) : (
          <p className="nsong-muted">No new songs found.</p>
        )}
      </div>
    </section>
  );
}
