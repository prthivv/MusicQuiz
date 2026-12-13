// Session status
export type SessionStatus = 'waiting' | 'in_progress' | 'finished';

// Guessing mode
export type GameMode = 'free_text' | 'mcq';

export interface SessionConfig {
  totalRounds: number;      // 1 – playlist track count
  timeLimit: number;        // 5 – 60 seconds
  mode: GameMode;
}

export interface PlaylistMeta {
  id: string;
  name: string;
  trackCount: number;
  imageUrl: string | null;
}

export interface Track {
  id: string;
  title: string;
  artist: string;           // primary artist name
  previewUrl: string | null;
  imageUrl?: string | null;
}

export interface MCQOption {
  id: string;               // track id
  title: string;
  artist: string;
  isCorrect: boolean;
}

export interface Guess {
  title: string;
  artist: string;
  submittedAt: number;              // unix ms
  remainingTimeAtSubmit: number;    // seconds
  pointsAwarded: number;
  titleCorrect?: boolean;
  artistCorrect?: boolean;
  titleLocked?: boolean;
  artistLocked?: boolean;
}

export interface Player {
  socketId: string;
  displayName: string;      // 1–20 chars, unique within session
  score: number;            // cumulative
  connected: boolean;
  currentGuess: Guess | null;
}

export interface LeaderboardEntry {
  displayName: string;
  score: number;
  rank: number;
}

export interface RoundState {
  roundNumber: number;
  track: Track;
  options: MCQOption[] | null;    // MCQ mode only
  startedAt: number;              // unix ms
  remainingTime: number;          // seconds
  timerHandle: ReturnType<typeof setInterval> | null;
  guesses: Map<string, Guess>;    // socketId → Guess
  ended: boolean;
}

export interface Session {
  roomCode: string;
  hostSocketId: string;
  hostToken: string;
  status: SessionStatus;
  config: SessionConfig;
  playlist: PlaylistMeta;
  playlists: PlaylistMeta[];
  tracks: Track[];
  playedTrackIds: Set<string>;
  players: Map<string, Player>;   // socketId → Player
  currentRound: RoundState | null;
  nextRoundTimerHandle?: ReturnType<typeof setTimeout> | null;
  prefetchedNext?: {
    track: Track;
    optionsPromise: Promise<MCQOption[] | null>;
  } | null;
  spotifyAccessToken: string;
  spotifyRefreshToken: string;
  tokenExpiresAt: number;         // unix ms
  lastActivityAt: number;         // unix ms
}

// Client → Server events
export const CLIENT_EVENTS = {
  HOST_JOIN: 'HOST_JOIN',
  JOIN_SESSION: 'JOIN_SESSION',
  REJOIN_SESSION: 'REJOIN_SESSION',
  START_GAME: 'START_GAME',
  SUBMIT_GUESS: 'SUBMIT_GUESS',
  SELECT_OPTION: 'SELECT_OPTION',
  NEXT_ROUND: 'NEXT_ROUND',
  VIEW_FINAL_RESULTS: 'VIEW_FINAL_RESULTS',
  LEAVE_SESSION: 'LEAVE_SESSION',
  END_SESSION: 'END_SESSION',
  RESET_FOR_NEXT_GAME: 'RESET_FOR_NEXT_GAME',
} as const;

// Server → Client events
export const SERVER_EVENTS = {
  SESSION_JOINED: 'SESSION_JOINED',
  LOBBY_UPDATED: 'LOBBY_UPDATED',
  PLAYLISTS_UPDATED: 'PLAYLISTS_UPDATED',
  CONFIG_UPDATED: 'CONFIG_UPDATED',
  GAME_RESET: 'GAME_RESET',
  GAME_STARTED: 'GAME_STARTED',
  ROUND_STARTED: 'ROUND_STARTED',
  TIMER_TICK: 'TIMER_TICK',
  GUESS_ACCEPTED: 'GUESS_ACCEPTED',
  ROUND_ENDED: 'ROUND_ENDED',
  FINAL_RESULTS: 'FINAL_RESULTS',
  PLAYER_REJOINED: 'PLAYER_REJOINED',
  SESSION_ENDED: 'SESSION_ENDED',
  ERROR: 'ERROR',
} as const;

// Error codes
export const ERROR_CODES = {
  ROOM_NOT_FOUND: 'ROOM_NOT_FOUND',
  ROOM_FULL: 'ROOM_FULL',
  GAME_IN_PROGRESS: 'GAME_IN_PROGRESS',
  GAME_ENDED: 'GAME_ENDED',
  NAME_TAKEN: 'NAME_TAKEN',
  GUESS_ALREADY_SUBMITTED: 'GUESS_ALREADY_SUBMITTED',
  ROUND_EXPIRED: 'ROUND_EXPIRED',
  NOT_HOST: 'NOT_HOST',
  INSUFFICIENT_PLAYERS: 'INSUFFICIENT_PLAYERS',
  INVALID_INPUT: 'INVALID_INPUT',
} as const;

export type ErrorCode = typeof ERROR_CODES[keyof typeof ERROR_CODES];
