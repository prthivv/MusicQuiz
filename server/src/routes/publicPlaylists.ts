/**
 * Public playlist lookup — no user auth required.
 * Fetches playlist metadata, tracks, and 30s audio previews from Spotify's public embed.
 */
import { Router, Request, Response } from 'express';
import { fetchPlaylistFromEmbed, PlaylistNotFoundError } from '../spotify/embed';

const router = Router();

/**
 * GET /api/public/playlist/:playlistId
 * Returns playlist metadata + tracks.
 */
router.get('/:playlistId', async (req: Request, res: Response) => {
  const { playlistId } = req.params;

  if (!/^[A-Za-z0-9]+$/.test(playlistId)) {
    return res.status(400).json({
      error: 'invalid_playlist_id',
      message: 'Invalid Spotify playlist ID.',
    });
  }

  try {
    const { playlist, tracks } = await fetchPlaylistFromEmbed(playlistId);

    if (tracks.length < 4) {
      return res.status(400).json({
        error: 'too_few_tracks',
        message: `This playlist only has ${tracks.length} playable track(s). You need at least 4.`,
      });
    }

    return res.status(200).json({ playlist, tracks });
  } catch (err: unknown) {
    if (err instanceof PlaylistNotFoundError) {
      return res.status(404).json({
        error: 'playlist_not_found',
        message: err.message,
      });
    }
    const message = err instanceof Error ? err.message : 'Unknown error';
    return res.status(502).json({ error: 'server_error', message });
  }
});

export default router;
