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
    if (!Number.isInteger(rounds) || rounds < 1 || rounds > maxRounds) {
      newErrors.rounds = `Must be a whole number between 1 and ${maxRounds}`;
    }
    if (!Number.isInteger(timeLimit) || timeLimit < 5 || timeLimit > 60) {
      newErrors.timeLimit = 'Must be a whole number between 5 and 60 seconds';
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

      if (state.roomCode && state.hostToken) {
        body.existingRoomCode = state.roomCode;
        body.hostToken = state.hostToken;
      }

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

      const data: { roomCode: string; hostToken?: string } = await res.json();

      dispatch({
        type: 'SET_ROOM',
        roomCode: data.roomCode,
        role: 'host',
        displayName: state.displayName || 'Host',
        hostToken: data.hostToken ?? null,
      });

      const initialGameState: GameState = {
        phase: 'lobby',
        players: state.gameState?.players ?? [],
        playlists: [],
        currentRound: 0,
        totalRounds: rounds,
        roundTimeLimit: timeLimit,
        mode,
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
    <div className="min-h-screen bg-neutral-950 flex flex-col items-center justify-center px-4 py-8">
      <div className="w-full max-w-lg animate-fade-in">
        <div className="mb-6">
          <Link to="/host/playlists" className="text-neutral-400 hover:text-white text-sm transition-colors">
            ← Back to playlists
          </Link>
          <h1 className="text-3xl font-bold tracking-tight text-white mt-3">Configure Game</h1>
          <p className="text-neutral-400 mt-1 text-sm">
            Playlist: <span className="text-green-400 font-medium">{playlist.name}</span>
          </p>
        </div>

        <form onSubmit={handleSubmit} className="bg-neutral-900 border border-white/10 rounded-2xl p-6 space-y-6">
          {/* Number of Rounds */}
          <div>
            <label className="block text-neutral-200 text-sm font-medium mb-2">
              Number of Rounds
            </label>
            <input
              type="number"
              min={1}
              max={maxRounds}
              value={rounds}
              onChange={(e) => setRounds(Number(e.target.value))}
              className="w-full bg-neutral-800 border border-white/10 text-white rounded-xl px-4 py-2.5 focus:outline-none focus:border-green-500 transition-colors tabular-nums"
            />
            <p className="text-neutral-500 text-xs mt-1.5">1 – {maxRounds} ({maxRounds} tracks available)</p>
            {errors.rounds && <p className="text-red-400 text-sm mt-1">{errors.rounds}</p>}
          </div>

          {/* Time Limit */}
          <div>
            <label className="block text-neutral-200 text-sm font-medium mb-2">
              Time Limit per Round (seconds)
            </label>
            <input
              type="number"
              min={5}
              max={60}
              value={timeLimit}
              onChange={(e) => setTimeLimit(Number(e.target.value))}
              className="w-full bg-neutral-800 border border-white/10 text-white rounded-xl px-4 py-2.5 focus:outline-none focus:border-green-500 transition-colors tabular-nums"
            />
            <p className="text-neutral-500 text-xs mt-1.5">5 – 60 seconds</p>
            {errors.timeLimit && <p className="text-red-400 text-sm mt-1">{errors.timeLimit}</p>}
          </div>

          {/* Mode */}
          <div>
            <label className="block text-neutral-200 text-sm font-medium mb-2">Game Mode</label>
            <div className="grid grid-cols-2 gap-2 bg-neutral-950 p-1 rounded-xl border border-white/10">
              <button
                type="button"
                onClick={() => setMode('free_text')}
                className={`py-2.5 rounded-lg text-sm font-semibold transition-all ${
                  mode === 'free_text'
                    ? 'bg-green-500 text-black shadow-sm'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                Free Text
              </button>
              <button
                type="button"
                onClick={() => setMode('mcq')}
                className={`py-2.5 rounded-lg text-sm font-semibold transition-all ${
                  mode === 'mcq'
                    ? 'bg-green-500 text-black shadow-sm'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                Multiple Choice
              </button>
            </div>
          </div>

          {submitError && (
            <div className="bg-red-500/10 border border-red-500/30 text-red-200 rounded-xl px-4 py-3 text-sm">
              {submitError}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full bg-green-500 hover:bg-green-400 active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed text-black font-semibold py-3 rounded-full transition-all"
          >
            {submitting ? 'Creating Game...' : 'Create Game'}
          </button>
        </form>
      </div>
    </div>
  );
}
