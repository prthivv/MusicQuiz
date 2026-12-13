import React, { createContext, useContext, useReducer, ReactNode } from 'react';
import { AppState, AppAction, PlaylistMeta } from '../types';

// ── localStorage / sessionStorage persistence helpers ────────────────────────

function loadAuthFromStorage(): Pick<AppState, 'spotifyToken' | 'refreshToken' | 'tokenExpiresAt'> {
  try {
    return {
      spotifyToken: localStorage.getItem('spotifyToken'),
      refreshToken: localStorage.getItem('refreshToken'),
      tokenExpiresAt: localStorage.getItem('tokenExpiresAt')
        ? Number(localStorage.getItem('tokenExpiresAt'))
        : null,
    };
  } catch {
    return { spotifyToken: null, refreshToken: null, tokenExpiresAt: null };
  }
}

function saveAuthToStorage(token: string, refreshToken: string, expiresAt: number) {
  try {
    localStorage.setItem('spotifyToken', token);
    localStorage.setItem('refreshToken', refreshToken);
    localStorage.setItem('tokenExpiresAt', String(expiresAt));
  } catch { /* ignore */ }
}

function clearAuthFromStorage() {
  try {
    localStorage.removeItem('spotifyToken');
    localStorage.removeItem('refreshToken');
    localStorage.removeItem('tokenExpiresAt');
  } catch { /* ignore */ }
}

function loadRoomFromStorage(): Pick<AppState, 'roomCode' | 'role' | 'displayName' | 'hostToken' | 'selectedPlaylist'> {
  try {
    const rawRoom = sessionStorage.getItem('quizSession');
    const rawPlaylist = sessionStorage.getItem('selectedPlaylist');
    const parsedRoom = rawRoom ? JSON.parse(rawRoom) : {};
    const parsedPlaylist: PlaylistMeta | null = rawPlaylist ? JSON.parse(rawPlaylist) : null;
    return {
      roomCode: typeof parsedRoom.roomCode === 'string' ? parsedRoom.roomCode : null,
      role: parsedRoom.role === 'host' || parsedRoom.role === 'player' ? parsedRoom.role : null,
      displayName: typeof parsedRoom.displayName === 'string' ? parsedRoom.displayName : null,
      hostToken: typeof parsedRoom.hostToken === 'string' ? parsedRoom.hostToken : null,
      selectedPlaylist: parsedPlaylist,
    };
  } catch {
    return { roomCode: null, role: null, displayName: null, hostToken: null, selectedPlaylist: null };
  }
}

function saveRoomToStorage(roomCode: string, role: 'host' | 'player', displayName: string, hostToken: string | null) {
  try {
    sessionStorage.setItem('quizSession', JSON.stringify({ roomCode, role, displayName, hostToken }));
  } catch { /* ignore */ }
}

function clearRoomFromStorage() {
  try {
    sessionStorage.removeItem('quizSession');
    sessionStorage.removeItem('selectedPlaylist');
  } catch { /* ignore */ }
}

// ── Initial state ─────────────────────────────────────────────────────────────

export const initialState: AppState = {
  ...loadAuthFromStorage(),
  ...loadRoomFromStorage(),
  gameState: null,
  error: null,
  sessionEndedReason: null,
};

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'SET_AUTH':
      saveAuthToStorage(action.token, action.refreshToken, action.expiresAt);
      return { ...state, spotifyToken: action.token, refreshToken: action.refreshToken, tokenExpiresAt: action.expiresAt };
    case 'CLEAR_AUTH':
      clearAuthFromStorage();
      return { ...state, spotifyToken: null, refreshToken: null, tokenExpiresAt: null };
    case 'SET_PLAYLIST':
      try {
        sessionStorage.setItem('selectedPlaylist', JSON.stringify(action.playlist));
      } catch { /* ignore */ }
      return { ...state, selectedPlaylist: action.playlist };
    case 'SET_ROOM': {
      const hostToken = action.hostToken ?? null;
      saveRoomToStorage(action.roomCode, action.role, action.displayName, hostToken);
      return {
        ...state,
        roomCode: action.roomCode,
        role: action.role,
        displayName: action.displayName,
        hostToken,
        sessionEndedReason: null,
      };
    }
    case 'SET_GAME_STATE':
      return { ...state, gameState: action.gameState, sessionEndedReason: null };
    case 'UPDATE_PHASE':
      return { ...state, gameState: state.gameState ? { ...state.gameState, phase: action.phase } : state.gameState };
    case 'UPDATE_PLAYERS':
      return {
        ...state,
        gameState: state.gameState
          ? { ...state.gameState, players: action.players }
          : {
              phase: 'lobby',
              players: action.players,
              playlists: [],
              currentRound: 0,
              totalRounds: 10,
              roundTimeLimit: 30,
              mode: 'free_text',
              remainingTime: 0,
              previewUrl: null,
              options: null,
              correctAnswer: null,
              roundScores: {},
              roundTimes: {},
              leaderboard: [],
              myGuessSubmitted: false,
              myGuessCorrect: null,
              myRoundPoints: null,
              titleLocked: false,
              artistLocked: false,
              titleCorrect: null,
              artistCorrect: null,
              correctRounds: 0,
              winners: [],
            },
      };
    case 'UPDATE_PLAYLISTS':
      return { ...state, gameState: state.gameState ? { ...state.gameState, playlists: action.playlists } : state.gameState };
    case 'UPDATE_TIMER':
      return { ...state, gameState: state.gameState ? { ...state.gameState, remainingTime: action.remainingTime } : state.gameState };
    case 'SET_ROUND_STARTED':
      return {
        ...state,
        error: null,
        gameState: state.gameState ? {
          ...state.gameState,
          phase: 'round',
          currentRound: action.roundNumber,
          remainingTime: action.remainingTime,
          previewUrl: action.previewUrl,
          options: action.options,
          correctAnswer: null,
          roundScores: {},
          roundTimes: {},
          myGuessSubmitted: false,
          myGuessCorrect: null,
          myRoundPoints: null,
          titleLocked: false,
          artistLocked: false,
          titleCorrect: null,
          artistCorrect: null,
        } : state.gameState,
      };
    case 'SET_ROUND_ENDED': {
      if (!state.gameState) return state;
      const myName = state.displayName;
      const myRoundScore = myName ? (action.roundScores[myName] ?? 0) : 0;
      const earnedThisRound =
        myRoundScore > 0 ||
        state.gameState.myGuessCorrect === true ||
        state.gameState.titleCorrect === true ||
        state.gameState.artistCorrect === true;

      return {
        ...state,
        error: null,
        gameState: {
          ...state.gameState,
          phase: 'round_results',
          correctAnswer: action.correctAnswer,
          roundScores: action.roundScores,
          roundTimes: action.roundTimes ?? {},
          leaderboard: action.leaderboard,
          autoAdvanceSeconds: action.autoAdvanceSeconds,
          correctRounds: state.gameState.correctRounds + (earnedThisRound ? 1 : 0),
        },
      };
    }
    case 'SET_FINAL_RESULTS':
      return {
        ...state,
        error: null,
        gameState: state.gameState ? {
          ...state.gameState,
          phase: 'final_results',
          leaderboard: action.leaderboard,
          winners: action.winners,
        } : state.gameState,
      };
    case 'SET_GUESS_SUBMITTED': {
      if (!state.gameState) return state;
      const isFreeText = state.gameState.options === null;
      const nextTitleLocked = action.titleLocked ?? state.gameState.titleLocked;
      const nextArtistLocked = action.artistLocked ?? state.gameState.artistLocked;
      const fullySubmitted = isFreeText ? Boolean(nextTitleLocked && nextArtistLocked) : true;
      return {
        ...state,
        gameState: {
          ...state.gameState,
          myGuessSubmitted: fullySubmitted,
          myGuessCorrect: action.isCorrect !== undefined ? action.isCorrect : state.gameState.myGuessCorrect,
          myRoundPoints: action.pointsAwarded !== undefined ? action.pointsAwarded : state.gameState.myRoundPoints,
          titleLocked: nextTitleLocked,
          artistLocked: nextArtistLocked,
          titleCorrect: action.titleCorrect !== undefined ? action.titleCorrect : state.gameState.titleCorrect,
          artistCorrect: action.artistCorrect !== undefined ? action.artistCorrect : state.gameState.artistCorrect,
        },
      };
    }
    case 'SET_GAME_RESET':
      return {
        ...state,
        error: null,
        gameState: state.gameState
          ? {
              ...state.gameState,
              phase: 'lobby',
              players: action.players,
              currentRound: 0,
              remainingTime: 0,
              previewUrl: null,
              options: null,
              correctAnswer: null,
              roundScores: {},
              roundTimes: {},
              leaderboard: [],
              myGuessSubmitted: false,
              myGuessCorrect: null,
              myRoundPoints: null,
              titleLocked: false,
              artistLocked: false,
              titleCorrect: null,
              artistCorrect: null,
              correctRounds: 0,
              winners: [],
            }
          : state.gameState,
      };
    case 'UPDATE_CONFIG':
      return {
        ...state,
        gameState: state.gameState
          ? {
              ...state.gameState,
              totalRounds: action.config.totalRounds,
              roundTimeLimit: action.config.timeLimit,
              mode: action.config.mode,
            }
          : state.gameState,
      };
    case 'SET_ERROR':
      return { ...state, error: action.error };
    case 'SET_SESSION_ENDED':
      return { ...state, sessionEndedReason: action.reason };
    case 'RESET_SESSION':
      clearRoomFromStorage();
      return {
        ...state,
        roomCode: null,
        role: null,
        displayName: null,
        hostToken: null,
        gameState: null,
        selectedPlaylist: null,
        error: null,
        sessionEndedReason: null,
      };
    default:
      return state;
  }
}

interface AppContextValue {
  state: AppState;
  dispatch: React.Dispatch<AppAction>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(appReducer, initialState);
  return <AppContext.Provider value={{ state, dispatch }}>{children}</AppContext.Provider>;
}

export function useAppContext(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppContext must be used within AppProvider');
  return ctx;
}
