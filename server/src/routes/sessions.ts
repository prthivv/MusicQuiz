import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import * as spotifyClient from '../spotify/client';
import { getAppToken } from '../spotify/appToken';
import { sessionStore, clearSessionTimers } from '../socket/sessionManager';
import { PlaylistMeta, Track, GameMode, SERVER_EVENTS } from '../types';

const router = Router();

function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  return authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
}

function isHttpsUrl(val: unknown): val is string {
  return typeof val === 'string' && val.startsWith('https://');
}

function sanitizeTracks(rawTracks: unknown[]): Track[] {
  const valid: Track[] = [];
  for (const item of rawTracks) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    if (typeof t.id !== 'string' || !t.id || typeof t.title !== 'string' || typeof t.artist !== 'string') {
      continue;
    }
    valid.push({
      id: t.id,
      title: t.title,
      artist: t.artist,
      previewUrl: isHttpsUrl(t.previewUrl) ? t.previewUrl : null,
      imageUrl: isHttpsUrl(t.imageUrl) ? t.imageUrl : null,
    });
  }
  return valid;
}

// POST /api/sessions
// Accepts either:
//   A) { playlistId, playlist, tracks, config } — pre-fetched via /api/public/playlist (no user auth needed)
//   B) { playlistId, config } + Authorization: Bearer <userToken> — user-authenticated flow
router.post('/', async (req: Request, res: Response) => {
  const {
    empty,
    playlistId,
    playlist: prefetchedPlaylist,
    playlists: prefetchedPlaylists,
    tracks: prefetchedTracks,
    config: rawConfig = {},
    refreshToken,
    tokenExpiresAt,
    existingRoomCode,
    hostToken: providedHostToken,
  } = req.body as {
    empty?: boolean;
    playlistId?: string;
    playlist?: PlaylistMeta;
    playlists?: PlaylistMeta[];
    tracks?: Track[];
    config?: { totalRounds?: number; timeLimit?: number; mode?: string };
    refreshToken?: string;
    tokenExpiresAt?: number;
    existingRoomCode?: string;
    hostToken?: string;
  };

  // ── Path 0: Create an empty waiting room immediately so players can join ─
  if (empty) {
    const hostToken = crypto.randomBytes(16).toString('hex');
    const session = sessionStore.create(
      '',
      hostToken,
      { totalRounds: 10, timeLimit: 30, mode: 'free_text' },
      { id: '', name: '', trackCount: 0, imageUrl: null },
      [],
      extractToken(req) ?? '',
      refreshToken ?? '',
      tokenExpiresAt ?? 0,
      []
    );
    return res.status(200).json({ roomCode: session.roomCode, hostToken });
  }

  let tracks: Track[];
  let playlistMeta: PlaylistMeta;
  let playlistsMeta: PlaylistMeta[] = [];

  // ── Path A: pre-fetched data from public endpoint ────────────────────────
  if (prefetchedPlaylist && Array.isArray(prefetchedTracks) && prefetchedTracks.length > 0) {
    tracks = sanitizeTracks(prefetchedTracks);
    if (tracks.length === 0) {
      return res.status(400).json({ error: 'invalid_config', message: 'Playlist contains no valid tracks.' });
    }
    playlistMeta = {
      id: String(prefetchedPlaylist.id ?? ''),
      name: String(prefetchedPlaylist.name ?? 'Playlist'),
      trackCount: tracks.length,
      imageUrl: typeof prefetchedPlaylist.imageUrl === 'string' ? prefetchedPlaylist.imageUrl : null,
    };
    playlistsMeta = Array.isArray(prefetchedPlaylists) && prefetchedPlaylists.length > 0
      ? prefetchedPlaylists
      : [playlistMeta];
  }
  // ── Path B: fetch using user token or app token ──────────────────────────
  else {
    if (!playlistId || !/^[A-Za-z0-9]+$/.test(playlistId)) {
      return res.status(400).json({ error: 'invalid_config', message: 'A valid playlistId is required' });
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
      if (message === 'spotify_unauthorized') {
        return res.status(401).json({ error: 'spotify_unauthorized', message: 'Spotify session expired. Please log in again.' });
      }
      return res.status(502).json({ error: 'spotify_error', message });
    }

    if (tracks.length === 0) {
      return res.status(400).json({ error: 'invalid_config', message: 'Playlist contains no playable tracks.' });
    }

    // Fetch playlist metadata
    try {
      const response = await fetch(
        `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}?fields=id,name,images`,
        { headers: { Authorization: `Bearer ${tokenToUse}` } }
      );
      if (!response.ok) throw new Error('metadata_error');
      const data = (await response.json()) as {
        id: string;
        name: string;
        images?: Array<{ url: string }>;
      };
      playlistMeta = {
        id: data.id,
        name: data.name,
        trackCount: tracks.length,
        imageUrl: data.images?.[0]?.url ?? null,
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

  if (!Number.isInteger(totalRounds) || totalRounds < 1 || totalRounds > tracks.length) {
    return res.status(400).json({
      error: 'invalid_config',
      message: `totalRounds must be an integer between 1 and ${tracks.length}`,
    });
  }
  if (!Number.isInteger(timeLimit) || timeLimit < 5 || timeLimit > 60) {
    return res.status(400).json({
      error: 'invalid_config',
      message: 'timeLimit must be an integer between 5 and 60 seconds',
    });
  }
  if (mode !== 'free_text' && mode !== 'mcq') {
    return res.status(400).json({ error: 'invalid_config', message: "mode must be 'free_text' or 'mcq'" });
  }

  // Reuse existing room if host is starting a new game while keeping players
  if (existingRoomCode && providedHostToken) {
    const existing = sessionStore.get(existingRoomCode.toUpperCase());
    if (existing && existing.hostToken === providedHostToken) {
      clearSessionTimers(existing);
      existing.status = 'waiting';
      existing.config = { totalRounds, timeLimit, mode };
      existing.playlist = playlistMeta;
      existing.playlists = playlistsMeta.length > 0 ? playlistsMeta : [playlistMeta];
      existing.tracks = tracks;
      existing.playedTrackIds.clear();
      existing.currentRound = null;
      for (const player of existing.players.values()) {
        player.score = 0;
        player.currentGuess = null;
      }
      sessionStore.touch(existing.roomCode);

      const io = req.app.get('io');
      if (io) {
        io.to(existing.roomCode).emit(SERVER_EVENTS.PLAYLISTS_UPDATED, {
          playlists: existing.playlists,
        });
        io.to(existing.roomCode).emit(SERVER_EVENTS.CONFIG_UPDATED, {
          config: existing.config,
        });
      }

      return res.status(200).json({ roomCode: existing.roomCode, hostToken: existing.hostToken });
    }
  }

  const hostToken = crypto.randomBytes(16).toString('hex');
  const session = sessionStore.create(
    '',
    hostToken,
    { totalRounds, timeLimit, mode },
    playlistMeta,
    tracks,
    extractToken(req) ?? '',
    refreshToken ?? '',
    tokenExpiresAt ?? 0,
    playlistsMeta
  );

  return res.status(200).json({ roomCode: session.roomCode, hostToken });
});

// PUT /api/sessions/:roomCode/setup
// Live-updates playlists, tracks, and config in a waiting room while players join
router.put('/:roomCode/setup', (req: Request, res: Response) => {
  const roomCode = req.params.roomCode.toUpperCase();
  const session = sessionStore.get(roomCode);
  if (!session) {
    return res.status(404).json({ error: 'room_not_found', message: 'Room not found.' });
  }

  const { hostToken, playlists = [], tracks: rawTracks = [], config: rawConfig = {} } = req.body as {
    hostToken?: string;
    playlists?: PlaylistMeta[];
    tracks?: unknown[];
    config?: { totalRounds?: number; timeLimit?: number; mode?: string };
  };

  if (!hostToken || hostToken !== session.hostToken) {
    return res.status(403).json({ error: 'not_host', message: 'Only the host can update room setup.' });
  }

  if (session.status !== 'waiting') {
    return res.status(400).json({ error: 'game_in_progress', message: 'Cannot change playlists while game is in progress.' });
  }

  const tracks = sanitizeTracks(Array.isArray(rawTracks) ? rawTracks : []);
  const sanitizedPlaylists: PlaylistMeta[] = Array.isArray(playlists)
    ? playlists.map((p) => ({
        id: String(p.id ?? ''),
        name: String(p.name ?? 'Playlist'),
        trackCount: Number(p.trackCount) || 0,
        imageUrl: isHttpsUrl(p.imageUrl) ? p.imageUrl : null,
      }))
    : [];

  const maxRounds = Math.max(1, tracks.length);
  const totalRounds = Math.min(maxRounds, Math.max(1, Math.floor(Number(rawConfig.totalRounds) || Math.min(10, maxRounds))));
  const timeLimit = Math.min(60, Math.max(5, Math.floor(Number(rawConfig.timeLimit) || 30)));
  const mode: GameMode = rawConfig.mode === 'mcq' ? 'mcq' : 'free_text';

  session.playlists = sanitizedPlaylists;
  session.playlist = sanitizedPlaylists[0] ?? { id: '', name: '', trackCount: 0, imageUrl: null };
  session.tracks = tracks;
  session.config = { totalRounds, timeLimit, mode };
  sessionStore.touch(roomCode);

  const io = req.app.get('io');
  if (io) {
    io.to(roomCode).emit(SERVER_EVENTS.PLAYLISTS_UPDATED, {
      playlists: session.playlists,
    });
    io.to(roomCode).emit(SERVER_EVENTS.CONFIG_UPDATED, {
      config: session.config,
    });
  }

  return res.status(200).json({
    playlists: session.playlists,
    config: session.config,
    trackCount: session.tracks.length,
  });
});

export default router;
