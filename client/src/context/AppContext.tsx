import React, { createContext, useContext, useReducer, ReactNode } from 'react';
import { AppState, AppAction } from '../types';

// ── localStorage persistence helpers ─────────────────────────────────────────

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

// ── Initial state ─────────────────────────────────────────────────────────────

const initialState: AppState = {
  ...loadAuthFromStorage(),
  selectedPlaylist: null,
  roomCode: null,
  role: null,
  displayName: null,
  gameState: null,
  error: null,
};

function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'SET_AUTH':
      saveAuthToStorage(action.token, action.refreshToken, action.expiresAt);
      return { ...state, spotifyToken: action.token, refreshToken: action.refreshToken, tokenExpiresAt: action.expiresAt };
    case 'CLEAR_AUTH':
      clearAuthFromStorage();
      return { ...initialState, spotifyToken: null, refreshToken: null, tokenExpiresAt: null };
    case 'SET_PLAYLIST':
      return { ...state, selectedPlaylist: action.playlist };
    case 'SET_ROOM':
      return { ...state, roomCode: action.roomCode, role: action.role, displayName: action.displayName };
    case 'SET_GAME_STATE':
      return { ...state, gameState: action.gameState };
    case 'UPDATE_PHASE':
      return { ...state, gameState: state.gameState ? { ...state.gameState, phase: action.phase } : state.gameState };
    case 'UPDATE_PLAYERS':
      return { ...state, gameState: state.gameState ? { ...state.gameState, players: action.players } : state.gameState };
    case 'UPDATE_TIMER':
      return { ...state, gameState: state.gameState ? { ...state.gameState, remainingTime: action.remainingTime } : state.gameState };
    case 'SET_ROUND_STARTED':
      return {
        ...state,
        gameState: state.gameState ? {
          ...state.gameState,
          phase: 'round',
          currentRound: action.roundNumber,
          remainingTime: action.remainingTime,
          previewUrl: action.previewUrl,
          options: action.options,
          correctAnswer: null,
          roundScores: {},
          myGuessSubmitted: false,
        } : state.gameState,
      };
    case 'SET_ROUND_ENDED':
      return {
        ...state,
        gameState: state.gameState ? {
          ...state.gameState,
          phase: 'round_results',
          correctAnswer: action.correctAnswer,
          roundScores: action.roundScores,
          leaderboard: action.leaderboard,
        } : state.gameState,
      };
    case 'SET_FINAL_RESULTS':
      return {
        ...state,
        gameState: state.gameState ? {
          ...state.gameState,
          phase: 'final_results',
          leaderboard: action.leaderboard,
          winners: action.winners,
        } : state.gameState,
      };
    case 'SET_GUESS_SUBMITTED':
      return { ...state, gameState: state.gameState ? { ...state.gameState, myGuessSubmitted: true } : state.gameState };
    case 'SET_ERROR':
      return { ...state, error: action.error };
    case 'RESET_SESSION':
      return { ...state, roomCode: null, role: null, displayName: null, gameState: null, selectedPlaylist: null, error: null };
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
