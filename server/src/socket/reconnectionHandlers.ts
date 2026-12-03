import { Server, Socket } from 'socket.io';
import {
  Session,
  CLIENT_EVENTS,
  SERVER_EVENTS,
  ERROR_CODES,
} from '../types';
import { sessionStore } from './sessionManager';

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

    // Find the player by display name
    const existingPlayer = Array.from(session.players.values()).find(
      (p) => p.displayName === displayName.trim()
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

    // Remove old socket entry, add under new socket ID
    session.players.delete(existingPlayer.socketId);
    existingPlayer.socketId = socket.id;
    existingPlayer.connected = true;
    session.players.set(socket.id, existingPlayer);

    socket.join(normalizedCode);
    sessionStore.touch(normalizedCode);

    socket.emit(SERVER_EVENTS.SESSION_JOINED, {
      roomCode: normalizedCode,
      players: getPublicPlayers(session),
      config: session.config,
      score: existingPlayer.score,
    });

    io.to(normalizedCode).emit(SERVER_EVENTS.PLAYER_REJOINED, {
      displayName: existingPlayer.displayName,
      score: existingPlayer.score,
    });
  });
}
