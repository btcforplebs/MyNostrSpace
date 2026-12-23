import React, { Suspense, lazy, useRef } from 'react';
import { nip19 } from 'nostr-tools';
import { Link } from 'react-router-dom';
import { EmbeddedNote } from './EmbeddedNote';
import { useLightbox } from '../../context/LightboxContext';
import { useProfile } from '../../hooks/useProfile';
import { addressFromNaddr, addressPath } from '../../lib/content/addressLink';
import { fencedLines, markdownImageParts } from '../../lib/content/markdownImages';
import { inlineParts, markdownBlock } from '../../lib/content/markdownText';
import { videoEmbed } from '../../lib/content/profileVideos';
import { attachedMedia, hasHiddenWord, linkKind } from '../../lib/content/noteMedia';

// A quoted song (kind 36787/31337 naddr) is a playable card, loaded only when a note has one.
const SongCard = lazy(() => import('../Music/SongCard'));

const InternalMention: React.FC<{ pubkey: string; originalText: string }> = React.memo(
  ({ pubkey, originalText }) => {
    const { profile } = useProfile(pubkey);
    const name =
      profile?.name ||
      profile?.displayName ||
      profile?.display_name ||
      originalText.replace('nostr:', '').slice(0, 10) + '...';
    return (
      <Link
        to={`/p/${pubkey}`}
        style={{ color: '#003399', fontWeight: 'bold', textDecoration: 'none' }}
      >
        @{name}
      </Link>
    );
  }
);

// Lazy-loaded image component with loading="lazy" (native browser support)
// This is more reliable across browsers including Safari
const LazyImage: React.FC<{ src: string; alt: string; onClick?: () => void }> = React.memo(
  ({ src, alt, onClick }) => {
    const [isInView, setIsInView] = React.useState(false);
    const imgRef = useRef<HTMLImageElement>(null);

    React.useEffect(() => {
      const img = imgRef.current;
      if (!img) return;

      // Use native loading="lazy" as primary mechanism
      // IntersectionObserver is just to track when image enters viewport
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries[0].isIntersecting) {
            setIsInView(true);
            observer.disconnect();
          }
        },
        { rootMargin: '50px', threshold: 0 }
      );

      observer.observe(img);
      return () => observer.disconnect();
    }, []);

    return (
      <img
        ref={imgRef}
        src={isInView ? src : undefined}
        alt={alt}
        style={{
          maxWidth: '100%',
          maxHeight: '400px',
          borderRadius: '4px',
          cursor: 'pointer',
          backgroundColor: isInView ? undefined : '#f0f0f0',
          minHeight: '200px',
          display: 'block',
        }}
        onClick={onClick}
        loading="lazy"
        decoding="async"
      />
    );
  }
);

// Lazy-loaded video component with intersection observer
// With Safari fallback timeout
const LazyVideo: React.FC<{ src: string }> = React.memo(({ src }) => {
  const [isLoaded, setIsLoaded] = React.useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  React.useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    // Safari fallback: timeout to ensure video loads even if observer fails
    const fallbackTimer = setTimeout(() => {
      if (!isLoaded) setIsLoaded(true);
    }, 2000);

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          setIsLoaded(true);
          clearTimeout(fallbackTimer);
          observer.disconnect();
        }
      },
      { rootMargin: '100px', threshold: 0 }
    );

    observer.observe(video);
    return () => {
      clearTimeout(fallbackTimer);
      observer.disconnect();
    };
  }, [isLoaded]);

  const videoSrc = isLoaded ? (src.includes('#') ? src : `${src}#t=0.1`) : undefined;

  return (
    <video
      ref={videoRef}
      src={videoSrc}
      controls
      preload={isLoaded ? 'metadata' : 'none'}
      playsInline
      muted
      style={{
        maxWidth: '100%',
        maxHeight: '400px',
        borderRadius: '4px',
        backgroundColor: '#f0f0f0',
        minHeight: '200px',
        display: 'block',
      }}
    />
  );
});

// Lazy-loaded video player page (YouTube, Vimeo, Streamable) with intersection observer
// With Safari fallback timeout to ensure content loads
const LazyPlayer: React.FC<{ src: string; style?: React.CSSProperties }> = React.memo(
  ({ src, style }) => {
    const [isLoaded, setIsLoaded] = React.useState(false);
    const containerRef = React.useRef<HTMLDivElement>(null);

    React.useEffect(() => {
      if (isLoaded) return;

      const container = containerRef.current;
      if (!container) return;

      // Safari fallback: timeout to ensure the player loads even if observer fails
      const fallbackTimer = setTimeout(() => {
        if (!isLoaded) setIsLoaded(true);
      }, 2000);

      const observer = new IntersectionObserver(
        (entries) => {
          if (entries[0].isIntersecting) {
            setIsLoaded(true);
            clearTimeout(fallbackTimer);
            observer.disconnect();
          }
        },
        { rootMargin: '100px', threshold: 0 }
      );

      observer.observe(container);
      return () => {
        clearTimeout(fallbackTimer);
        observer.disconnect();
      };
    }, [isLoaded]);

    return (
      <div
        ref={containerRef}
        style={{
          ...style,
          width: style?.width || '100%',
          height: style?.height || '315px',
          maxWidth: '560px',
          backgroundColor: isLoaded ? '#fff' : '#f0f0f0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {!isLoaded && <div style={{ color: '#999', fontSize: '14px' }}>Loading video...</div>}
        {isLoaded && (
          <iframe
            width="100%"
            height="100%"
            src={src}
            allow="accelerometer; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture"
            allowFullScreen
            title="Embedded Video"
            style={{ border: 'none' }}
          />
        )}
      </div>
    );
  }
);

// A linked .mp3. Nothing is fetched until play is pressed; a file that won't play becomes the plain link again.
const AudioLink: React.FC<{ src: string }> = React.memo(({ src }) => {
  const [failed, setFailed] = React.useState(false);
  if (failed)
    return (
      <a href={src} target="_blank" rel="noopener noreferrer" style={{ wordBreak: 'break-all' }}>
        {src}
      </a>
    );
  return (
    <audio
      src={src}
      controls
      preload="none"
      aria-label="Audio"
      // A quoted note opens its thread on click; the player's buttons shouldn't.
      onClick={(e) => e.stopPropagation()}
      onError={() => setFailed(true)}
      style={{ display: 'block', width: '100%', maxWidth: '400px' }}
    />
  );
});

const mediaBlock: React.CSSProperties = {
  marginTop: '5px',
  marginBottom: '5px',
  display: 'block',
};

/** The pictures and videos a note carries only as imeta tags (a kind 20 picture's text is just its caption). */
export const AttachedMedia: React.FC<{ event: { content: string; tags: string[][] } }> = React.memo(
  ({ event }) => {
    const { openLightbox } = useLightbox();
    const { images, videos } = React.useMemo(() => attachedMedia(event), [event]);
    return (
      <>
        {images.map((m) => (
          <div key={m.url} style={mediaBlock}>
            <LazyImage
              src={m.url}
              alt={m.alt || 'Embedded content'}
              onClick={() => openLightbox(m.url)}
            />
          </div>
        ))}
        {videos.map((m) => (
          <div key={m.url} style={mediaBlock}>
            <LazyVideo src={m.url} />
          </div>
        ))}
      </>
    );
  }
);

interface RichTextRendererProps {
  content: string;
  style?: React.CSSProperties;
  className?: string;
  depth?: number;
  /** Draw markdown images, ![alt](url): blog bodies only, a note's text is not markdown. */
  markdownImages?: boolean;
  /** Draw headings, lists, bold, italic and links as well as the images: recipes. */
  markdown?: boolean;
}

export const RichTextRenderer: React.FC<RichTextRendererProps> = React.memo(
  ({ content, style, className, depth = 0, markdownImages = false, markdown = false }) => {
    const { openLightbox } = useLightbox();
    if (!content) return null;

    // Prevent deep recursion
    if (depth > 1) {
      return (
        <div style={style} className={className}>
          {content}
        </div>
      );
    }

    const lines = content.split('\n');

    const renderWords = (text: string) =>
      text.split(' ').map((word, wordIndex) => {
        if (hasHiddenWord(word)) {
          return null;
        }

        // URL Handling
        const isUrl = word.match(/^https?:\/\/[^\s]+$/);
        if (isUrl) {
          const url = word;
          const kind = linkKind(url);

          // Image
          if (kind === 'image') {
            return (
              <div key={wordIndex} style={mediaBlock}>
                <LazyImage src={url} alt="Embedded content" onClick={() => openLightbox(url)} />
              </div>
            );
          }

          // Video
          if (kind === 'video') {
            return (
              <div key={wordIndex} style={mediaBlock}>
                <LazyVideo src={url} />
              </div>
            );
          }

          // Audio
          if (kind === 'audio') {
            return (
              <div key={wordIndex} style={mediaBlock}>
                <AudioLink src={url} />
              </div>
            );
          }

          // YouTube, Vimeo, Streamable
          const player = videoEmbed(url);
          if (player) {
            return (
              <LazyPlayer
                key={wordIndex}
                src={player}
                style={{ marginTop: '5px', marginBottom: '5px', display: 'block' }}
              />
            );
          }

          return (
            <span key={wordIndex}>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                style={{ wordBreak: 'break-all' }}
              >
                {url}
              </a>{' '}
            </span>
          );
        }

        // Nostr Entity Handling
        const isNostrMatch = word.match(
          /^nostr:((npub1|nprofile1|note1|nevent1|naddr1)[a-z0-9]+)$/i
        );
        if (isNostrMatch) {
          const entity = isNostrMatch[1];
          try {
            const decoded = nip19.decode(entity);
            const type = decoded.type;
            const data = decoded.data;

            if (type === 'npub' || type === 'nprofile') {
              const pubkey =
                type === 'npub' ? (data as string) : (data as { pubkey: string }).pubkey;
              if (!pubkey) return <span key={wordIndex}>{word} </span>;
              return <InternalMention key={wordIndex} pubkey={pubkey} originalText={word} />;
            }

            if (type === 'note' || type === 'nevent') {
              const note =
                type === 'note'
                  ? { id: data as string }
                  : (data as { id: string; relays?: string[]; author?: string });
              if (!note.id) return <span key={wordIndex}>{word} </span>;
              return (
                <EmbeddedNote
                  key={wordIndex}
                  id={note.id}
                  relays={note.relays}
                  author={note.author}
                  depth={depth + 1}
                />
              );
            }

            if (type === 'naddr') {
              const d = addressFromNaddr(entity);
              if (!d) return <span key={wordIndex}>{word} </span>;
              if (d.kind === 36787 || d.kind === 31337)
                return (
                  <Suspense key={wordIndex} fallback={null}>
                    <SongCard naddr={entity} />
                  </Suspense>
                );
              return (
                <Link
                  key={wordIndex}
                  to={addressPath(d, entity.toLowerCase())}
                  state={{ relays: d.relays }}
                  style={{ color: '#003399', fontWeight: 'bold' }}
                >
                  {word.slice(0, 20)}...
                </Link>
              );
            }
          } catch (e) {
            console.warn('Failed to decode nostr entity', word, e);
          }
        }

        return <span key={wordIndex}>{word} </span>;
      });

    const renderText = (text: string) =>
      !markdown
        ? renderWords(text)
        : // A run of spaces shows as one, but renderWords would make an element for each.
          inlineParts(text.replace(/ {2,}/g, ' ')).map((part, i) => {
            if (part.type === 'bold') return <strong key={i}>{renderWords(part.text)}</strong>;
            if (part.type === 'italic') return <em key={i}>{renderWords(part.text)}</em>;
            if (part.type !== 'link')
              return <React.Fragment key={i}>{renderWords(part.text)}</React.Fragment>;
            if (hasHiddenWord(`${part.text} ${part.href}`)) return null;
            return (
              <a key={i} href={part.href} target="_blank" rel="noopener noreferrer">
                {part.italic ? <em>{part.text}</em> : part.text}
              </a>
            );
          });

    const withImages = markdownImages || markdown;
    const fenced = withImages ? fencedLines(lines) : [];
    const renderLine = (line: string, lineIndex: number) => {
      if (!withImages || fenced[lineIndex]) return renderWords(line);
      if (!markdown) return renderImages(line);
      const block = markdownBlock(line);
      if (block.type === 'rule') return <hr />;
      if (block.type === 'heading') {
        const Heading = block.level <= 2 ? 'h2' : 'h3';
        return <Heading>{renderImages(block.text)}</Heading>;
      }
      if (block.type === 'item')
        return <div style={{ paddingLeft: '1em' }}>• {renderImages(block.text)}</div>;
      return renderImages(block.text);
    };
    const renderImages = (line: string) =>
      markdownImageParts(line).map((part, i) => {
        if (part.type === 'text')
          return <React.Fragment key={i}>{renderText(part.text)}</React.Fragment>;
        const { src, alt, href } = part;
        if (hasHiddenWord(`${src} ${alt} ${href ?? ''}`)) return null;
        return (
          <div key={i} style={mediaBlock}>
            {href ? (
              <a href={href} target="_blank" rel="noopener noreferrer">
                <LazyImage src={src} alt={alt} />
              </a>
            ) : (
              <LazyImage src={src} alt={alt} onClick={() => openLightbox(src)} />
            )}
          </div>
        );
      });

    return (
      <div style={style} className={className}>
        {lines.map((line, lineIndex) => (
          <div
            key={lineIndex}
            style={{
              minHeight: '1em',
              wordWrap: 'break-word',
              overflowWrap: 'break-word',
              wordBreak: 'break-word',
            }}
          >
            {renderLine(line, lineIndex)}
          </div>
        ))}
      </div>
    );
  }
);
