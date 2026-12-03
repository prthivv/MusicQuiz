import { Router, Request, Response } from 'express';
import * as spotifyClient from '../spotify/client';

const router = Router();

function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  return authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
}

// GET /api/playlists
router.get('/', async (req: Request, res: Response) => {
  const accessToken = extractToken(req);
  if (!accessToken) return res.status(401).json({ error: 'unauthorized' });

  try {
    const playlists = await spotifyClient.getPlaylists(accessToken);
    return res.status(200).json({ playlists });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'unknown error';
    if (message === 'spotify_unauthorized') {
      return res.status(401).json({ error: 'spotify_unauthorized', message });
    }
    return res.status(502).json({ error: 'spotify_error', message });
  }
});

// GET /api/playlists/:playlistId/tracks
router.get('/:playlistId/tracks', async (req: Request, res: Response) => {
  const accessToken = extractToken(req);
  if (!accessToken) return res.status(401).json({ error: 'unauthorized' });

  try {
    const tracks = await spotifyClient.getTracks(accessToken, req.params.playlistId);
    return res.status(200).json({ tracks });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'unknown error';
    if (message === 'spotify_unauthorized') {
      return res.status(401).json({ error: 'spotify_unauthorized', message });
    }
    if (message === 'invalid_playlist_id') {
      return res.status(400).json({ error: 'invalid_playlist_id', message });
    }
    return res.status(502).json({ error: 'spotify_error', message });
  }
});

export default router;
