import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type SyntheticEvent,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { nip19 } from 'nostr-tools';
import { Navbar } from '../Shared/Navbar';
import { SEO } from '../Shared/SEO';
import { VideoThumbnail } from '../Shared/VideoThumbnail';
import { useLightbox } from '../../context/LightboxContext';
import { APP_RELAYS } from '../../utils/relay';
import { paperRelayUrl } from '../../lib/paper/relayUrl';
import {
  SECTIONS,
  clip,
  noteStory,
  parseArticle,
  parseCalendar,
  parseClassified,
  parseRecipe,
  storyImage,
  storyVideo,
  type PaperEvent,
  type SectionId,
} from '../../lib/paper/sections';
import { heldBySection, leadStory, upcomingFirst, type Story } from '../../lib/paper/storyQueue';
import { useRelayPaper, type PaperProfile, type PaperStatus } from '../../hooks/useRelayPaper';
import './RelaysPage.css';

const PICKS = APP_RELAYS.PAPER;
const hostOf = (url: string) => url.replace(/^wss:\/\//i, '');

/** /relays?r=<relay>: pick one of the suggested relays or paste any wss relay. Read-only. */
export const RelaysPage = () => {
  const [params, setParams] = useSearchParams();
  const asked = params.get('r');
  const url = paperRelayUrl(asked ?? PICKS[0]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');

  const open = (raw: string) => {
    const next = paperRelayUrl(raw);
    if (!next) {
      setError('Only secure relays (wss) can be read. Check the address.');
      return;
    }
    setError('');
    setDraft('');
    setParams({ r: next });
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    open(draft);
  };

  return (
    <div className="home-page-container np-page">
      <SEO title="Relays" description="Read any Nostr relay laid out like a newspaper." />
      <div className="home-wrapper np-wrapper">
        <Navbar />
        <div className="np-content">
          <form className="np-picker" onSubmit={onSubmit} aria-label="Choose a relay">
            <label htmlFor="np-pick">Choose your paper</label>
            <select
              id="np-pick"
              value={url && PICKS.includes(url) ? url : ''}
              onChange={(e) => e.target.value && open(e.target.value)}
            >
              {url && !PICKS.includes(url) && <option value="">{hostOf(url)}</option>}
              {PICKS.map((p) => (
                <option key={p} value={p}>
                  {hostOf(p)}
                </option>
              ))}
            </select>
            <span className="np-picker-or">or paste</span>
            <input
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="wss://…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-label="Relay address"
            />
            <button type="submit" disabled={!draft.trim()}>
              Read
            </button>
          </form>
          {(error || (asked && !url)) && (
            <p className="np-picker-error" role="alert">
              {error || 'That relay address can’t be read (secure wss relays only).'}
            </p>
          )}
          {url && <RelayPaper key={url} url={url} />}
        </div>
      </div>
    </div>
  );
};

const STATUS_TEXT: Record<PaperStatus, string> = {
  connecting: 'Going to press…',
  reading: 'Setting type…',
  live: 'Live edition',
  closed: 'Wire down, reconnecting…',
  failed: 'Wire down',
};

const RelayPaper = ({ url }: { url: string }) => {
  const { desk, status, info, profiles, showHeld } = useRelayPaper(url);
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const anchor = useRef<{ key: string; top: number } | null>(null);
  const [openedAt] = useState(() => Date.now()); // "upcoming" is judged from when the paper was opened
  const paperRef = useRef<HTMLDivElement>(null);

  const today = useMemo(
    () =>
      new Date().toLocaleDateString(undefined, {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }),
    []
  );

  const lead = leadStory(desk.printed);
  const bySection = useMemo(() => {
    const m = new Map<SectionId, Story[]>();
    for (const s of desk.printed) {
      if (s.key === lead?.key) continue;
      const list = m.get(s.section) ?? [];
      list.push(s);
      m.set(s.section, list);
    }
    return m;
  }, [desk.printed, lead?.key]);

  const waiting = heldBySection(desk);

  // Keep the story the reader is looking at where it is when the held stories go in above it.
  const onShowHeld = () => {
    const stories = paperRef.current?.querySelectorAll<HTMLElement>('[data-story]') ?? [];
    for (const el of stories) {
      const top = el.getBoundingClientRect().top;
      if (top >= 0) {
        anchor.current = { key: el.dataset.story ?? '', top };
        break;
      }
    }
    const keys = showHeld();
    if (keys.length) setFresh(new Set(keys));
  };

  useLayoutEffect(() => {
    const a = anchor.current;
    if (!a) return;
    anchor.current = null;
    const el = paperRef.current?.querySelector<HTMLElement>(`[data-story="${CSS.escape(a.key)}"]`);
    if (!el) return;
    const delta = el.getBoundingClientRect().top - a.top;
    if (Math.abs(delta) > 1) window.scrollBy(0, delta);
  }, [desk.printed]);

  useEffect(() => {
    if (fresh.size === 0) return;
    const t = setTimeout(() => setFresh(new Set()), 2000);
    return () => clearTimeout(t);
  }, [fresh]);

  const name = info.name || hostOf(url);
  const printedCount = desk.printed.length;
  const cls = (key: string) => (fresh.has(key) ? ' np-fresh' : '');

  return (
    <div className="np-paper" ref={paperRef}>
      <header className="np-masthead">
        <div className="np-dateline">
          <span>{today} · Price: Free</span>
          <span className={`np-status np-status-${status}`}>{STATUS_TEXT[status]}</span>
          <span className="np-host">{hostOf(url)}</span>
        </div>
        <div className="np-nameplate">
          {info.icon && <img className="np-icon" src={info.icon} alt="" />}
          <h1>The {name} Gazette</h1>
        </div>
        {info.description && <p className="np-tagline">{clip(info.description, 220)}</p>}
        <div className="np-rule" />
      </header>

      {desk.held.length > 0 && (
        <button type="button" className="np-held" onClick={onShowHeld}>
          Extra! {desk.held.length} new {desk.held.length === 1 ? 'story' : 'stories'}
          <span className="np-held-where">
            {SECTIONS.filter((s) => waiting.has(s.id))
              .map((s) => `${s.title} ${waiting.get(s.id)}`)
              .join(' · ')}
          </span>
        </button>
      )}

      {printedCount === 0 && (
        <p className="np-empty">
          {status === 'failed'
            ? 'The presses jammed. This relay didn’t answer.'
            : status === 'live'
              ? 'No edition today. This relay has nothing to print yet.'
              : 'Stopping the presses…'}
        </p>
      )}

      {lead && (
        <section className="np-section np-section-front" aria-label="Front Page">
          <h2 className="np-section-title">
            <span>Front Page</span>
          </h2>
          <Lead story={lead} profile={profiles.get(lead.event.pubkey)} extra={cls(lead.key)} />
        </section>
      )}

      {SECTIONS.map(({ id, title }) => {
        const got = bySection.get(id);
        if (!got?.length) return null;
        const list = id === 'events' ? upcomingFirst(got, openedAt) : got;
        return (
          <section key={id} className={`np-section np-section-${id}`} aria-label={title}>
            <h2 className="np-section-title">
              <span>{title}</span>
            </h2>
            <div className={`np-grid np-grid-${id}`}>
              {list.map((s) => (
                <StoryCard
                  key={s.key}
                  story={s}
                  profile={profiles.get(s.event.pubkey)}
                  extra={cls(s.key)}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
};

/** A picture that doesn't load takes its figure (and caption) off the page rather than leaving a broken box. */
const hideFigure = (e: SyntheticEvent<HTMLImageElement>) =>
  e.currentTarget.closest('figure')?.classList.add('np-broken');

const shortNpub = (pubkey: string) => {
  try {
    const n = nip19.npubEncode(pubkey);
    return `${n.slice(0, 10)}…${n.slice(-4)}`;
  } catch {
    return pubkey.slice(0, 8);
  }
};

const timeAgo = (at: number) => {
  const s = Math.max(0, Math.floor(Date.now() / 1000) - at);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  return new Date(at * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

const Byline = ({ event, profile }: { event: PaperEvent; profile?: PaperProfile }) => (
  <p className="np-byline">
    By <Link to={`/p/${event.pubkey}`}>{profile?.name || shortNpub(event.pubkey)}</Link>
    <span className="np-time"> · {timeAgo(event.created_at)}</span>
  </p>
);

interface CardProps {
  story: Story;
  profile?: PaperProfile;
  extra: string;
}

const Lead = memo(({ story, profile, extra }: CardProps) => {
  const ev = story.event;
  const isArticle = story.section === 'features';
  const a = isArticle ? parseArticle(ev) : null;
  const note = isArticle ? null : noteStory(ev.content);
  const image = a?.image ?? storyImage(ev)?.url;
  const to = a ? `/blog/${ev.pubkey}/${encodeURIComponent(a.identifier)}` : `/thread/${ev.id}`;
  const body = a ? a.summary : (note?.body ?? '');
  return (
    <article className={`np-lead${extra}`} data-story={story.key}>
      <h2 className="np-lead-headline">
        <Link to={to}>{a ? a.title : note?.headline}</Link>
      </h2>
      <Byline event={ev} profile={profile} />
      <div className={`np-lead-body${image ? ' np-lead-with-figure' : ''}`}>
        {image && (
          <figure className="np-lead-figure">
            <img src={image} alt="" loading="eager" onError={hideFigure} />
            <figcaption>
              From: {clip(a ? a.title : (note?.headline ?? ''), 100)}
              {profile?.name ? `, by ${profile.name}` : ''}
            </figcaption>
          </figure>
        )}
        <div className="np-lead-columns">
          {body && <p className="np-lead-text">{clip(body, 900)}</p>}
          <Link className="np-continued" to={to}>
            Read more →
          </Link>
        </div>
      </div>
    </article>
  );
});

const StoryCard = memo(({ story, profile, extra }: CardProps) => {
  const ev = story.event;
  const base = `np-story np-story-${story.section}${extra}`;
  switch (story.section) {
    case 'news': {
      const n = noteStory(ev.content);
      return (
        <article className={base} data-story={story.key}>
          <h3>
            <Link to={`/thread/${ev.id}`}>{n.headline}</Link>
          </h3>
          <Byline event={ev} profile={profile} />
          {n.body && <p className="np-text">{clip(n.body, 420)}</p>}
        </article>
      );
    }
    case 'features': {
      const a = parseArticle(ev);
      const to = `/blog/${ev.pubkey}/${encodeURIComponent(a.identifier)}`;
      return (
        <article className={base} data-story={story.key}>
          {a.image && <img className="np-thumb" src={a.image} alt="" loading="lazy" />}
          <h3>
            <Link to={to}>{a.title}</Link>
          </h3>
          <Byline event={ev} profile={profile} />
          {a.summary && <p className="np-text">{clip(a.summary, 240)}</p>}
        </article>
      );
    }
    case 'photos':
      return <PhotoCard story={story} profile={profile} extra={extra} />;
    case 'video': {
      const v = storyVideo(ev);
      if (!v) return null;
      const caption =
        v.alt || ev.tags.find((t) => t[0] === 'title')?.[1] || noteStory(ev.content).headline;
      return (
        <figure className={base} data-story={story.key}>
          <a className="np-video" href={v.url} target="_blank" rel="noopener noreferrer">
            <VideoThumbnail src={v.url} poster={v.thumb} />
            <span className="np-play" aria-hidden="true">
              ▶
            </span>
          </a>
          <figcaption>{caption ? clip(caption, 140) : 'Video'}</figcaption>
          <Byline event={ev} profile={profile} />
        </figure>
      );
    }
    case 'events': {
      const c = parseCalendar(ev);
      const d = c.start != null ? new Date(c.start) : null;
      const tz = c.allDay ? 'UTC' : undefined;
      return (
        <article className={base} data-story={story.key}>
          <div className="np-date" aria-hidden={!d}>
            {d ? (
              <>
                <span>{d.toLocaleDateString(undefined, { month: 'short', timeZone: tz })}</span>
                <strong>{d.toLocaleDateString(undefined, { day: 'numeric', timeZone: tz })}</strong>
              </>
            ) : (
              <strong>?</strong>
            )}
          </div>
          <div>
            <h3>{c.title}</h3>
            <p className="np-meta">
              {d &&
                (c.allDay
                  ? d.toLocaleDateString(undefined, { weekday: 'long', timeZone: 'UTC' })
                  : d.toLocaleString(undefined, {
                      weekday: 'short',
                      hour: 'numeric',
                      minute: '2-digit',
                    }))}
              {c.location && ` · ${clip(c.location, 60)}`}
            </p>
            {c.summary && <p className="np-text">{clip(c.summary, 160)}</p>}
          </div>
        </article>
      );
    }
    case 'recipes': {
      const r = parseRecipe(ev);
      const meta = [
        r.prepTime && `Prep ${r.prepTime}`,
        r.cookTime && `Cook ${r.cookTime}`,
        r.servings && `Serves ${r.servings}`,
      ].filter(Boolean);
      return (
        <article className={base} data-story={story.key}>
          {r.image && <img className="np-thumb" src={r.image} alt="" loading="lazy" />}
          <h3>
            <Link to="/recipes">{r.title}</Link>
          </h3>
          {meta.length > 0 && <p className="np-meta">{meta.join(' · ')}</p>}
          <Byline event={ev} profile={profile} />
        </article>
      );
    }
    case 'classifieds': {
      const c = parseClassified(ev);
      return (
        <article className={base} data-story={story.key}>
          <h3>{c.title}</h3>
          {c.price && (
            <p className="np-price">
              {c.price} {c.currency}
            </p>
          )}
          {c.summary && <p className="np-text">{clip(c.summary, 140)}</p>}
          <p className="np-meta">
            {c.location ? `${clip(c.location, 40)} · ` : ''}
            <Link to={`/p/${ev.pubkey}`}>{profile?.name || shortNpub(ev.pubkey)}</Link>
          </p>
        </article>
      );
    }
  }
  return null;
});

const PhotoCard = memo(({ story, profile, extra }: CardProps) => {
  const { openLightbox } = useLightbox();
  const ev = story.event;
  const img = storyImage(ev);
  if (!img) return null;
  const caption =
    img.alt || ev.tags.find((t) => t[0] === 'title')?.[1] || noteStory(ev.content).headline;
  return (
    <figure className={`np-story np-story-photos${extra}`} data-story={story.key}>
      <button type="button" className="np-photo" onClick={() => openLightbox(img.url)}>
        <img src={img.url} alt={caption || 'Photo'} loading="lazy" onError={hideFigure} />
      </button>
      <figcaption>{caption ? clip(caption, 140) : 'Untitled'}</figcaption>
      <Byline event={ev} profile={profile} />
    </figure>
  );
});
