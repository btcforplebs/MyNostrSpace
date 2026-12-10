// Publish a song (kind 36787) under your own account (Nostr Vault SongPublishScreen #3228): title, artist, the
// audio file (hashed once, sent to every public server on your media list, BUD-04 mirrors: lib/music/songPublish.ts),
// cover art, album and track number, genre, lyrics or notes, and who shares its zaps (NIP-57 zap tags). Posted only
// when you press Publish, to your write relays and our music relays.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { NDKEvent, NDKRelaySet } from '@nostr-dev-kit/ndk';
import { nip19 } from 'nostr-tools';
import { Navbar } from '../Shared/Navbar';
import { SEO } from '../Shared/SEO';
import { useNostr } from '../../context/NostrContext';
import { getBlossomServers, uploadToBlossom } from '../../services/blossom';
import { filterRelays } from '../../utils/relay';
import { parseSong } from '../../lib/music/songs';
import { songNaddr, songPath } from '../../lib/music/songShare';
import {
  EMPTY_SONG,
  addSplit,
  clampWeight,
  publishAudio,
  songProblem,
  songTemplate,
  splitPercent,
  titleFromFile,
  type PublishedAudio,
  type ServerRow,
  type SongForm,
} from '../../lib/music/songPublish';
import { MUSIC_RELAYS, authorWriteRelays, holdPublished } from './nostrSongsRead';
import './MusicPage.css';
import './NostrMusic.css';

type Upload = {
  state: 'none' | 'sending' | 'done' | 'failed';
  name?: string;
  rows?: { order: string[]; rows: Record<string, ServerRow> } | null;
  audio?: PublishedAudio;
  error?: string;
};

/** Seconds of audio in `file`, from the browser's own reading of its metadata, or null. */
function audioDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const a = new Audio(),
      src = URL.createObjectURL(file);
    const done = (v: number | null) => {
      clearTimeout(t);
      URL.revokeObjectURL(src);
      a.removeAttribute('src');
      resolve(v);
    };
    const t = setTimeout(() => done(null), 10_000);
    a.preload = 'metadata';
    a.onloadedmetadata = () =>
      done(Number.isFinite(a.duration) && a.duration > 0 ? Math.round(a.duration) : null);
    a.onerror = () => done(null);
    a.src = src;
  });
}

const npubShort = (pk: string) => {
  const n = nip19.npubEncode(pk);
  return `${n.slice(0, 12)}…${n.slice(-4)}`;
};

export const PublishSongPage = () => {
  const { ndk, user, login, relays } = useNostr();
  const [form, setForm] = useState<SongForm>(EMPTY_SONG);
  const [upload, setUpload] = useState<Upload>({ state: 'none' });
  const [art, setArt] = useState<{ state: string; error?: string }>({ state: 'none' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const [entry, setEntry] = useState('');
  const [splitErr, setSplitErr] = useState('');
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const set = <K extends keyof SongForm>(k: K, v: SongForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const me = user?.pubkey ?? '';

  const pickAudio = async (file: File | undefined) => {
    if (!file || !ndk?.signer || !me) return;
    stop.current?.abort();
    const s = new AbortController();
    stop.current = s;
    setErr('');
    if (!form.title.trim()) set('title', titleFromFile(file.name));
    setUpload({ state: 'sending', name: file.name, rows: null });
    try {
      const [servers, duration] = await Promise.all([
        getBlossomServers(ndk, me),
        audioDuration(file),
      ]);
      const audio = await publishAudio(file, {
        servers,
        owner: me,
        duration,
        signal: s.signal,
        sign: async (template) => {
          const ev = new NDKEvent(ndk, { ...template, pubkey: me });
          await ev.sign();
          return ev.rawEvent() as never;
        },
        onRows: (r) => setUpload((u) => ({ ...u, rows: r })),
      });
      if (!s.signal.aborted) setUpload((u) => ({ ...u, state: 'done', audio }));
    } catch (e) {
      if (!s.signal.aborted)
        setUpload((u) => ({ ...u, state: 'failed', error: String((e as Error)?.message ?? e) }));
    }
  };

  const pickArt = async (file: File | undefined) => {
    if (!file || !ndk) return;
    setArt({ state: 'sending' });
    try {
      const up = await uploadToBlossom(ndk, file);
      set('art', up.url);
      setArt({ state: 'done' });
    } catch (e) {
      setArt({ state: 'failed', error: String((e as Error)?.message ?? e) });
    }
  };

  const problem = songProblem(form, upload);
  const publish = async () => {
    if (!ndk || !upload.audio || !me) return;
    setBusy(true);
    setErr('');
    try {
      const template = songTemplate(form, upload.audio, me, { splitRelay: MUSIC_RELAYS[0] });
      const ev = new NDKEvent(ndk, { ...template, pubkey: me });
      await ev.sign();
      if (ev.pubkey !== me) throw new Error('Your signer signed as another account.');
      const own = (await authorWriteRelays(ndk, [me], relays)).get(me) ?? [];
      const targets = filterRelays([...new Set([...own, ...MUSIC_RELAYS])]);
      const ok = await ev.publish(NDKRelaySet.fromRelayUrls(targets, ndk), 10_000);
      if (!ok.size) throw new Error('No relay took the song. Nothing was posted; try again.');
      const song = parseSong(ev.rawEvent() as never);
      if (song) holdPublished(me, song);
      setDone(song ? (songNaddr(song.address, MUSIC_RELAYS) ?? '') : '');
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  const again = () => {
    setForm(EMPTY_SONG);
    setUpload({ state: 'none' });
    setArt({ state: 'none' });
    setDone(null);
  };
  const add = () => {
    const r = addSplit(form.splits, entry, me);
    setSplitErr(r.error ?? '');
    if (!r.error) {
      set('splits', r.splits);
      setEntry('');
    }
  };

  return (
    <div className="home-page-container mp-page-container">
      <div className="home-wrapper mp-wrapper">
        <Navbar />
        <SEO title="Publish a song" description="Publish a song on Nostr." />
        <div className="home-content mp-content">
          <p>
            <Link to="/music">&laquo; Back to Music</Link>
          </p>
          <h2 className="mp-section-header">Publish a song</h2>
          {!user ? (
            <p>
              <button type="button" className="nsong-btn" onClick={() => login()}>
                Sign in
              </button>{' '}
              to publish a song under your own account.
            </p>
          ) : done !== null ? (
            <div className="nsong-done" role="status">
              <h3>Your song is out.</h3>
              <p className="nsong-muted">It shows on the Music page and on your profile.</p>
              <p>
                {done && (
                  <Link className="nsong-btn" to={songPath(done)}>
                    Open the song
                  </Link>
                )}{' '}
                <button type="button" className="nsong-btn" onClick={again}>
                  Publish another
                </button>
              </p>
            </div>
          ) : (
            <form
              className="nsong-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!problem && !busy) publish();
              }}
            >
              <label className="nsong-field">
                <span>Audio</span>
                <input
                  type="file"
                  name="audio"
                  accept="audio/*,.mp3,.m4a,.ogg,.opus,.wav,.flac"
                  disabled={upload.state === 'sending'}
                  onChange={(e) => pickAudio(e.currentTarget.files?.[0])}
                />
              </label>
              {upload.rows && (
                <ul className="nsong-servers">
                  {upload.rows.order.map((s) => {
                    const r = upload.rows!.rows[s];
                    return (
                      <li key={s} className={`nsong-server ${r.state}`}>
                        <span>{new URL(s).host}</span>
                        <span className="nsong-muted">
                          {r.state === 'done'
                            ? 'Done'
                            : r.state === 'failed'
                              ? (r.reason ?? 'Failed')
                              : r.state === 'sending'
                                ? 'Sending…'
                                : 'Waiting'}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {upload.state === 'failed' && (
                <p className="nsong-err" role="alert">
                  {upload.error}
                </p>
              )}
              <label className="nsong-field">
                <span>Title</span>
                <input
                  name="title"
                  value={form.title}
                  onChange={(e) => set('title', e.target.value)}
                  autoComplete="off"
                />
              </label>
              <label className="nsong-field">
                <span>Artist</span>
                <input
                  name="artist"
                  value={form.artist}
                  onChange={(e) => set('artist', e.target.value)}
                  autoComplete="off"
                />
              </label>
              <div className="nsong-field">
                <span>Cover art</span>
                <div className="nsong-art-row">
                  {form.art ? (
                    <img
                      className="nsong-form-art"
                      src={form.art}
                      alt="Cover art"
                      referrerPolicy="no-referrer"
                    />
                  ) : null}
                  <input
                    type="file"
                    name="art"
                    accept="image/*"
                    disabled={art.state === 'sending'}
                    onChange={(e) => pickArt(e.currentTarget.files?.[0])}
                  />
                  {art.state === 'sending' && <span className="nsong-muted">Uploading…</span>}
                  {form.art && (
                    <button type="button" onClick={() => set('art', '')}>
                      Remove
                    </button>
                  )}
                </div>
                {art.state === 'failed' && (
                  <p className="nsong-err" role="alert">
                    {art.error}
                  </p>
                )}
              </div>
              <div className="nsong-form-row">
                <label className="nsong-field grow">
                  <span>Album (optional)</span>
                  <input
                    name="album"
                    value={form.album}
                    onChange={(e) => set('album', e.target.value)}
                    autoComplete="off"
                  />
                </label>
                <label className="nsong-field track">
                  <span>Track no.</span>
                  <input
                    name="track"
                    inputMode="numeric"
                    value={form.track}
                    onChange={(e) => set('track', e.target.value)}
                    autoComplete="off"
                  />
                </label>
              </div>
              <label className="nsong-field">
                <span>Genre (optional)</span>
                <input
                  name="genre"
                  value={form.genre}
                  onChange={(e) => set('genre', e.target.value)}
                  autoComplete="off"
                />
              </label>
              <label className="nsong-field">
                <span>Lyrics or notes (optional)</span>
                <textarea
                  name="notes"
                  rows={4}
                  value={form.notes}
                  onChange={(e) => set('notes', e.target.value)}
                />
              </label>
              <fieldset className="nsong-splits">
                <legend>Split zaps (optional)</legend>
                <p className="nsong-muted">
                  Zaps on this song are shared by weight. Leave empty and every zap goes to you.
                </p>
                {form.splits.map((s) => (
                  <div key={s.pubkey} className="nsong-split-row">
                    <span className="nsong-split-who">
                      {s.pubkey === me ? 'You' : npubShort(s.pubkey)}
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      aria-label="Weight"
                      value={s.weight}
                      onChange={(e) =>
                        set(
                          'splits',
                          form.splits.map((x) =>
                            x.pubkey === s.pubkey
                              ? { ...x, weight: clampWeight(e.target.value) }
                              : x
                          )
                        )
                      }
                    />
                    <span className="nsong-muted">{splitPercent(s, form.splits)}%</span>
                    <button
                      type="button"
                      onClick={() =>
                        set(
                          'splits',
                          form.splits.filter((x) => x.pubkey !== s.pubkey)
                        )
                      }
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div className="nsong-split-row">
                  <input
                    className="grow"
                    placeholder="npub1…"
                    value={entry}
                    onChange={(e) => setEntry(e.target.value)}
                  />
                  <button type="button" onClick={add} disabled={!entry.trim()}>
                    Add
                  </button>
                </div>
                {splitErr && <p className="nsong-err">{splitErr}</p>}
              </fieldset>
              <button
                type="submit"
                className="nsong-btn nsong-publish-btn"
                disabled={!!problem || busy}
              >
                {busy ? 'Publishing…' : 'Publish song'}
              </button>
              {problem && (upload.state !== 'none' || form.title) && (
                <p className="nsong-muted">{problem}</p>
              )}
              {err && (
                <p className="nsong-err" role="alert">
                  {err}
                </p>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
