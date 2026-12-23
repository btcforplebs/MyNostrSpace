import { useState, useEffect } from 'react';
import NDK, { NDKEvent, NDKSubscriptionCacheUsage } from '@nostr-dev-kit/ndk';
import type { NDKFilter } from '@nostr-dev-kit/ndk';
import { profileVideos, videoEmbed } from '../../lib/content/profileVideos';

// Helper component for thumbnails
const VideoThumbnail = ({ src }: { src: string }) => {
  return (
    <video
      src={src}
      preload="metadata"
      style={{
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        display: 'block',
      }}
      muted
      playsInline
    />
  );
};

export interface VideoItem {
  id: string;
  url: string;
  thumb?: string;
  title: string;
  created_at: number;
}

export const ProfileVideos = ({
  ndk,
  pubkey: hexPubkey,
}: {
  ndk: NDK | undefined;
  pubkey: string;
}) => {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedVideo, setExpandedVideo] = useState<string | null>(null);

  useEffect(() => {
    if (!ndk || !hexPubkey) return;
    setLoading(true);

    const filter: NDKFilter = {
      kinds: [1, 20],
      authors: [hexPubkey],
      limit: 100,
    };

    const imetaFilter: NDKFilter = {
      kinds: [1063],
      authors: [hexPubkey],
      limit: 100,
    };

    const sub = ndk.subscribe([filter, imetaFilter], {
      closeOnEose: false,
      cacheUsage: NDKSubscriptionCacheUsage.CACHE_FIRST,
    });

    const newVideos: VideoItem[] = [];

    sub.on('event', (ev: NDKEvent) => {
      for (const { url, thumb } of profileVideos(ev)) {
        const title = ev.kind === 1063 ? ev.content : ev.content.length < 50 ? ev.content : '';
        newVideos.push({
          id: ev.id + '-' + url,
          url,
          thumb,
          title: title || 'Video',
          created_at: ev.created_at || 0,
        });
      }
    });

    sub.on('eose', () => {
      const unique = Array.from(new Map(newVideos.map((p) => [p.url, p])).values());
      unique.sort((a, b) => b.created_at - a.created_at);
      setVideos(unique);
      setLoading(false);
    });

    return () => {
      sub.stop();
    };
  }, [ndk, hexPubkey]);

  if (loading && videos.length === 0)
    return <div style={{ padding: '20px' }}>Loading Videos...</div>;
  if (videos.length === 0) return <div style={{ padding: '20px' }}>No videos found.</div>;

  return (
    <div className="media-gallery">
      {videos.map((video) => {
        const isExpanded = expandedVideo === video.id;

        const renderVideoEmbed = (url: string) => {
          const embed = videoEmbed(url);
          if (embed) {
            return (
              <iframe
                src={`${embed}${embed.includes('?') ? '&' : '?'}autoplay=1`}
                title={video.title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture"
                allowFullScreen
                style={{ width: '100%', height: '100%', border: 'none' }}
              />
            );
          }
          return <video src={url} controls autoPlay style={{ width: '100%', height: '100%' }} />;
        };

        const isYoutube = video.url.includes('youtube.com') || video.url.includes('youtu.be');

        return (
          <div
            key={video.id}
            className={`gallery-item ${isExpanded ? 'expanded' : ''}`}
            style={{ aspectRatio: isExpanded ? '16/9' : '1' }}
          >
            {isExpanded ? (
              renderVideoEmbed(video.url)
            ) : (
              <div className="gallery-video-thumb" onClick={() => setExpandedVideo(video.id)}>
                {video.thumb ? (
                  <img src={video.thumb} alt={video.title} loading="lazy" />
                ) : !videoEmbed(video.url) ? (
                  <VideoThumbnail src={video.url} />
                ) : (
                  <div style={{ width: '100%', height: '100%', background: '#333' }} />
                )}
                <div className="gallery-play-overlay">
                  {isYoutube ? (
                    <div className="youtube-symbol" />
                  ) : (
                    <span className="gallery-play-icon">▶</span>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
