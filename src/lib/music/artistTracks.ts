// The tracks on a Wavlake artist's page, from the artist's answer and the albums that have arrived so far.

export interface WavlakeTrack {
  id: string;
  title: string;
  artist: string;
  albumArtUrl: string;
  url: string; // Embed URL or media URL
  link: string; // Wavlake page link
}

interface ApiTrack {
  id: string;
  title: string;
  albumArtUrl?: string;
  url?: string;
}
interface ApiArtist {
  name: string;
  artistArtUrl?: string;
  tracks?: unknown;
}

/** `albums` holds null where one hasn't arrived or failed. Without `albums` the artist's own few tracks are used. A
 *  track on two albums is listed once. */
export function artistTracks(artist: ApiArtist, albums?: unknown[]): WavlakeTrack[] {
  const tracks = new Map<string, WavlakeTrack>();
  for (const from of albums ?? [artist]) {
    const { tracks: items, albumArtUrl } = (from ?? {}) as {
      tracks?: ApiTrack[];
      albumArtUrl?: string;
    };
    for (const item of Array.isArray(items) ? items : []) {
      if (tracks.has(item.id)) continue;
      tracks.set(item.id, {
        id: item.id,
        title: item.title,
        artist: artist.name,
        albumArtUrl: item.albumArtUrl || albumArtUrl || artist.artistArtUrl || '',
        url: `https://embed.wavlake.com/track/${item.id}`,
        link: item.url || `https://wavlake.com/track/${item.id}`,
      });
    }
  }
  return [...tracks.values()];
}
