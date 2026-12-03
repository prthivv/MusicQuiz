import { Server } from 'socket.io';
import { Session, RoundState, MCQOption, SERVER_EVENTS } from '../types';
import { sessionStore } from '../socket/sessionManager';
import { generateMCQOptions } from './mcqGenerator';
import { scoreFreeText, scoreMCQ } from './scorer';

/** Build leaderboard sorted by score DESC, displayName ASC */
function buildLeaderboard(session: Session) {
  return Array.from(session.players.values())
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.displayName.localeCompare(b.displayName);
    })
    .map((p, i) => ({ displayName: p.displayName, score: p.score, rank: i + 1 }));
}

/** Select next unplayed track that has a previewUrl */
function pickNextTrack(session: Session) {
  return session.tracks.find(
    (t) => t.previewUrl && !session.playedTrackIds.has(t.id)
  ) ?? null;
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
    correctAnswer: { title: round.track.title, artist: round.track.artist },
    roundScores,
    leaderboard,
  });
}

export function startRound(session: Session, io: Server): void {
  const track = pickNextTrack(session);

  if (!track) {
    session.status = 'finished';
    io.to(session.roomCode).emit(SERVER_EVENTS.SESSION_ENDED, {
      reason: 'insufficient_previews',
    });
    return;
  }

  session.playedTrackIds.add(track.id);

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
    round.remainingTime -= 1;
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

  const allGuessed = connectedPlayers.every((p) => round.guesses.has(p.socketId));

  if (allGuessed) {
    endRound(session, io);
  }
}

export { scoreFreeText, scoreMCQ };
