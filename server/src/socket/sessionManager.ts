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
  hostToken: string,
  config: SessionConfig,
  playlist: PlaylistMeta,
  tracks: Track[],
  spotifyAccessToken: string,
  spotifyRefreshToken: string,
  tokenExpiresAt: number,
  playlists: PlaylistMeta[] = [],
): Session {
  const roomCode = generateRoomCode();
  const session: Session = {
    roomCode,
    hostSocketId,
    hostToken,
    status: 'waiting',
    config,
    playlist,
    playlists: playlists.length > 0 ? playlists : playlist.id ? [playlist] : [],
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

export function clearSessionTimers(session: Session): void {
  if (session.currentRound?.timerHandle) {
    clearInterval(session.currentRound.timerHandle);
    session.currentRound.timerHandle = null;
  }
  if (session.nextRoundTimerHandle) {
    clearTimeout(session.nextRoundTimerHandle);
    session.nextRoundTimerHandle = null;
  }
}

function deleteSession(roomCode: string): void {
  const session = sessions.get(roomCode);
  if (session) {
    clearSessionTimers(session);
  }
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
      clearSessionTimers(session);
      io.to(session.roomCode).emit(SERVER_EVENTS.SESSION_ENDED, { reason: 'timeout' });
      sessions.delete(roomCode);
    }
  }
}

function findSessionBySocketId(socketId: string): { session: Session; roomCode: string } | undefined {
  for (const [roomCode, session] of sessions) {
    if (session.players.has(socketId) || session.hostSocketId === socketId) {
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
  setInterval(() => cleanup(io), 10 * 60 * 1000).unref();
}
