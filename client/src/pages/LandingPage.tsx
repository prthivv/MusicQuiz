import { useState } from 'react';
import { useSearchParams, Link, useNavigate } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { connectSocket } from '../socket/socketClient';
import { GameState } from '../types';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';

export default function LandingPage() {
  const { state, dispatch } = useAppContext();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const hasError = searchParams.get('error') === 'auth_failed';
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  let savedHighScore = 0;
  try {
    savedHighScore = Number(localStorage.getItem('musicQuizHighScore') || '0') || 0;
  } catch {
    savedHighScore = 0;
  }

  async function handleHostGame() {
    setCreating(true);
    setCreateError(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (state.spotifyToken) {
        headers['Authorization'] = `Bearer ${state.spotifyToken}`;
      }
      const res = await fetch(`${API_BASE_URL}/api/sessions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          empty: true,
          refreshToken: state.refreshToken,
          tokenExpiresAt: state.tokenExpiresAt,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || 'Failed to create room');
      }
      const data: { roomCode: string; hostToken?: string } = await res.json();

      dispatch({
        type: 'SET_ROOM',
        roomCode: data.roomCode,
        role: 'host',
        displayName: 'Host',
        hostToken: data.hostToken ?? null,
      });

      const initialGameState: GameState = {
        phase: 'lobby',
        players: [],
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
      };
      dispatch({ type: 'SET_GAME_STATE', gameState: initialGameState });
      connectSocket();
      navigate('/host/lobby');
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : 'Could not create room');
      setCreating(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 py-10">
      <div className="text-center max-w-md w-full animate-fade-in">
        {/* Arcade Title Emblem */}
        <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-indigo-900/80 border-2 border-cyan-400/40 text-cyan-300 text-xs font-display font-bold uppercase tracking-widest mb-5">
          <span>★</span> Party Edition <span>★</span>
        </div>

        <div className="w-20 h-20 rounded-3xl bg-gradient-to-br from-pink-500 to-violet-600 border-b-4 border-pink-800 flex items-center justify-center text-4xl mx-auto mb-5 shadow-[0_8px_24px_rgba(255,59,154,0.35)]">
          🎧
        </div>

        <h1 className="font-display text-5xl sm:text-6xl font-bold tracking-tight text-white mb-3 drop-shadow-[0_4px_0_rgba(255,59,154,0.45)]">
          MUSIC <span className="text-yellow-400">QUIZ</span>
        </h1>
        <p className="text-indigo-200/80 mb-7 text-base font-medium">
          Drop the beat. Name the track. Beat your friends!
        </p>

        {savedHighScore > 0 && (
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-yellow-400/15 border-2 border-yellow-400/40 text-yellow-300 text-sm font-display font-bold mb-7">
            <span>🏆</span> Best Score: <span className="tabular-nums text-white">{savedHighScore.toLocaleString()}</span>
          </div>
        )}

        {(hasError || createError) && (
          <div className="bg-rose-500/20 border-2 border-rose-400 text-rose-100 rounded-2xl px-4 py-3 mb-6 text-sm font-medium">
            {createError || 'Login failed. Please try again.'}
          </div>
        )}

        <div className="arcade-card p-6 space-y-3.5">
          {state.spotifyToken && (
            <div className="text-cyan-300 text-sm font-display font-semibold mb-1">
              ✓ Connected to Spotify
            </div>
          )}

          <button
            type="button"
            onClick={handleHostGame}
            disabled={creating}
            className="w-full arcade-btn-pink py-3.5 px-6 text-lg disabled:opacity-50"
          >
            {creating ? 'Creating Room...' : '🎮 Host a Game'}
          </button>

          <Link
            to="/join"
            className="block w-full arcade-btn-cyan py-3.5 px-6 text-lg text-center"
          >
            ⚡ Join a Game
          </Link>

          {state.spotifyToken ? (
            <button
              type="button"
              onClick={() => dispatch({ type: 'CLEAR_AUTH' })}
              className="block w-full text-indigo-300/70 hover:text-pink-300 text-sm pt-2 font-medium transition-colors"
            >
              Log out of Spotify
            </button>
          ) : (
            <a
              href={`${API_BASE_URL}/auth/login`}
              className="block w-full arcade-btn-indigo py-2.5 px-6 text-sm text-center"
            >
              Login with Spotify (optional)
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
