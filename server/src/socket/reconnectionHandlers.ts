import { Server, Socket } from 'socket.io';
import {
  Session,
  CLIENT_EVENTS,
  SERVER_EVENTS,
  ERROR_CODES,
} from '../types';
import { sessionStore } from './sessionManager';
import { buildLeaderboard } from '../game/roundEngine';

function getPublicPlayers(session: Session) {
  return Array.from(session.players.values()).map((p) => ({
    displayName: p.displayName,
    score: p.score,
    connected: p.connected,
  }));
}

export function registerReconnectionHandlers(io: Server, socket: Socket): void {
  socket.on(CLIENT_EVENTS.REJOIN_SESSION, (payload: { roomCode?: string; displayName?: string }) => {
    const { roomCode, displayName } = payload ?? {};
    if (!roomCode || !displayName) return;

    const normalizedCode = roomCode.toUpperCase();
    const session = sessionStore.get(normalizedCode);

    if (!session || session.status === 'finished') {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.ROOM_NOT_FOUND,
        message: 'Room not found or game has ended.',
      });
    }

    if (session.status !== 'in_progress') {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.ROOM_NOT_FOUND,
        message: 'Game has not started yet.',
      });
    }

    // Find the player by display name (case-insensitive)
    const trimmedName = displayName.trim().toLowerCase();
    const existingPlayer = Array.from(session.players.values()).find(
      (p) => p.displayName.toLowerCase() === trimmedName
    );

    if (!existingPlayer) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.ROOM_NOT_FOUND,
        message: 'No player with that display name found in this session.',
      });
    }

    // Check if the name is currently used by a different connected socket
    if (existingPlayer.connected && existingPlayer.socketId !== socket.id) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.NAME_TAKEN,
        message: 'That display name is currently in use by another connection.',
      });
    }

    const oldSocketId = existingPlayer.socketId;

    // Remove old socket entry, add under new socket ID
    session.players.delete(oldSocketId);
    existingPlayer.socketId = socket.id;
    existingPlayer.connected = true;
    session.players.set(socket.id, existingPlayer);

    // Preserve any guess already submitted by this player in the current round
    const round = session.currentRound;
    if (round && round.guesses.has(oldSocketId)) {
      const existingGuess = round.guesses.get(oldSocketId)!;
      round.guesses.delete(oldSocketId);
      round.guesses.set(socket.id, existingGuess);
    }

    socket.join(normalizedCode);
    sessionStore.touch(normalizedCode);

    socket.emit(SERVER_EVENTS.SESSION_JOINED, {
      roomCode: normalizedCode,
      displayName: existingPlayer.displayName,
      players: getPublicPlayers(session),
      playlists: session.playlists,
      config: session.config,
      score: existingPlayer.score,
    });

    // Sync the rejoined player to the current round / round results state
    if (round) {
      if (!round.ended) {
        const clientOptions = round.options
          ? round.options.map(({ id, title, artist }) => ({ id, title, artist }))
          : null;
        socket.emit(SERVER_EVENTS.ROUND_STARTED, {
          roundNumber: round.roundNumber,
          previewUrl: round.track.previewUrl,
          remainingTime: round.remainingTime,
          options: clientOptions,
        });
        const existingGuess = round.guesses.get(socket.id);
        if (existingGuess) {
          socket.emit(SERVER_EVENTS.GUESS_ACCEPTED, {
            titleCorrect: existingGuess.titleCorrect ?? null,
            artistCorrect: existingGuess.artistCorrect ?? null,
            titleLocked: Boolean(existingGuess.titleLocked),
            artistLocked: Boolean(existingGuess.artistLocked),
            pointsAwarded: existingGuess.pointsAwarded,
          });
        }
      } else {
        const roundScores: Record<string, number> = {};
        for (const [sid, guess] of round.guesses) {
          const p = session.players.get(sid);
          if (p) {
            roundScores[p.displayName] = guess.pointsAwarded;
          }
        }
        socket.emit(SERVER_EVENTS.ROUND_ENDED, {
          correctAnswer: { title: round.track.title, artist: round.track.artist },
          roundScores,
          leaderboard: buildLeaderboard(session),
        });
      }
    }

    io.to(normalizedCode).emit(SERVER_EVENTS.PLAYER_REJOINED, {
      displayName: existingPlayer.displayName,
      score: existingPlayer.score,
    });
  });
}
