export type GamePhase = 'lobby' | 'round' | 'round_results' | 'final_results';
export type GameMode = 'free_text' | 'mcq';

export interface PublicPlayer {
  displayName: string;
  score: number;
  connected: boolean;
}

export interface MCQOption {
  id: string;
  title: string;
  artist: string;
  isCorrect?: boolean; // only revealed in results
}

export interface TrackInfo {
  title: string;
  artist: string;
  imageUrl?: string | null;
}

export interface LeaderboardEntry {
  displayName: string;
  score: number;
  rank: number;
}

export interface RoundScores {
  [displayName: string]: number;
}

export interface RoundTimes {
  [displayName: string]: number | null;
}

export interface SessionConfig {
  totalRounds: number;
  timeLimit: number;
  mode: GameMode;
}

export interface PlaylistMeta {
  id: string;
  name: string;
  trackCount: number;
  imageUrl: string | null;
}

export interface GameState {
  phase: GamePhase;
  players: PublicPlayer[];
  playlists: PlaylistMeta[];
  currentRound: number;
  totalRounds: number;
  roundTimeLimit: number;
  mode: GameMode;
  remainingTime: number;
  previewUrl: string | null;
  options: MCQOption[] | null;
  correctAnswer: TrackInfo | null;
  roundScores: RoundScores;
  roundTimes: RoundTimes;
  leaderboard: LeaderboardEntry[];
  myGuessSubmitted: boolean;
  myGuessCorrect: boolean | null;
  myRoundPoints: number | null;
  titleLocked: boolean;
  artistLocked: boolean;
  titleCorrect: boolean | null;
  artistCorrect: boolean | null;
  correctRounds: number;
  autoAdvanceSeconds?: number;
  winners: string[]; // displayNames of winners
}

export interface AppState {
  // Auth
  spotifyToken: string | null;
  refreshToken: string | null;
  tokenExpiresAt: number | null;

  // Host session config
  selectedPlaylist: PlaylistMeta | null;

  // Role and identity
  roomCode: string | null;
  role: 'host' | 'player' | null;
  displayName: string | null;
  hostToken: string | null;

  // Game state (synced via WebSocket)
  gameState: GameState | null;

  // Error & session end display
  error: string | null;
  sessionEndedReason: string | null;
}

export type AppAction =
  | { type: 'SET_AUTH'; token: string; refreshToken: string; expiresAt: number }
  | { type: 'CLEAR_AUTH' }
  | { type: 'SET_PLAYLIST'; playlist: PlaylistMeta }
  | { type: 'SET_ROOM'; roomCode: string; role: 'host' | 'player'; displayName: string; hostToken?: string | null }
  | { type: 'SET_GAME_STATE'; gameState: GameState }
  | { type: 'UPDATE_PHASE'; phase: GamePhase }
  | { type: 'UPDATE_PLAYERS'; players: PublicPlayer[] }
  | { type: 'UPDATE_PLAYLISTS'; playlists: PlaylistMeta[] }
  | { type: 'UPDATE_TIMER'; remainingTime: number }
  | { type: 'SET_ROUND_STARTED'; roundNumber: number; previewUrl: string | null; remainingTime: number; options: MCQOption[] | null }
  | { type: 'SET_ROUND_ENDED'; correctAnswer: TrackInfo; roundScores: RoundScores; roundTimes?: RoundTimes; leaderboard: LeaderboardEntry[]; autoAdvanceSeconds?: number }
  | { type: 'SET_FINAL_RESULTS'; leaderboard: LeaderboardEntry[]; winners: string[] }
  | {
      type: 'SET_GUESS_SUBMITTED';
      isCorrect?: boolean | null;
      pointsAwarded?: number | null;
      titleLocked?: boolean;
      artistLocked?: boolean;
      titleCorrect?: boolean | null;
      artistCorrect?: boolean | null;
    }
  | { type: 'SET_GAME_RESET'; players: PublicPlayer[] }
  | { type: 'UPDATE_CONFIG'; config: SessionConfig }
  | { type: 'SET_ERROR'; error: string | null }
  | { type: 'SET_SESSION_ENDED'; reason: string | null }
  | { type: 'RESET_SESSION' };
