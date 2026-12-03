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
    <div className="min-h-screen bg-neutral-950 flex flex-col items-center justify-center px-4">
      <div className="text-center max-w-sm w-full animate-fade-in">
        <div className="w-16 h-16 rounded-2xl bg-green-500/10 border border-green-500/20 flex items-center justify-center text-3xl mx-auto mb-5">
          🎵
        </div>
        <h1 className="text-4xl font-bold tracking-tight text-white mb-2">Music Quiz</h1>
        <p className="text-neutral-400 mb-9 text-base">Test your music knowledge against friends</p>

        {(hasError || createError) && (
          <div className="bg-red-500/10 border border-red-500/30 text-red-200 rounded-xl px-4 py-3 mb-6 text-sm">
            {createError || 'Login failed. Please try again.'}
          </div>
        )}

        {state.spotifyToken ? (
          <div className="space-y-3">
            <div className="text-green-400 text-sm font-medium mb-4">✓ Connected to Spotify</div>
            <button
              type="button"
              onClick={handleHostGame}
              disabled={creating}
              className="block w-full bg-green-500 hover:bg-green-400 active:scale-[0.99] disabled:opacity-50 text-black font-semibold py-3 px-6 rounded-full transition-all text-center"
            >
              {creating ? 'Creating Room...' : 'Host a Game'}
            </button>
            <Link
              to="/join"
              className="block w-full bg-neutral-900 hover:bg-neutral-800 active:scale-[0.99] border border-white/10 text-white font-semibold py-3 px-6 rounded-full transition-all text-center"
            >
              Join a Game
            </Link>
            <button
              type="button"
              onClick={() => dispatch({ type: 'CLEAR_AUTH' })}
              className="block w-full text-neutral-500 hover:text-neutral-300 text-sm pt-2 transition-colors"
            >
              Log out of Spotify
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <button
              type="button"
              onClick={handleHostGame}
              disabled={creating}
              className="block w-full bg-green-500 hover:bg-green-400 active:scale-[0.99] disabled:opacity-50 text-black font-semibold py-3 px-6 rounded-full transition-all text-center"
            >
              {creating ? 'Creating Room...' : 'Host a Game'}
            </button>
            <Link
              to="/join"
              className="block w-full bg-neutral-900 hover:bg-neutral-800 active:scale-[0.99] border border-white/10 text-white font-semibold py-3 px-6 rounded-full transition-all text-center"
            >
              Join a Game
            </Link>
            <a
              href={`${API_BASE_URL}/auth/login`}
              className="block w-full border border-white/10 hover:border-green-500/50 text-neutral-400 hover:text-green-400 font-medium py-2.5 px-6 rounded-full transition-colors text-center text-sm"
            >
              Login with Spotify (optional)
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
