import { useEffect, useState } from 'react';
import { NDKEvent } from '@nostr-dev-kit/ndk';
import { useNavigate } from 'react-router-dom';
import { useNostr } from '../../context/NostrContext';
import { findNote } from '../../lib/requests/findNote';
import { AttachedMedia, RichTextRenderer } from './RichTextRenderer';

interface EmbeddedNoteProps {
  id: string;
  /** Relays the link names, and who wrote the note, when the link says so. */
  relays?: string[];
  author?: string;
  depth?: number;
}

export const EmbeddedNote = ({ id, relays, author, depth = 0 }: EmbeddedNoteProps) => {
  const { ndk } = useNostr();
  const navigate = useNavigate();
  const [event, setEvent] = useState<NDKEvent | null>(null);
  const [loading, setLoading] = useState(true);
  // Bumped when the author profile resolves, to re-render with the real name.
  const [, forceRender] = useState(0);

  // As text: the renderer decodes the link into a new array on every draw.
  const hints = (relays ?? []).join(' ');

  useEffect(() => {
    if (!ndk || !id || id === 'undefined') return;

    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);

    let isMounted = true;
    const page = new AbortController();
    findNote(ndk, id, author, {
      hints: hints ? hints.split(' ') : [],
      signal: page.signal,
    })
      .then((e) => {
        if (!isMounted) return;
        if (e) {
          setEvent(e);
          // fetchProfile mutates e.author.profile asynchronously; without a
          // state bump the header would stay stuck on the hex pubkey prefix.
          e.author.fetchProfile().then(() => {
            if (isMounted) forceRender((n) => n + 1);
          });
        }
        setLoading(false);
      })
      .catch(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
      page.abort();
    };
  }, [ndk, id, author, hints]);

  if (loading)
    return (
      <div
        style={{
          padding: '8px',
          background: '#f5f5f5',
          border: '1px solid #ccc',
          margin: '5px 0',
          fontSize: '0.8em',
          fontStyle: 'italic',
        }}
      >
        Loading embedded note...
      </div>
    );
  if (!event)
    return (
      <div
        style={{
          padding: '8px',
          background: '#fff0f0',
          border: '1px solid #ffcccc',
          margin: '5px 0',
          fontSize: '0.8em',
        }}
      >
        Note not found ({id.slice(0, 8)}...)
      </div>
    );

  const handleClick = (e: React.MouseEvent) => {
    // Don't navigate if clicking a link inside the embedded content
    if ((e.target as HTMLElement).closest('a')) return;
    navigate(`/thread/${event.id}`);
  };

  return (
    <div
      className="embedded-note"
      onClick={handleClick}
      style={{
        border: '1px solid #6699cc',
        background: '#fff',
        padding: '10px',
        margin: '8px 0',
        fontSize: '0.9em',
        borderRadius: '0',
        maxWidth: '100%',
        textAlign: 'left',
        cursor: 'pointer',
      }}
    >
      <div
        style={{
          fontWeight: 'bold',
          fontSize: '0.85em',
          marginBottom: '8px',
          color: '#003399',
          textDecoration: 'underline',
        }}
      >
        {event.author.profile?.name || event.author.pubkey.slice(0, 8)} said:
      </div>
      <div style={{ color: '#333' }}>
        <RichTextRenderer content={event.content} depth={depth} />
        <AttachedMedia event={event} />
      </div>
      <div style={{ fontSize: '7.5pt', color: '#888', marginTop: '8px' }}>
        {new Date(event.created_at! * 1000).toLocaleString()}
      </div>
    </div>
  );
};
