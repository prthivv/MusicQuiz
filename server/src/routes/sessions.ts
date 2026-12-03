import { Router, Request, Response } from 'express';
import fetch from 'node-fetch';
import * as spotifyClient from '../spotify/client';
import { sessionStore } from '../socket/sessionManager';
import { PlaylistMeta, GameMode } from '../types';

const router = Router();

function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  return authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
}

// POST /api/sessions
router.post('/', async (req: Request, res: Response) => {
  // 1. Extract access token
  const accessToken = extractToken(req);
  if (!accessToken) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  const {
    playlistId,
    config: rawConfig = {},
    refreshToken,
    tokenExpiresAt,
  } = req.body as {
    playlistId: string;
    config?: {
      totalRounds?: number;
      timeLimit?: number;
      mode?: string;
    };
    refreshToken?: string;
    tokenExpiresAt?: number;
  };

  if (!playlistId) {
    return res.status(400).json({ error: 'invalid_config', message: 'playlistId is required' });
  }

  // 2. Fetch tracks
  let tracks: Awaited<ReturnType<typeof spotifyClient.getTracks>>;
  try {
    tracks = await spotifyClient.getTracks(accessToken, playlistId);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'unknown error';
    return res.status(502).json({ error: 'spotify_error', message });
  }

  // 3. Apply config defaults
  const defaultTotalRounds = tracks.length >= 10 ? 10 : tracks.length;
  const totalRounds = rawConfig.totalRounds ?? defaultTotalRounds;
  const timeLimit = rawConfig.timeLimit ?? 30;
  const mode: GameMode = (rawConfig.mode as GameMode) ?? 'free_text';

  // 4. Validate final config
  if (totalRounds < 1 || totalRounds > tracks.length) {
    return res.status(400).json({
      error: 'invalid_config',
      message: `totalRounds must be between 1 and ${tracks.length} (the number of tracks in the playlist)`,
    });
  }
  if (timeLimit < 5 || timeLimit > 60) {
    return res.status(400).json({
      error: 'invalid_config',
      message: 'timeLimit must be between 5 and 60 seconds',
    });
  }
  if (mode !== 'free_text' && mode !== 'mcq') {
    return res.status(400).json({
      error: 'invalid_config',
      message: "mode must be 'free_text' or 'mcq'",
    });
  }

  const sessionConfig = { totalRounds, timeLimit, mode };

  // 5. Fetch playlist metadata
  let playlistMeta: PlaylistMeta;
  try {
    const response = await fetch(
      `https://api.spotify.com/v1/playlists/${playlistId}?fields=id,name,tracks(total),images`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!response.ok) {
      throw new Error('spotify_playlist_error');
    }
    const data = (await response.json()) as {
      id: string;
      name: string;
      tracks: { total: number };
      images: Array<{ url: string }>;
    };
    playlistMeta = {
      id: data.id,
      name: data.name,
      trackCount: data.tracks.total,
      imageUrl: data.images[0]?.url ?? null,
    };
  } catch {
    playlistMeta = {
      id: playlistId,
      name: 'Unknown Playlist',
      trackCount: tracks.length,
      imageUrl: null,
    };
  }

  // 6. Host socket ID is not available yet — will be set when host connects via JOIN_SESSION
  const hostSocketId = '';

  // 7. Create the session
  const session = sessionStore.create(
    hostSocketId,
    sessionConfig,
    playlistMeta,
    tracks,
    accessToken,
    refreshToken ?? '',
    tokenExpiresAt ?? 0
  );

  // 8. Return room code
  return res.status(200).json({ roomCode: session.roomCode });
});

export default router;
