import { Server, Socket } from 'socket.io';
import {
  Guess,
  CLIENT_EVENTS,
  SERVER_EVENTS,
  ERROR_CODES,
} from '../types';
import { sessionStore } from './sessionManager';
import { startRound, checkAllGuessed, emitFinalResults, scoreFreeText, scoreMCQ } from '../game/roundEngine';

export function registerGameHandlers(io: Server, socket: Socket): void {

  // ── SUBMIT_GUESS (free_text mode) ──────────────────────────────────────────
  socket.on(CLIENT_EVENTS.SUBMIT_GUESS, (payload: { roomCode?: string; title?: string; artist?: string }) => {
    const { roomCode, title = '', artist = '' } = payload ?? {};
    if (!roomCode) return;

    const session = sessionStore.get(roomCode.toUpperCase());
    if (!session || session.status !== 'in_progress') return;
    if (session.config.mode !== 'free_text') return;

    const player = session.players.get(socket.id);
    if (!player) return;

    const round = session.currentRound;
    if (!round || round.ended || round.remainingTime <= 0) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.ROUND_EXPIRED,
        message: 'Time has expired.',
      });
    }

    if (round.guesses.has(socket.id)) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.GUESS_ALREADY_SUBMITTED,
        message: 'Only one guess is allowed per round.',
      });
    }

    if (!title.trim() && !artist.trim()) return; // at least one field required

    const points = scoreFreeText(
      title,
      artist,
      round.track.title,
      round.track.artist,
      round.remainingTime,
      session.config.timeLimit
    );

    const guess: Guess = {
      title,
      artist,
      submittedAt: Date.now(),
      remainingTimeAtSubmit: round.remainingTime,
      pointsAwarded: points,
    };

    player.currentGuess = guess;
    round.guesses.set(socket.id, guess);
    socket.emit(SERVER_EVENTS.GUESS_ACCEPTED, {});
    checkAllGuessed(session, io);
  });

  // ── SELECT_OPTION (mcq mode) ───────────────────────────────────────────────
  socket.on(CLIENT_EVENTS.SELECT_OPTION, (payload: { roomCode?: string; optionId?: string }) => {
    const { roomCode, optionId } = payload ?? {};
    if (!roomCode || !optionId) return;

    const session = sessionStore.get(roomCode.toUpperCase());
    if (!session || session.status !== 'in_progress') return;
    if (session.config.mode !== 'mcq') return;

    const player = session.players.get(socket.id);
    if (!player) return;

    const round = session.currentRound;
    if (!round || round.ended || round.remainingTime <= 0) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.ROUND_EXPIRED,
        message: 'Time has expired.',
      });
    }

    if (round.guesses.has(socket.id)) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.GUESS_ALREADY_SUBMITTED,
        message: 'Only one selection is allowed per round.',
      });
    }

    const selectedOption = round.options?.find((o) => o.id === optionId);
    if (!selectedOption) return;

    const isCorrect = selectedOption.isCorrect;
    const points = scoreMCQ(isCorrect, round.remainingTime, session.config.timeLimit);

    const guess: Guess = {
      title: selectedOption.title,
      artist: selectedOption.artist,
      submittedAt: Date.now(),
      remainingTimeAtSubmit: round.remainingTime,
      pointsAwarded: points,
    };

    player.currentGuess = guess;
    round.guesses.set(socket.id, guess);
    socket.emit(SERVER_EVENTS.GUESS_ACCEPTED, { isCorrect, pointsAwarded: points });
    checkAllGuessed(session, io);
  });

  // ── NEXT_ROUND ─────────────────────────────────────────────────────────────
  socket.on(CLIENT_EVENTS.NEXT_ROUND, (payload: { roomCode?: string }) => {
    const { roomCode } = payload ?? {};
    if (!roomCode) return;

    const session = sessionStore.get(roomCode.toUpperCase());
    if (!session || session.status !== 'in_progress') return;

    if (socket.id !== session.hostSocketId) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.NOT_HOST,
        message: 'Only the host can advance rounds.',
      });
    }

    if (session.currentRound && !session.currentRound.ended) {
      return; // Current round is still active
    }

    if (session.playedTrackIds.size >= session.config.totalRounds) {
      return; // No more rounds; host should use VIEW_FINAL_RESULTS
    }

    if (session.nextRoundTimerHandle) {
      clearTimeout(session.nextRoundTimerHandle);
      session.nextRoundTimerHandle = null;
    }

    // Reset per-round guess state on players
    for (const player of session.players.values()) {
      player.currentGuess = null;
    }

    startRound(session, io);
  });

  // ── VIEW_FINAL_RESULTS ─────────────────────────────────────────────────────
  socket.on(CLIENT_EVENTS.VIEW_FINAL_RESULTS, (payload: { roomCode?: string }) => {
    const { roomCode } = payload ?? {};
    if (!roomCode) return;

    const session = sessionStore.get(roomCode.toUpperCase());
    if (!session) return;

    if (socket.id !== session.hostSocketId) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.NOT_HOST,
        message: 'Only the host can view final results.',
      });
    }

    emitFinalResults(session, io);
  });
}
