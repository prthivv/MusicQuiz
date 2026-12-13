import { describe, it, expect } from 'vitest';
import { appReducer, initialState } from '../AppContext';
import { extractPlaylistId } from '../../pages/PlaylistSelectPage';
import { GameState } from '../../types';

const baseGameState: GameState = {
  phase: 'lobby',
  players: [],
  playlists: [],
  currentRound: 0,
  totalRounds: 5,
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
};

describe('appReducer', () => {
  it('sets room with hostToken and resets session cleanly', () => {
    const withRoom = appReducer(initialState, {
      type: 'SET_ROOM',
      roomCode: 'ABC234',
      role: 'host',
      displayName: 'Host',
      hostToken: 'secret',
    });
    expect(withRoom.roomCode).toBe('ABC234');
    expect(withRoom.hostToken).toBe('secret');

    const withGame = appReducer(withRoom, {
      type: 'SET_GAME_STATE',
      gameState: baseGameState,
    });
    const roundStarted = appReducer(withGame, {
      type: 'SET_ROUND_STARTED',
      roundNumber: 1,
      previewUrl: 'https://example.com/clip.mp3',
      remainingTime: 30,
      options: null,
    });
    expect(roundStarted.gameState?.phase).toBe('round');
    expect(roundStarted.gameState?.currentRound).toBe(1);

    const reset = appReducer(roundStarted, { type: 'RESET_SESSION' });
    expect(reset.roomCode).toBeNull();
    expect(reset.hostToken).toBeNull();
    expect(reset.gameState).toBeNull();
  });

  it('CLEAR_AUTH clears tokens without wiping active session state unnecessarily', () => {
    const authed = appReducer(initialState, {
      type: 'SET_AUTH',
      token: 'tok',
      refreshToken: 'ref',
      expiresAt: 999999,
    });
    expect(authed.spotifyToken).toBe('tok');
    const cleared = appReducer(authed, { type: 'CLEAR_AUTH' });
    expect(cleared.spotifyToken).toBeNull();
    expect(cleared.refreshToken).toBeNull();
  });

  it('UPDATE_PLAYERS initializes lobby gameState if gameState is null', () => {
    const updated = appReducer(initialState, {
      type: 'UPDATE_PLAYERS',
      players: [{ displayName: 'HostPlayer', score: 0, connected: true }],
    });
    expect(updated.gameState).not.toBeNull();
    expect(updated.gameState?.phase).toBe('lobby');
    expect(updated.gameState?.players).toEqual([{ displayName: 'HostPlayer', score: 0, connected: true }]);
  });
});

describe('extractPlaylistId', () => {
  it('extracts IDs from URLs, URIs, and bare 22-char IDs', () => {
    expect(extractPlaylistId('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc')).toBe(
      '37i9dQZF1DXcBWIGoYBM5M'
    );
    expect(extractPlaylistId('spotify:playlist:37i9dQZF1DXcBWIGoYBM5M')).toBe('37i9dQZF1DXcBWIGoYBM5M');
    expect(extractPlaylistId('37i9dQZF1DXcBWIGoYBM5M')).toBe('37i9dQZF1DXcBWIGoYBM5M');
    expect(extractPlaylistId('not-a-playlist')).toBeNull();
  });
});
