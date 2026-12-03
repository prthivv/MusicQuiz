/**
 * Public playlist lookup — no user auth required.
 * Uses Spotify's Client Credentials flow so anyone can paste a playlist link.
 */
import { Router, Request, Response } from 'express';
import { getAppToken } from '../spotify/appToken';
import { PlaylistMeta, Track } from '../types';

const router = Router();

/**
 * GET /api/public/playlist/:playlistId
 * Returns playlist metadata + tracks using the server's own Spotify credentials.
 */
router.get('/:playlistId', async (req: Request, res: Response) => {
  const { playlistId } = req.params;

  try {
    const token = await getAppToken();

    // Fetch playlist metadata
    const metaRes = await fetch(
      `https://api.spotify.com/v1/playlists/${playlistId}?fields=id,name,tracks(total),images`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (metaRes.status === 404) {
      return res.status(404).json({ error: 'playlist_not_found', message: 'Playlist not found. Make sure the link is correct and the playlist is public.' });
    }
    if (!metaRes.ok) {
      return res.status(502).json({ error: 'spotify_error', message: 'Failed to fetch playlist from Spotify.' });
    }

    const meta = (await metaRes.json()) as {
      id: string;
      name: string;
      tracks: { total: number };
      images: Array<{ url: string }>;
    };

    if (meta.tracks.total < 4) {
      return res.status(400).json({ error: 'too_few_tracks', message: `This playlist only has ${meta.tracks.total} track(s). You need at least 4.` });
    }

    // Fetch all tracks
    const tracks: Track[] = [];
    let url: string | null =
      `https://api.spotify.com/v1/playlists/${playlistId}/tracks?limit=100&fields=next,items(track(id,name,preview_url,artists))`;

    while (url) {
      const trackRes = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!trackRes.ok) break;

      const data = (await trackRes.json()) as {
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
        if (!item.track || item.track.id === null) continue;
        tracks.push({
          id: item.track.id,
          title: item.track.name,
          artist: item.track.artists[0]?.name ?? 'Unknown Artist',
          previewUrl: item.track.preview_url ?? null,
        });
      }

      url = data.next ?? null;
    }

    const playlist: PlaylistMeta = {
      id: meta.id,
      name: meta.name,
      trackCount: meta.tracks.total,
      imageUrl: meta.images[0]?.url ?? null,
    };

    return res.status(200).json({ playlist, tracks });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return res.status(502).json({ error: 'server_error', message });
  }
});

export default router;
