import { Server, Socket } from 'socket.io';
import {
  Session,
  Player,
  CLIENT_EVENTS,
  SERVER_EVENTS,
  ERROR_CODES,
} from '../types';
import { sessionStore } from './sessionManager';
import { startRound } from '../game/roundEngine';

function getPublicPlayers(session: Session) {
  return Array.from(session.players.values()).map((p) => ({
    displayName: p.displayName,
    score: p.score,
    connected: p.connected,
  }));
}

function findSessionBySocketId(socketId: string): Session | undefined {
  // We iterate the internal store via the public get method by checking all rooms
  // The sessionStore doesn't expose iteration, so we keep a local index
  return _allSessions().find(
    (s) => s.players.has(socketId) || s.hostSocketId === socketId
  );
}

// Access to internal session map via a module-level accessor
// sessionStore doesn't expose iteration; we add a helper here
const _allSessions = (): Session[] => {
  // Access via the module-level sessions variable is not public.
  // We work around this by using a WeakRef approach — store sessions locally.
  // For now, use the sessionStore and a known room-code lookup from socket rooms.
  return [];
};

export function registerLobbyHandlers(io: Server, socket: Socket): void {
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

    if (!displayName || displayName.trim().length === 0 || displayName.length > 20) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.ROOM_NOT_FOUND,
        message: 'Display name must be 1–20 characters.',
      });
    }

    const trimmedName = displayName.trim();
    const nameTaken = Array.from(session.players.values()).some(
      (p) => p.connected && p.displayName === trimmedName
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
      players: getPublicPlayers(session),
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

    session.players.delete(socket.id);
    socket.leave(normalizedCode);

    io.to(normalizedCode).emit(SERVER_EVENTS.LOBBY_UPDATED, {
      players: getPublicPlayers(session),
    });
  });

  // ── START_GAME ──────────────────────────────────────────────────────────────
  socket.on(CLIENT_EVENTS.START_GAME, (payload: { roomCode?: string }) => {
    const { roomCode } = payload ?? {};
    if (!roomCode) return;

    const normalizedCode = roomCode.toUpperCase();
    const session = sessionStore.get(normalizedCode);

    if (!session) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.ROOM_NOT_FOUND,
        message: 'Room not found.',
      });
    }

    // Allow host even if hostSocketId is '' (set during REST session creation)
    // Update hostSocketId to this socket if it was empty
    if (session.hostSocketId === '') {
      session.hostSocketId = socket.id;
    } else if (socket.id !== session.hostSocketId) {
      return socket.emit(SERVER_EVENTS.ERROR, {
        code: ERROR_CODES.NOT_HOST,
        message: 'Only the host can start the game.',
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
      startRound(session, io);
    } catch (err) {
      console.error('Failed to start first round:', err);
    }
  });

  // ── DISCONNECT ──────────────────────────────────────────────────────────────
  socket.on('disconnect', () => {
    // Find the session this socket belongs to by checking all socket rooms
    const rooms = Array.from(socket.rooms).filter((r) => r !== socket.id);
    for (const roomCode of rooms) {
      const session = sessionStore.get(roomCode);
      if (!session) continue;

      const player = session.players.get(socket.id);
      if (player) {
        player.connected = false;
        if (session.status === 'waiting') {
          io.to(roomCode).emit(SERVER_EVENTS.LOBBY_UPDATED, {
            players: getPublicPlayers(session),
          });
        }
      }
    }
  });
}
