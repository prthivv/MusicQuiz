import { Server, Socket } from 'socket.io';
import { registerLobbyHandlers } from './lobbyHandlers';
import { registerGameHandlers } from './gameHandlers';
import { registerReconnectionHandlers } from './reconnectionHandlers';

export function setupSocketHandlers(io: Server): void {
  io.on('connection', (socket: Socket) => {
    console.log(`Client connected: ${socket.id}`);
    registerLobbyHandlers(io, socket);
    registerGameHandlers(io, socket);
    registerReconnectionHandlers(io, socket);

    socket.on('disconnect', () => {
      console.log(`Client disconnected: ${socket.id}`);
    });
  });
}
