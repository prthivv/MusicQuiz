import { Router, Request, Response } from 'express';
import * as spotifyClient from '../spotify/client';
import { getAppToken } from '../spotify/appToken';
import { sessionStore } from '../socket/sessionManager';
import { PlaylistMeta, Track, GameMode } from '../types';

const router = Router();

function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  return authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
}

// POST /api/sessions
// Accepts either:
//   A) { playlistId, playlist, tracks, config } — pre-fetched via /api/public/playlist (no user auth needed)
//   B) { playlistId, config } + Authorization: Bearer <userToken> — user-authenticated flow
router.post('/', async (req: Request, res: Response) => {
  const {
    playlistId,
    playlist: prefetchedPlaylist,
    tracks: prefetchedTracks,
    config: rawConfig = {},
    refreshToken,
    tokenExpiresAt,
  } = req.body as {
    playlistId?: string;
    playlist?: PlaylistMeta;
    tracks?: Track[];
    config?: { totalRounds?: number; timeLimit?: number; mode?: string };
    refreshToken?: string;
    tokenExpiresAt?: number;
  };

  let tracks: Track[];
  let playlistMeta: PlaylistMeta;

  // ── Path A: pre-fetched data from public endpoint ────────────────────────
  if (prefetchedPlaylist && prefetchedTracks && prefetchedTracks.length > 0) {
    tracks = prefetchedTracks;
    playlistMeta = prefetchedPlaylist;
  }
  // ── Path B: fetch using user token or app token ──────────────────────────
  else {
    if (!playlistId) {
      return res.status(400).json({ error: 'invalid_config', message: 'playlistId is required' });
    }

    const userToken = extractToken(req);
    let tokenToUse: string;

    if (userToken) {
      tokenToUse = userToken;
    } else {
      // Fall back to app token for public playlists
      try {
        tokenToUse = await getAppToken();
      } catch {
        return res.status(503).json({ error: 'auth_error', message: 'Could not authenticate with Spotify.' });
      }
    }

    try {
      tracks = await spotifyClient.getTracks(tokenToUse, playlistId);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'unknown error';
      return res.status(502).json({ error: 'spotify_error', message });
    }

    // Fetch playlist metadata
    try {
      const response = await fetch(
        `https://api.spotify.com/v1/playlists/${playlistId}?fields=id,name,tracks(total),images`,
        { headers: { Authorization: `Bearer ${tokenToUse}` } }
      );
      if (!response.ok) throw new Error('metadata_error');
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
  }

  // ── Config defaults and validation ───────────────────────────────────────
  const defaultTotalRounds = tracks.length >= 10 ? 10 : tracks.length;
  const totalRounds = rawConfig.totalRounds ?? defaultTotalRounds;
  const timeLimit = rawConfig.timeLimit ?? 30;
  const mode: GameMode = (rawConfig.mode as GameMode) ?? 'free_text';

  if (totalRounds < 1 || totalRounds > tracks.length) {
    return res.status(400).json({
      error: 'invalid_config',
      message: `totalRounds must be between 1 and ${tracks.length}`,
    });
  }
  if (timeLimit < 5 || timeLimit > 60) {
    return res.status(400).json({
      error: 'invalid_config',
      message: 'timeLimit must be between 5 and 60 seconds',
    });
  }
  if (mode !== 'free_text' && mode !== 'mcq') {
    return res.status(400).json({ error: 'invalid_config', message: "mode must be 'free_text' or 'mcq'" });
  }

  const session = sessionStore.create(
    '',
    { totalRounds, timeLimit, mode },
    playlistMeta,
    tracks,
    extractToken(req) ?? '',
    refreshToken ?? '',
    tokenExpiresAt ?? 0
  );

  return res.status(200).json({ roomCode: session.roomCode });
});

export default router;
