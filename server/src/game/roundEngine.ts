import { Server } from 'socket.io';
import { Session, RoundState, MCQOption, Track, SERVER_EVENTS } from '../types';
import { sessionStore } from '../socket/sessionManager';
import { getAppToken } from '../spotify/appToken';
import { generateMCQOptions } from './mcqGenerator';
import { scoreFreeText, scoreMCQ } from './scorer';

const AUTO_ADVANCE_SECONDS = 5;

/** Fetch album cover image for a track in the background if not already present */
async function resolveTrackImageUrl(track: Track): Promise<void> {
  if (track.imageUrl) return;
  try {
    const token = await getAppToken();
    const res = await fetch(`https://api.spotify.com/v1/tracks/${encodeURIComponent(track.id)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = (await res.json()) as { album?: { images?: Array<{ url?: string }> } };
      const img = data.album?.images?.[0]?.url;
      if (img) {
        track.imageUrl = img;
        return;
      }
    }
  } catch {
    // Fall back to oEmbed below
  }

  try {
    const oembedRes = await fetch(
      `https://open.spotify.com/oembed?url=${encodeURIComponent(`spotify:track:${track.id}`)}`
    );
    if (oembedRes.ok) {
      const oembed = (await oembedRes.json()) as { thumbnail_url?: string };
      if (oembed.thumbnail_url) {
        track.imageUrl = oembed.thumbnail_url;
      }
    }
  } catch {
    // Ignore image fetch failure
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

/** Select a random unplayed track that has a previewUrl */
function pickNextTrack(session: Session) {
  const eligible = session.tracks.filter(
    (t) => Boolean(t.previewUrl) && !session.playedTrackIds.has(t.id)
  );
  if (eligible.length === 0) return null;
  const idx = Math.floor(Math.random() * eligible.length);
  return eligible[idx];
}

export function endRound(session: Session, io: Server): void {
  const round = session.currentRound;
  if (!round || round.ended) return;

  round.ended = true;
  if (round.timerHandle) {
    clearInterval(round.timerHandle);
    round.timerHandle = null;
  }

  // Award 0 to players who didn't guess
  for (const player of session.players.values()) {
    if (!round.guesses.has(player.socketId)) {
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

    if (session.playedTrackIds.size < session.config.totalRounds) {
      for (const player of session.players.values()) {
        player.currentGuess = null;
      }
      startRound(session, io);
    } else {
      emitFinalResults(session, io);
    }
  }, AUTO_ADVANCE_SECONDS * 1000);
}

export function startRound(session: Session, io: Server): void {
  if (session.nextRoundTimerHandle) {
    clearTimeout(session.nextRoundTimerHandle);
    session.nextRoundTimerHandle = null;
  }
  if (session.currentRound?.timerHandle) {
    clearInterval(session.currentRound.timerHandle);
    session.currentRound.timerHandle = null;
  }

  const track = pickNextTrack(session);

  if (!track) {
    session.status = 'finished';
    io.to(session.roomCode).emit(SERVER_EVENTS.SESSION_ENDED, {
      reason: 'insufficient_previews',
    });
    return;
  }

  session.playedTrackIds.add(track.id);
  // Pre-fetch album art in the background while the round plays
  void resolveTrackImageUrl(track);

  let options: MCQOption[] | null = null;
  if (session.config.mode === 'mcq') {
    try {
      options = generateMCQOptions(track, session.tracks);
    } catch (err) {
      console.error('MCQ generation failed:', err);
      session.status = 'finished';
      io.to(session.roomCode).emit(SERVER_EVENTS.SESSION_ENDED, {
        reason: 'insufficient_previews',
      });
      return;
    }
  }

  const roundNumber = session.playedTrackIds.size; // 1-indexed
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
