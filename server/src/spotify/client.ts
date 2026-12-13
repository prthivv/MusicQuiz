import { PlaylistMeta, Track } from '../types';
import { config } from '../config';
import { fetchPlaylistFromEmbed } from './embed';

export async function getPlaylists(accessToken: string): Promise<PlaylistMeta[]> {
  const results: PlaylistMeta[] = [];
  let url: string | null = 'https://api.spotify.com/v1/me/playlists?limit=50';

  while (url) {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (response.status === 401) {
      throw new Error('spotify_unauthorized');
    }
    if (response.status !== 200) {
      throw new Error('spotify_api_error');
    }

    const data = (await response.json()) as {
      items?: Array<{
        id: string;
        name: string;
        items?: { total?: number };
        tracks?: { total?: number };
        images?: Array<{ url: string }>;
      }>;
      next?: string | null;
    };

    for (const item of data.items ?? []) {
      const trackCount = item.items?.total ?? item.tracks?.total ?? 0;
      results.push({
        id: item.id,
        name: item.name,
        trackCount,
        imageUrl: item.images?.[0]?.url ?? null,
      });
    }

    url = data.next ?? null;
  }

  return results.filter((p) => p.trackCount >= 4);
}

interface RawSpotifyTrack {
  id?: string | null;
  name?: string;
  preview_url?: string | null;
  artists?: Array<{ name?: string }>;
  album?: { images?: Array<{ url?: string }> };
}

async function fetchPlaylistItemsPage(
  accessToken: string,
  url: string
): Promise<{ tracks: Track[]; next: string | null }> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (response.status === 401) {
    throw new Error('spotify_unauthorized');
  }
  if (!response.ok) {
    throw new Error(`spotify_api_error:${response.status}`);
  }

  const data = (await response.json()) as {
    items?: Array<{
      item?: RawSpotifyTrack | null;
      track?: RawSpotifyTrack | null;
    }>;
    next?: string | null;
  };

  const tracks: Track[] = [];
  for (const entry of data.items ?? []) {
    const trackObj = entry.item ?? entry.track;
    if (!trackObj || !trackObj.id || !trackObj.name) continue;
    tracks.push({
      id: trackObj.id,
      title: trackObj.name,
      artist: trackObj.artists?.[0]?.name ?? 'Unknown Artist',
      previewUrl: trackObj.preview_url ?? null,
      imageUrl: trackObj.album?.images?.[0]?.url ?? null,
    });
  }

  return { tracks, next: data.next ?? null };
}

export async function getTracks(accessToken: string, playlistId: string): Promise<Track[]> {
  if (!/^[A-Za-z0-9]+$/.test(playlistId)) {
    throw new Error('invalid_playlist_id');
  }

  const results: Track[] = [];
  // Prefer the Feb 2026 /items endpoint; fall back to legacy /tracks if 404/400
  let url: string | null =
    `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/items?limit=100`;

  try {
    while (url) {
      const page = await fetchPlaylistItemsPage(accessToken, url);
      results.push(...page.tracks);
      url = page.next;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'spotify_unauthorized') throw err;

    // Fallback: legacy /tracks endpoint, then embed for public playlists
    results.length = 0;
    let legacyUrl: string | null =
      `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/tracks?limit=100&fields=next,items(track(id,name,preview_url,artists,album(images)))`;
    try {
      while (legacyUrl) {
        const page = await fetchPlaylistItemsPage(accessToken, legacyUrl);
        results.push(...page.tracks);
        legacyUrl = page.next;
      }
    } catch (legacyErr) {
      if (legacyErr instanceof Error && legacyErr.message === 'spotify_unauthorized') {
        throw legacyErr;
      }
      const embedData = await fetchPlaylistFromEmbed(playlistId);
      return embedData.tracks;
    }
  }

  // Enrich any tracks missing previewUrl from Spotify's public embed data when available
  if (results.some((t) => !t.previewUrl)) {
    try {
      const embedData = await fetchPlaylistFromEmbed(playlistId);
      const previewById = new Map(embedData.tracks.map((t) => [t.id, t.previewUrl]));
      for (const track of results) {
        if (!track.previewUrl) {
          track.previewUrl = previewById.get(track.id) ?? null;
        }
      }
    } catch {
      // Private playlists won't have embed data; keep tracks as returned by Web API
    }
  }

  return results;
}

export async function refreshAccessToken(
  refreshToken: string
): Promise<{ accessToken: string; expiresAt: number }> {
  const credentials = Buffer.from(
    `${config.spotify.clientId}:${config.spotify.clientSecret}`
  ).toString('base64');

  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}`,
  });

  if (!response.ok) {
    throw new Error('spotify_refresh_error');
  }

  const data = (await response.json()) as {
    access_token: string;
    expires_in: number;
  };

  return {
    accessToken: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
}
