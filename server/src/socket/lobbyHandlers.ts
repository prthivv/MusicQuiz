import { Server, Socket } from 'socket.io';
import {
  Session,
  Player,
  CLIENT_EVENTS,
  SERVER_EVENTS,
  ERROR_CODES,
} from '../types';
import { sessionStore, clearSessionTimers } from './sessionManager';
import { startRound, checkAllGuessed, buildLeaderboard } from '../game/roundEngine';

function getPublicPlayers(session: Session) {
  return Array.from(session.players.values()).map((p) => ({
    displayName: p.displayName,
    score: p.score,
    connected: p.connected,
  }));
}

function isHostAuthorized(session: Session, socketId: string, hostToken?: string): boolean {
  if (session.hostToken && hostToken) {
    return hostToken === session.hostToken;
  }
  if (session.hostSocketId) {
    return session.hostSocketId === socketId;
  }
  return !session.hostToken;
}

export function registerLobbyHandlers(io: Server, socket: Socket): void {
  // ── HOST_JOIN ───────────────────────────────────────────────────────────────
  socket.on(CLIENT_EVENTS.HOST_JOIN, (payload: { roomCode?: string; hostToken?: string }) => {
    const { roomCode, hostToken } = payload ?? {};
    if (!roomCode) return;

    const normalizedCode = roomCode.toUpperCase();
    const session = sessionStore.get(normalizedCode);

    if (!session) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.ROOM_NOT_FOUND,
        message: 'Room not found.',
      });
    }

    if (!isHostAuthorized(session, socket.id, hostToken)) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.NOT_HOST,
        message: 'Only the host can control this session.',
      });
    }

    session.hostSocketId = socket.id;
    socket.join(normalizedCode);
    sessionStore.touch(normalizedCode);

    socket.emit(SERVER_EVENTS.SESSION_JOINED, {
      roomCode: normalizedCode,
      displayName: 'Host',
      players: getPublicPlayers(session),
      playlists: session.playlists,
      config: session.config,
    });

    socket.emit(SERVER_EVENTS.LOBBY_UPDATED, {
      players: getPublicPlayers(session),
    });
    socket.emit(SERVER_EVENTS.PLAYLISTS_UPDATED, {
      playlists: session.playlists,
    });

    const round = session.currentRound;
    if (session.status === 'finished') {
      const leaderboard = buildLeaderboard(session);
      const topScore = leaderboard[0]?.score ?? 0;
      const winners = leaderboard
        .filter((e) => e.score === topScore)
        .map((e) => e.displayName);
      socket.emit(SERVER_EVENTS.FINAL_RESULTS, { leaderboard, winners });
    } else if (session.status === 'in_progress' && round) {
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
  });

  // ── JOIN_SESSION ────────────────────────────────────────────────────────────
  socket.on(CLIENT_EVENTS.JOIN_SESSION, (payload: { roomCode?: string; displayName?: string }) => {
    const { roomCode, displayName } = payload ?? {};

    if (!roomCode || !/^[A-Z0-9]{6}$/.test(roomCode.toUpperCase())) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.ROOM_NOT_FOUND,
        message: 'Room not found. Please check the code and try again.',
      });
    }

    const normalizedCode = roomCode.toUpperCase();
    const session = sessionStore.get(normalizedCode);

    if (!session) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.ROOM_NOT_FOUND,
        message: 'Room not found. Please check the code and try again.',
      });
    }

    if (session.status === 'in_progress') {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.GAME_IN_PROGRESS,
        message: 'This game has already started.',
      });
    }

    if (session.status === 'finished') {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.GAME_ENDED,
        message: 'This game has already ended.',
      });
    }

    if (session.players.size >= 20) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.ROOM_FULL,
        message: 'This room is full.',
      });
    }

    const trimmedName = displayName?.trim() ?? '';
    if (trimmedName.length === 0 || trimmedName.length > 20) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.INVALID_INPUT,
        message: 'Display name must be 1–20 characters.',
      });
    }

    const nameTaken = Array.from(session.players.values()).some(
      (p) => p.displayName.toLowerCase() === trimmedName.toLowerCase()
    );
    if (nameTaken) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.NAME_TAKEN,
        message: 'That display name is already in use.',
      });
    }

    const player: Player = {
      socketId: socket.id,
      displayName: trimmedName,
      score: 0,
      connected: true,
      currentGuess: null,
    };

    session.players.set(socket.id, player);
    socket.join(normalizedCode);
    sessionStore.touch(normalizedCode);

    socket.emit(SERVER_EVENTS.SESSION_JOINED, {
      roomCode: normalizedCode,
      displayName: trimmedName,
      players: getPublicPlayers(session),
      playlists: session.playlists,
      config: session.config,
    });

    io.to(normalizedCode).emit(SERVER_EVENTS.LOBBY_UPDATED, {
      players: getPublicPlayers(session),
    });
  });

  // ── LEAVE_SESSION ───────────────────────────────────────────────────────────
  socket.on(CLIENT_EVENTS.LEAVE_SESSION, (payload: { roomCode?: string }) => {
    const { roomCode } = payload ?? {};
    if (!roomCode) return;

    const normalizedCode = roomCode.toUpperCase();
    const session = sessionStore.get(normalizedCode);
    if (!session) return;

    if (socket.id === session.hostSocketId) {
      session.status = 'finished';
      io.to(normalizedCode).emit(SERVER_EVENTS.SESSION_ENDED, { reason: 'host_left' });
      sessionStore.delete(normalizedCode);
      return;
    }

    session.players.delete(socket.id);
    socket.leave(normalizedCode);

    if (session.status === 'waiting') {
      io.to(normalizedCode).emit(SERVER_EVENTS.LOBBY_UPDATED, {
        players: getPublicPlayers(session),
      });
    } else if (session.status === 'in_progress') {
      checkAllGuessed(session, io);
    }
  });

  // ── END_SESSION (host ends game / closes room) ────────────────────────────
  socket.on(CLIENT_EVENTS.END_SESSION, (payload: { roomCode?: string; hostToken?: string }) => {
    const { roomCode, hostToken } = payload ?? {};
    if (!roomCode) return;

    const normalizedCode = roomCode.toUpperCase();
    const session = sessionStore.get(normalizedCode);
    if (!session) return;

    if (!isHostAuthorized(session, socket.id, hostToken)) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.NOT_HOST,
        message: 'Only the host can end the session.',
      });
    }

    session.status = 'finished';
    io.to(normalizedCode).emit(SERVER_EVENTS.SESSION_ENDED, { reason: 'host_ended' });
    sessionStore.delete(normalizedCode);
  });

  // ── RESET_FOR_NEXT_GAME (keep players in room for another game) ────────────
  socket.on(CLIENT_EVENTS.RESET_FOR_NEXT_GAME, (payload: { roomCode?: string; hostToken?: string }) => {
    const { roomCode, hostToken } = payload ?? {};
    if (!roomCode) return;

    const normalizedCode = roomCode.toUpperCase();
    const session = sessionStore.get(normalizedCode);
    if (!session) return;

    if (!isHostAuthorized(session, socket.id, hostToken)) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.NOT_HOST,
        message: 'Only the host can start a new game.',
      });
    }

    clearSessionTimers(session);
    session.hostSocketId = socket.id;
    socket.join(normalizedCode);
    session.status = 'waiting';
    session.playedTrackIds.clear();
    session.currentRound = null;
    session.prefetchedNext = null;

    for (const [sid, player] of session.players) {
      if (!player.connected) {
        session.players.delete(sid);
      } else {
        player.score = 0;
        player.currentGuess = null;
      }
    }

    sessionStore.touch(normalizedCode);
    io.to(normalizedCode).emit(SERVER_EVENTS.GAME_RESET, {
      roomCode: normalizedCode,
      players: getPublicPlayers(session),
      playlists: session.playlists,
      config: session.config,
    });
  });

  // ── START_GAME ──────────────────────────────────────────────────────────────
  socket.on(CLIENT_EVENTS.START_GAME, (payload: { roomCode?: string; hostToken?: string }) => {
    const { roomCode, hostToken } = payload ?? {};
    if (!roomCode) return;

    const normalizedCode = roomCode.toUpperCase();
    const session = sessionStore.get(normalizedCode);

    if (!session) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.ROOM_NOT_FOUND,
        message: 'Room not found.',
      });
    }

    if (!isHostAuthorized(session, socket.id, hostToken)) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.NOT_HOST,
        message: 'Only the host can start the game.',
      });
    }

    if (session.status !== 'waiting') {
      return;
    }

    session.hostSocketId = socket.id;
    socket.join(normalizedCode);

    if (session.tracks.length < 4) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.INVALID_INPUT,
        message: 'Add at least 4 tracks before starting the game.',
      });
    }

    const connectedPlayers = Array.from(session.players.values()).filter(
      (p) => p.connected
    );

    if (connectedPlayers.length === 0) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.INSUFFICIENT_PLAYERS,
        message: 'At least one player must join before starting.',
      });
    }

    session.status = 'in_progress';
    sessionStore.touch(normalizedCode);

    io.to(normalizedCode).emit(SERVER_EVENTS.GAME_STARTED, {
      totalRounds: session.config.totalRounds,
      timeLimit: session.config.timeLimit,
      mode: session.config.mode,
    });

    try {
      void startRound(session, io);
    } catch (err) {
      console.error('Failed to start first round:', err);
    }
  });

  // ── DISCONNECTING (rooms are still intact before Socket.io removes them) ───
  socket.on('disconnecting', () => {
    const rooms = Array.from(socket.rooms).filter((r) => r !== socket.id);
    for (const roomCode of rooms) {
      const session = sessionStore.get(roomCode);
      if (!session) continue;

      const player = session.players.get(socket.id);
      if (player) {
        if (session.status === 'waiting') {
          session.players.delete(socket.id);
          io.to(roomCode).emit(SERVER_EVENTS.LOBBY_UPDATED, {
            players: getPublicPlayers(session),
          });
        } else if (session.status === 'in_progress') {
          player.connected = false;
          checkAllGuessed(session, io);
        }
      }
    }
  });
}
