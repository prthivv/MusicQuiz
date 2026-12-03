import { Session, SessionConfig, PlaylistMeta, Track, SERVER_EVENTS } from '../types';
import { config } from '../config';

const SESSION_TTL_MS = config.session.ttlMs;

const sessions = new Map<string, Session>();

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no ambiguous 0/O/1/I

export function generateRoomCode(): string {
  let code: string;
  do {
    code = Array.from({ length: 6 }, () =>
      ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)]
    ).join('');
  } while (sessions.has(code));
  return code;
}

function createSession(
  hostSocketId: string,
  config: SessionConfig,
  playlist: PlaylistMeta,
  tracks: Track[],
  spotifyAccessToken: string,
  spotifyRefreshToken: string,
  tokenExpiresAt: number,
): Session {
  const roomCode = generateRoomCode();
  const session: Session = {
    roomCode,
    hostSocketId,
    status: 'waiting',
    config,
    playlist,
    tracks,
    playedTrackIds: new Set(),
    players: new Map(),
    currentRound: null,
    spotifyAccessToken,
    spotifyRefreshToken,
    tokenExpiresAt,
    lastActivityAt: Date.now(),
  };
  sessions.set(roomCode, session);
  return session;
}

function getSession(roomCode: string): Session | undefined {
  return sessions.get(roomCode);
}

function deleteSession(roomCode: string): void {
  sessions.delete(roomCode);
}

function touchSession(roomCode: string): void {
  const session = sessions.get(roomCode);
  if (session) {
    session.lastActivityAt = Date.now();
  }
}

function cleanup(io: any): void {
  const now = Date.now();
  for (const [roomCode, session] of sessions) {
    if (now - session.lastActivityAt > SESSION_TTL_MS) {
      io.to(session.roomCode).emit(SERVER_EVENTS.SESSION_ENDED, { reason: 'timeout' });
      sessions.delete(roomCode);
    }
  }
}

function findSessionBySocketId(socketId: string): { session: Session; roomCode: string } | undefined {
  for (const [roomCode, session] of sessions) {
    if (session.players.has(socketId)) {
      return { session, roomCode };
    }
  }
  return undefined;
}

export const sessionStore = {
  create: createSession,
  get: getSession,
  delete: deleteSession,
  touch: touchSession,
  cleanup,
};

export { findSessionBySocketId };

export function startCleanupInterval(io: any): void {
  setInterval(() => cleanup(io), 10 * 60 * 1000);
}
