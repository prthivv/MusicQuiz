import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { GameMode, GameState } from '../types';
import { connectSocket } from '../socket/socketClient';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';

export default function ConfigurePage() {
  const { state, dispatch } = useAppContext();
  const navigate = useNavigate();
  const playlist = state.selectedPlaylist;

  const maxRounds = playlist?.trackCount ?? 1;
  const defaultRounds = Math.min(10, maxRounds);

  const [rounds, setRounds] = useState(defaultRounds);
  const [timeLimit, setTimeLimit] = useState(30);
  const [mode, setMode] = useState<GameMode>('free_text');
  const [errors, setErrors] = useState<{ rounds?: string; timeLimit?: string }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!playlist) {
      navigate('/host/playlists', { replace: true });
    }
  }, [playlist, navigate]);

  if (!playlist) return null;

  function validate(): boolean {
    const newErrors: { rounds?: string; timeLimit?: string } = {};
    if (rounds < 1 || rounds > maxRounds) {
      newErrors.rounds = `Must be between 1 and ${maxRounds}`;
    }
    if (timeLimit < 5 || timeLimit > 60) {
      newErrors.timeLimit = 'Must be between 5 and 60 seconds';
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validate()) return;

    setSubmitting(true);
    setSubmitError(null);

    try {
      // Use pre-fetched playlist+tracks from sessionStorage if available (no-auth flow)
      const prefetchedPlaylist = sessionStorage.getItem('prefetchedPlaylist');
      const prefetchedTracks = sessionStorage.getItem('prefetchedTracks');

      const body: Record<string, unknown> = {
        config: { totalRounds: rounds, timeLimit, mode },
      };

      if (prefetchedPlaylist && prefetchedTracks) {
        // No-auth path: pass pre-fetched data directly
        body.playlist = JSON.parse(prefetchedPlaylist);
        body.tracks = JSON.parse(prefetchedTracks);
      } else {
        // Auth path: pass playlist ID and user token
        body.playlistId = playlist!.id;
        body.refreshToken = state.refreshToken;
        body.tokenExpiresAt = state.tokenExpiresAt;
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (state.spotifyToken && !prefetchedPlaylist) {
        headers['Authorization'] = `Bearer ${state.spotifyToken}`;
      }

      const res = await fetch(`${API_BASE_URL}/api/sessions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || 'Failed to create session');
      }

      const data: { roomCode: string } = await res.json();

      dispatch({
        type: 'SET_ROOM',
        roomCode: data.roomCode,
        role: 'host',
        displayName: 'Host',
      });

      const initialGameState: GameState = {
        phase: 'lobby',
        players: [],
        currentRound: 0,
        totalRounds: rounds,
        roundTimeLimit: timeLimit,
        remainingTime: 0,
        previewUrl: null,
        options: null,
        correctAnswer: null,
        roundScores: {},
        leaderboard: [],
        myGuessSubmitted: false,
        winners: [],
      };

      dispatch({ type: 'SET_GAME_STATE', gameState: initialGameState });

      connectSocket();

      // Clear pre-fetched data now that the session is created
      sessionStorage.removeItem('prefetchedPlaylist');
      sessionStorage.removeItem('prefetchedTracks');

      navigate('/host/lobby');
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : 'Something went wrong');
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-gray-900 px-4 py-8">
      <div className="max-w-lg mx-auto">
        <div className="mb-6">
          <Link to="/host/playlists" className="text-gray-400 hover:text-white text-sm">
            ← Back to playlists
          </Link>
          <h1 className="text-3xl font-bold text-white mt-3">Configure Game</h1>
          <p className="text-gray-400 mt-1">
            Playlist: <span className="text-green-400">{playlist.name}</span>
          </p>
        </div>

        <form onSubmit={handleSubmit} className="bg-gray-800 rounded-xl p-6 space-y-6">
          {/* Number of Rounds */}
          <div>
            <label className="block text-white font-medium mb-2">
              Number of Rounds
            </label>
            <input
              type="number"
              min={1}
              max={maxRounds}
              value={rounds}
              onChange={(e) => setRounds(Number(e.target.value))}
              className="w-full bg-gray-700 border border-gray-600 text-white rounded-lg px-4 py-2 focus:outline-none focus:border-green-500"
            />
            <p className="text-gray-500 text-xs mt-1">1 – {maxRounds} (playlist has {maxRounds} tracks)</p>
            {errors.rounds && <p className="text-red-400 text-sm mt-1">{errors.rounds}</p>}
          </div>

          {/* Time Limit */}
          <div>
            <label className="block text-white font-medium mb-2">
              Time Limit per Round (seconds)
            </label>
            <input
              type="number"
              min={5}
              max={60}
              value={timeLimit}
              onChange={(e) => setTimeLimit(Number(e.target.value))}
              className="w-full bg-gray-700 border border-gray-600 text-white rounded-lg px-4 py-2 focus:outline-none focus:border-green-500"
            />
            <p className="text-gray-500 text-xs mt-1">5 – 60 seconds</p>
            {errors.timeLimit && <p className="text-red-400 text-sm mt-1">{errors.timeLimit}</p>}
          </div>

          {/* Mode */}
          <div>
            <label className="block text-white font-medium mb-2">Game Mode</label>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setMode('free_text')}
                className={`flex-1 py-3 rounded-lg font-medium transition-colors border ${
                  mode === 'free_text'
                    ? 'bg-green-500 border-green-500 text-black'
                    : 'bg-gray-700 border-gray-600 text-white hover:bg-gray-600'
                }`}
              >
                Free Text
              </button>
              <button
                type="button"
                onClick={() => setMode('mcq')}
                className={`flex-1 py-3 rounded-lg font-medium transition-colors border ${
                  mode === 'mcq'
                    ? 'bg-green-500 border-green-500 text-black'
                    : 'bg-gray-700 border-gray-600 text-white hover:bg-gray-600'
                }`}
              >
                Multiple Choice
              </button>
            </div>
          </div>

          {submitError && (
            <div className="bg-red-900 border border-red-500 text-red-200 rounded-lg px-4 py-3 text-sm">
              {submitError}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full bg-green-500 hover:bg-green-400 disabled:opacity-50 disabled:cursor-not-allowed text-black font-bold py-3 rounded-full transition-colors"
          >
            {submitting ? 'Creating Game...' : 'Create Game'}
          </button>
        </form>
      </div>
    </div>
  );
}
