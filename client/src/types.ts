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
}

export interface LeaderboardEntry {
  displayName: string;
  score: number;
  rank: number;
}

export interface RoundScores {
  [displayName: string]: number;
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
  currentRound: number;
  totalRounds: number;
  roundTimeLimit: number;
  remainingTime: number;
  previewUrl: string | null;
  options: MCQOption[] | null;
  correctAnswer: TrackInfo | null;
  roundScores: RoundScores;
  leaderboard: LeaderboardEntry[];
  myGuessSubmitted: boolean;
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

  // Game state (synced via WebSocket)
  gameState: GameState | null;

  // Error display
  error: string | null;
}

export type AppAction =
  | { type: 'SET_AUTH'; token: string; refreshToken: string; expiresAt: number }
  | { type: 'CLEAR_AUTH' }
  | { type: 'SET_PLAYLIST'; playlist: PlaylistMeta }
  | { type: 'SET_ROOM'; roomCode: string; role: 'host' | 'player'; displayName: string }
  | { type: 'SET_GAME_STATE'; gameState: GameState }
  | { type: 'UPDATE_PHASE'; phase: GamePhase }
  | { type: 'UPDATE_PLAYERS'; players: PublicPlayer[] }
  | { type: 'UPDATE_TIMER'; remainingTime: number }
  | { type: 'SET_ROUND_STARTED'; roundNumber: number; previewUrl: string; remainingTime: number; options: MCQOption[] | null }
  | { type: 'SET_ROUND_ENDED'; correctAnswer: TrackInfo; roundScores: RoundScores; leaderboard: LeaderboardEntry[] }
  | { type: 'SET_FINAL_RESULTS'; leaderboard: LeaderboardEntry[]; winners: string[] }
  | { type: 'SET_GUESS_SUBMITTED' }
  | { type: 'SET_ERROR'; error: string | null }
  | { type: 'RESET_SESSION' };
