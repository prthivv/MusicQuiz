import { PlaylistMeta, Track } from '../types';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const PLAYLIST_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const TRACK_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_PLAYLIST_CACHE = 100;
const MAX_TRACK_CACHE = 1000;

const embedPlaylistCache = new Map<string, CacheEntry<{ playlist: PlaylistMeta; tracks: Track[] }>>();
const inFlightEmbedPlaylist = new Map<string, Promise<{ playlist: PlaylistMeta; tracks: Track[] }>>();
const trackPreviewCache = new Map<string, CacheEntry<string | null>>();
const inFlightTrackPreview = new Map<string, Promise<string | null>>();

function getCachedValue<T>(cache: Map<string, CacheEntry<T>>, key: string): T | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return undefined;
  }
  return entry.value;
}

function setCachedValue<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T, ttlMs: number, maxSize: number): void {
  if (cache.size >= maxSize) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

interface EmbedTrackItem {
  uri?: string;
  uid?: string;
  title?: string;
  subtitle?: string;
  entityType?: string;
  audioPreview?: {
    url?: string | null;
  } | null;
}

interface EmbedEntity {
  id?: string;
  name?: string;
  title?: string;
  coverArt?: {
    sources?: Array<{ url?: string }>;
  };
  trackList?: EmbedTrackItem[];
}

export class PlaylistNotFoundError extends Error {
  constructor(message = 'Playlist not found. Make sure the link is correct and the playlist is public.') {
    super(message);
    this.name = 'PlaylistNotFoundError';
  }
}

/**
 * Fetches playlist metadata and tracks (including audioPreview URLs) from Spotify's
 * public embed page, which works for both user-created public playlists and Spotify
 * editorial playlists without requiring Extended Quota Mode.
 */
export async function fetchPlaylistFromEmbed(playlistId: string): Promise<{
  playlist: PlaylistMeta;
  tracks: Track[];
}> {
  if (!/^[A-Za-z0-9]+$/.test(playlistId)) {
    throw new Error('invalid_playlist_id');
  }

  const cached = getCachedValue(embedPlaylistCache, playlistId);
  if (cached) {
    return {
      playlist: { ...cached.playlist },
      tracks: cached.tracks.map((t) => ({ ...t })),
    };
  }

  const existing = inFlightEmbedPlaylist.get(playlistId);
  if (existing) {
    const data = await existing;
    return {
      playlist: { ...data.playlist },
      tracks: data.tracks.map((t) => ({ ...t })),
    };
  }

  const promise = (async () => {
    const res = await fetch(`https://open.spotify.com/embed/playlist/${encodeURIComponent(playlistId)}`);
    if (res.status === 404) {
      throw new PlaylistNotFoundError();
    }
    if (!res.ok) {
      throw new Error(`Spotify embed request failed with status ${res.status}`);
    }

    const html = await res.text();
    const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/);
    if (!match) {
      throw new PlaylistNotFoundError();
    }

    const nextData = JSON.parse(match[1]) as {
      props?: {
        pageProps?: {
          state?: {
            data?: {
              entity?: EmbedEntity;
            };
          };
        };
      };
    };

    const entity = nextData?.props?.pageProps?.state?.data?.entity;
    if (!entity || !Array.isArray(entity.trackList)) {
      throw new PlaylistNotFoundError();
    }

    const tracks: Track[] = [];
    for (const item of entity.trackList) {
      if (item.entityType && item.entityType !== 'track') continue;
      if (!item.title) continue;

      const uriId = item.uri?.startsWith('spotify:track:') ? item.uri.slice('spotify:track:'.length) : null;
      const id = uriId || item.uid;
      if (!id) continue;

      tracks.push({
        id,
        title: item.title,
        artist: item.subtitle ?? 'Unknown Artist',
        previewUrl: item.audioPreview?.url ?? null,
      });
    }

    const playlist: PlaylistMeta = {
      id: entity.id || playlistId,
      name: entity.name || entity.title || 'Spotify Playlist',
      trackCount: tracks.length,
      imageUrl: entity.coverArt?.sources?.[0]?.url ?? null,
    };

    const result = { playlist, tracks };
    setCachedValue(embedPlaylistCache, playlistId, result, PLAYLIST_CACHE_TTL_MS, MAX_PLAYLIST_CACHE);
    return result;
  })();

  inFlightEmbedPlaylist.set(playlistId, promise);
  try {
    const data = await promise;
    return {
      playlist: { ...data.playlist },
      tracks: data.tracks.map((t) => ({ ...t })),
    };
  } finally {
    inFlightEmbedPlaylist.delete(playlistId);
  }
}

/**
 * Resolves a 30-second preview URL for a single track via Spotify's public track
 * embed page (works even when the parent playlist is private), with an iTunes
 * Search API fallback if Spotify has no preview for that track.
 */
export async function resolveTrackPreviewUrl(track: Track): Promise<string | null> {
  if (track.previewUrl) return track.previewUrl;

  const cached = getCachedValue(trackPreviewCache, track.id);
  if (cached !== undefined) {
    if (cached) track.previewUrl = cached;
    return cached;
  }

  const existing = inFlightTrackPreview.get(track.id);
  if (existing) {
    const url = await existing;
    if (url) track.previewUrl = url;
    return url;
  }

  const promise = (async () => {
    if (/^[A-Za-z0-9]+$/.test(track.id)) {
      try {
        const res = await fetch(`https://open.spotify.com/embed/track/${encodeURIComponent(track.id)}`);
        if (res.ok) {
          const html = await res.text();
          const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/);
          if (match) {
            const nextData = JSON.parse(match[1]) as {
              props?: {
                pageProps?: {
                  state?: {
                    data?: {
                      entity?: {
                        audioPreview?: { url?: string | null } | null;
                      };
                    };
                  };
                };
              };
            };
            const url = nextData?.props?.pageProps?.state?.data?.entity?.audioPreview?.url;
            if (url) {
              setCachedValue(trackPreviewCache, track.id, url, TRACK_CACHE_TTL_MS, MAX_TRACK_CACHE);
              return url;
            }
          }
        }
      } catch {
        // Fall through to iTunes fallback
      }
    }

    // Fallback: iTunes Search API (30s m4a preview)
    try {
      const query = encodeURIComponent(`${track.title} ${track.artist}`);
      const itunesRes = await fetch(`https://itunes.apple.com/search?term=${query}&entity=song&limit=1`);
      if (itunesRes.ok) {
        const data = (await itunesRes.json()) as {
          results?: Array<{ previewUrl?: string; artworkUrl100?: string }>;
        };
        const first = data.results?.[0];
        if (first?.artworkUrl100 && !track.imageUrl) {
          track.imageUrl = first.artworkUrl100.replace('100x100bb', '300x300bb');
        }
        const url = first?.previewUrl;
        if (url && url.startsWith('https://')) {
          setCachedValue(trackPreviewCache, track.id, url, TRACK_CACHE_TTL_MS, MAX_TRACK_CACHE);
          return url;
        }
      }
    } catch {
      // Ignore fallback failure
    }

    setCachedValue(trackPreviewCache, track.id, null, PLAYLIST_CACHE_TTL_MS, MAX_TRACK_CACHE);
    return null;
  })();

  inFlightTrackPreview.set(track.id, promise);
  try {
    const url = await promise;
    if (url) track.previewUrl = url;
    return url;
  } finally {
    inFlightTrackPreview.delete(track.id);
  }
}

/** Exposed for testing */
export function clearEmbedCaches(): void {
  embedPlaylistCache.clear();
  trackPreviewCache.clear();
}
