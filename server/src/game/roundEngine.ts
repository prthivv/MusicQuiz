import { Server } from 'socket.io';
import { Session, RoundState, MCQOption, Track, SERVER_EVENTS } from '../types';
import { sessionStore } from '../socket/sessionManager';
import { resolveTrackPreviewUrl } from '../spotify/embed';
import { generateSmartMCQOptions } from './mcqGenerator';
import { scoreFreeText, scoreMCQ } from './scorer';

const AUTO_ADVANCE_SECONDS = 5;
const IMAGE_CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_IMAGE_CACHE = 1000;
const trackImageCache = new Map<string, { url: string | null; expiresAt: number }>();
const inFlightTrackImage = new Map<string, Promise<void>>();

/** Fetch album cover image for a track in the background if not already present */
async function resolveTrackImageUrl(track: Track): Promise<void> {
  if (track.imageUrl) return;

  const cached = trackImageCache.get(track.id);
  if (cached && Date.now() <= cached.expiresAt) {
    if (cached.url) track.imageUrl = cached.url;
    return;
  }

  const existing = inFlightTrackImage.get(track.id);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const oembedRes = await fetch(
        `https://open.spotify.com/oembed?url=${encodeURIComponent(`spotify:track:${track.id}`)}`
      );
      if (oembedRes.ok) {
        const oembed = (await oembedRes.json()) as { thumbnail_url?: string };
        const url = oembed.thumbnail_url ?? null;
        if (trackImageCache.size >= MAX_IMAGE_CACHE) {
          const oldest = trackImageCache.keys().next().value;
          if (oldest !== undefined) trackImageCache.delete(oldest);
        }
        trackImageCache.set(track.id, { url, expiresAt: Date.now() + IMAGE_CACHE_TTL_MS });
        if (url) track.imageUrl = url;
      }
    } catch {
      // Ignore image fetch failure
    }
  })();

  inFlightTrackImage.set(track.id, promise);
  try {
    await promise;
  } finally {
    inFlightTrackImage.delete(track.id);
  }
}

/** Build leaderboard sorted by score DESC, displayName ASC */
export function buildLeaderboard(session: Session) {
  return Array.from(session.players.values())
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.displayName.localeCompare(b.displayName);
    })
    .map((p, i) => ({ displayName: p.displayName, score: p.score, rank: i + 1 }));
}

export function emitFinalResults(session: Session, io: Server): void {
  session.prefetchedNext = null;
  if (session.nextRoundTimerHandle) {
    clearTimeout(session.nextRoundTimerHandle);
    session.nextRoundTimerHandle = null;
  }
  if (session.currentRound?.timerHandle) {
    clearInterval(session.currentRound.timerHandle);
    session.currentRound.timerHandle = null;
    session.currentRound.ended = true;
  }

  session.status = 'finished';
  sessionStore.touch(session.roomCode);
  const leaderboard = buildLeaderboard(session);
  const topScore = leaderboard[0]?.score ?? 0;
  const winners = leaderboard
    .filter((e) => e.score === topScore)
    .map((e) => e.displayName);

  io.to(session.roomCode).emit(SERVER_EVENTS.FINAL_RESULTS, {
    leaderboard,
    winners,
  });
}

/** Select a random unplayed track, preferring ones that already have a previewUrl */
function pickNextCandidate(session: Session, excludeIds?: Set<string>): Track | null {
  const unplayed = session.tracks.filter(
    (t) => !session.playedTrackIds.has(t.id) && !excludeIds?.has(t.id)
  );
  if (unplayed.length === 0) return null;

  const withPreview = unplayed.filter((t) => Boolean(t.previewUrl));
  const pool = withPreview.length > 0 ? withPreview : unplayed;
  const idx = Math.floor(Math.random() * pool.length);
  return pool[idx];
}

async function pickPlayableTrack(
  session: Session,
  markPlayed = true
): Promise<Track | null> {
  const triedIds = new Set<string>();
  let attempts = 0;
  while (attempts < 15) {
    const candidate = pickNextCandidate(session, triedIds);
    if (!candidate) return null;

    triedIds.add(candidate.id);
    if (markPlayed) {
      session.playedTrackIds.add(candidate.id);
    }
    if (candidate.previewUrl) return candidate;

    const resolved = await resolveTrackPreviewUrl(candidate);
    if (resolved) return candidate;

    attempts += 1;
  }
  return null;
}

/** Prefetch the next round's playable track, cover art, and smart MCQ distractors */
function prefetchNextRound(session: Session): void {
  if (session.status !== 'in_progress') return;

  void (async () => {
    try {
      const nextTrack = await pickPlayableTrack(session, false);
      if (!nextTrack || session.status !== 'in_progress') return;

      void resolveTrackImageUrl(nextTrack);

      const optionsPromise: Promise<MCQOption[] | null> =
        session.config.mode === 'mcq'
          ? generateSmartMCQOptions(nextTrack, session.tracks).catch(() => null)
          : Promise.resolve(null);

      session.prefetchedNext = { track: nextTrack, optionsPromise };
    } catch {
      // Prefetch failure is non-fatal; startRound will pick normally
    }
  })();
}

export function endRound(session: Session, io: Server): void {
  const round = session.currentRound;
  if (!round || round.ended) return;

  round.ended = true;
  if (round.timerHandle) {
    clearInterval(round.timerHandle);
    round.timerHandle = null;
  }

  // Compute answer speed (seconds) for players who actually submitted a guess
  const roundTimes: Record<string, number | null> = {};
  for (const [socketId, guess] of round.guesses) {
    const player = session.players.get(socketId);
    if (player) {
      const elapsedSec = Math.min(
        session.config.timeLimit,
        Math.max(0.1, Number(((guess.submittedAt - round.startedAt) / 1000).toFixed(1)))
      );
      roundTimes[player.displayName] = elapsedSec;
    }
  }

  // Award 0 to players who didn't guess
  for (const player of session.players.values()) {
    if (!round.guesses.has(player.socketId)) {
      roundTimes[player.displayName] = null;
      round.guesses.set(player.socketId, {
        title: '',
        artist: '',
        submittedAt: Date.now(),
        remainingTimeAtSubmit: 0,
        pointsAwarded: 0,
      });
    }
  }

  // Build per-round scores map (displayName → points)
  const roundScores: Record<string, number> = {};
  for (const [socketId, guess] of round.guesses) {
    const player = session.players.get(socketId);
    if (player) {
      player.score += guess.pointsAwarded;
      roundScores[player.displayName] = guess.pointsAwarded;
    }
  }

  const leaderboard = buildLeaderboard(session);
  sessionStore.touch(session.roomCode);

  io.to(session.roomCode).emit(SERVER_EVENTS.ROUND_ENDED, {
    correctAnswer: {
      title: round.track.title,
      artist: round.track.artist,
      imageUrl: round.track.imageUrl ?? null,
    },
    roundScores,
    roundTimes,
    leaderboard,
    autoAdvanceSeconds: AUTO_ADVANCE_SECONDS,
  });

  // Automatically advance to the next round (or final results) after 5 seconds
  if (session.nextRoundTimerHandle) {
    clearTimeout(session.nextRoundTimerHandle);
  }
  session.nextRoundTimerHandle = setTimeout(() => {
    session.nextRoundTimerHandle = null;
    if (session.status !== 'in_progress') return;

    const currentRoundNum = session.currentRound?.roundNumber ?? 0;
    if (currentRoundNum < session.config.totalRounds) {
      for (const player of session.players.values()) {
        player.currentGuess = null;
      }
      void startRound(session, io);
    } else {
      emitFinalResults(session, io);
    }
  }, AUTO_ADVANCE_SECONDS * 1000);
}

export async function startRound(session: Session, io: Server): Promise<void> {
  if (session.nextRoundTimerHandle) {
    clearTimeout(session.nextRoundTimerHandle);
    session.nextRoundTimerHandle = null;
  }
  if (session.currentRound?.timerHandle) {
    clearInterval(session.currentRound.timerHandle);
    session.currentRound.timerHandle = null;
  }

  const prevRoundNumber = session.currentRound?.roundNumber ?? 0;

  let track: Track | null = null;
  let prefetchedOptionsPromise: Promise<MCQOption[] | null> | null = null;

  if (
    session.prefetchedNext &&
    !session.playedTrackIds.has(session.prefetchedNext.track.id) &&
    session.prefetchedNext.track.previewUrl
  ) {
    track = session.prefetchedNext.track;
    prefetchedOptionsPromise = session.prefetchedNext.optionsPromise;
    session.playedTrackIds.add(track.id);
  }
  session.prefetchedNext = null;

  if (!track) {
    track = await pickPlayableTrack(session, true);
  }

  if (!track) {
    session.status = 'finished';
    io.to(session.roomCode).emit(SERVER_EVENTS.SESSION_ENDED, {
      reason: 'insufficient_previews',
    });
    return;
  }

  // Pre-fetch album art in the background while the round plays
  void resolveTrackImageUrl(track);

  let options: MCQOption[] | null = null;
  if (session.config.mode === 'mcq') {
    try {
      const prefetched = prefetchedOptionsPromise ? await prefetchedOptionsPromise : null;
      options = prefetched ?? (await generateSmartMCQOptions(track, session.tracks));
    } catch (err) {
      console.error('MCQ generation failed:', err);
      session.status = 'finished';
      io.to(session.roomCode).emit(SERVER_EVENTS.SESSION_ENDED, {
        reason: 'insufficient_previews',
      });
      return;
    }
  }

  const roundNumber = prevRoundNumber + 1; // 1-indexed
  const timeLimit = session.config.timeLimit;

  const round: RoundState = {
    roundNumber,
    track,
    options,
    startedAt: Date.now(),
    remainingTime: timeLimit,
    timerHandle: null,
    guesses: new Map(),
    ended: false,
  };

  session.currentRound = round;
  sessionStore.touch(session.roomCode);

  // Emit ROUND_STARTED — strip isCorrect from options sent to clients
  const clientOptions = options
    ? options.map(({ id, title, artist }) => ({ id, title, artist }))
    : null;

  io.to(session.roomCode).emit(SERVER_EVENTS.ROUND_STARTED, {
    roundNumber,
    previewUrl: track.previewUrl,
    remainingTime: timeLimit,
    options: clientOptions,
  });

  // Prefetch next round's track & smart distractors while this round plays
  if (roundNumber < session.config.totalRounds) {
    prefetchNextRound(session);
  }

  // Server-authoritative countdown
  round.timerHandle = setInterval(() => {
    round.remainingTime = Math.max(0, round.remainingTime - 1);
    io.to(session.roomCode).emit(SERVER_EVENTS.TIMER_TICK, {
      remainingTime: round.remainingTime,
    });

    if (round.remainingTime <= 0) {
      endRound(session, io);
    }
  }, 1000);
}

/** Check if all connected players have submitted; end round early if so */
export function checkAllGuessed(session: Session, io: Server): void {
  const round = session.currentRound;
  if (!round || round.ended) return;

  const connectedPlayers = Array.from(session.players.values()).filter(
    (p) => p.connected
  );

  if (connectedPlayers.length === 0) return;

  const allGuessed = connectedPlayers.every((p) => {
    const g = round.guesses.get(p.socketId);
    if (!g) return false;
    if (session.config.mode === 'free_text') {
      return Boolean(g.titleLocked && g.artistLocked);
    }
    return true;
  });

  if (allGuessed) {
    endRound(session, io);
  }
}

export { scoreFreeText, scoreMCQ };
