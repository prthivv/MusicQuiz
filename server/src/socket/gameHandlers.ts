import { Server, Socket } from 'socket.io';
import {
  Guess,
  CLIENT_EVENTS,
  SERVER_EVENTS,
  ERROR_CODES,
} from '../types';
import { sessionStore } from './sessionManager';
import { startRound, checkAllGuessed, emitFinalResults, scoreMCQ } from '../game/roundEngine';
import { isFieldMatch, scoreFreeTextField } from '../game/scorer';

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

    const existing = round.guesses.get(socket.id);
    if (existing?.titleLocked && existing?.artistLocked) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.GUESS_ALREADY_SUBMITTED,
        message: 'You have already guessed both title and artist this round.',
      });
    }

    const submittingTitle = Boolean(title.trim()) && !existing?.titleLocked;
    const submittingArtist = Boolean(artist.trim()) && !existing?.artistLocked;

    if (!submittingTitle && !submittingArtist) {
      return; // at least one unlocked non-empty field required
    }

    const now = Date.now();
    const exactRemainingSec = Math.max(
      0.01,
      session.config.timeLimit - (now - round.startedAt) / 1000
    );

    const priorTitleCorrect = Array.from(round.guesses.values()).filter((g) => g.titleCorrect).length;
    const priorArtistCorrect = Array.from(round.guesses.values()).filter((g) => g.artistCorrect).length;

    let titleCorrect = existing?.titleCorrect;
    let titleLocked = existing?.titleLocked ?? false;
    let addedPoints = 0;

    if (submittingTitle) {
      titleCorrect = isFieldMatch(title, round.track.title);
      titleLocked = true;
      addedPoints += scoreFreeTextField(
        title,
        round.track.title,
        exactRemainingSec,
        session.config.timeLimit,
        priorTitleCorrect
      );
    }

    let artistCorrect = existing?.artistCorrect;
    let artistLocked = existing?.artistLocked ?? false;

    if (submittingArtist) {
      artistCorrect = isFieldMatch(artist, round.track.artist);
      artistLocked = true;
      addedPoints += scoreFreeTextField(
        artist,
        round.track.artist,
        exactRemainingSec,
        session.config.timeLimit,
        priorArtistCorrect
      );
    }

    const guess: Guess = {
      title: submittingTitle ? title : (existing?.title ?? ''),
      artist: submittingArtist ? artist : (existing?.artist ?? ''),
      submittedAt: now,
      remainingTimeAtSubmit: exactRemainingSec,
      pointsAwarded: (existing?.pointsAwarded ?? 0) + addedPoints,
      titleCorrect,
      artistCorrect,
      titleLocked,
      artistLocked,
    };

    player.currentGuess = guess;
    round.guesses.set(socket.id, guess);
    socket.emit(SERVER_EVENTS.GUESS_ACCEPTED, {
      titleCorrect: titleCorrect ?? null,
      artistCorrect: artistCorrect ?? null,
      titleLocked,
      artistLocked,
      pointsAwarded: guess.pointsAwarded,
    });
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

    const now = Date.now();
    const exactRemainingSec = Math.max(
      0.01,
      session.config.timeLimit - (now - round.startedAt) / 1000
    );
    const priorCorrectCount = Array.from(round.guesses.values()).filter(
      (g) => g.pointsAwarded > 0
    ).length;

    const isCorrect = selectedOption.isCorrect;
    const points = scoreMCQ(
      isCorrect,
      exactRemainingSec,
      session.config.timeLimit,
      priorCorrectCount
    );

    const guess: Guess = {
      title: selectedOption.title,
      artist: selectedOption.artist,
      submittedAt: now,
      remainingTimeAtSubmit: exactRemainingSec,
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

    if ((session.currentRound?.roundNumber ?? 0) >= session.config.totalRounds) {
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

    void startRound(session, io);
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
