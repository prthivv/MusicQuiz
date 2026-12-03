import fetch from 'node-fetch';
import { PlaylistMeta, Track } from '../types';
import { config } from '../config';

export async function getPlaylists(accessToken: string): Promise<PlaylistMeta[]> {
  const results: PlaylistMeta[] = [];
  let url: string | null = 'https://api.spotify.com/v1/me/playlists?limit=50';

  while (url) {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (response.status !== 200) {
      throw new Error('spotify_api_error');
    }

    const data = (await response.json()) as {
      items: Array<{
        id: string;
        name: string;
        tracks: { total: number };
        images: Array<{ url: string }>;
      }>;
      next: string | null;
    };

    for (const item of data.items) {
      results.push({
        id: item.id,
        name: item.name,
        trackCount: item.tracks.total,
        imageUrl: item.images[0]?.url ?? null,
      });
    }

    url = data.next ?? null;
  }

  return results.filter((p) => p.trackCount >= 4);
}

export async function getTracks(accessToken: string, playlistId: string): Promise<Track[]> {
  const results: Track[] = [];
  let url: string | null =
    `https://api.spotify.com/v1/playlists/${playlistId}/tracks?limit=100&fields=next,items(track(id,name,preview_url,artists))`;

  while (url) {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (response.status !== 200) {
      throw new Error('spotify_api_error');
    }

    const data = (await response.json()) as {
      items: Array<{
        track: {
          id: string | null;
          name: string;
          preview_url: string | null;
          artists: Array<{ name: string }>;
        } | null;
      }>;
      next: string | null;
    };

    for (const item of data.items) {
      if (!item.track || item.track.id === null) {
        continue;
      }
      results.push({
        id: item.track.id,
        title: item.track.name,
        artist: item.track.artists[0]?.name ?? 'Unknown Artist',
        previewUrl: item.track.preview_url ?? null,
      });
    }

    url = data.next ?? null;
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
