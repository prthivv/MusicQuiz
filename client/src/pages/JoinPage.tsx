import { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { socket, connectSocket } from '../socket/socketClient';
import { GameState, PlaylistMeta, PublicPlayer } from '../types';

const ERROR_MESSAGES: Record<string, string> = {
  ROOM_NOT_FOUND: 'Room not found. Please check the code and try again.',
  ROOM_FULL: 'This room is full.',
  GAME_IN_PROGRESS: 'This game has already started.',
  GAME_ENDED: 'This game has already ended.',
  NAME_TAKEN: 'That display name is already taken.',
  INVALID_INPUT: 'Display name must be 1–20 characters.',
};

export default function JoinPage() {
  const { dispatch } = useAppContext();
  const navigate = useNavigate();
  const [roomCode, setRoomCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ roomCode?: string; displayName?: string }>({});
  const [socketError, setSocketError] = useState<string | null>(null);
  const [canRejoin, setCanRejoin] = useState(false);
  const [joining, setJoining] = useState(false);
  const displayNameRef = useRef(displayName);
  displayNameRef.current = displayName;

  useEffect(() => {
    function onSessionJoined({
      roomCode: rc,
      displayName: serverName,
      players,
      playlists,
      config,
    }: {
      roomCode: string;
      displayName?: string;
      players: PublicPlayer[];
      playlists?: PlaylistMeta[];
      config: { totalRounds: number; timeLimit: number; mode: 'free_text' | 'mcq' };
    }) {
      const resolvedName = serverName ?? displayNameRef.current.trim();
      dispatch({
        type: 'SET_ROOM',
        roomCode: rc,
        role: 'player',
        displayName: resolvedName,
      });

      const initialGameState: GameState = {
        phase: 'lobby',
        players,
        playlists: playlists ?? [],
        currentRound: 0,
        totalRounds: config.totalRounds,
        roundTimeLimit: config.timeLimit,
        mode: config.mode,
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
      navigate('/game');
    }

    function onError({ code, message }: { code: string; message: string }) {
      setSocketError(ERROR_MESSAGES[code] ?? message ?? 'An error occurred.');
      setCanRejoin(code === 'GAME_IN_PROGRESS');
      setJoining(false);
    }

    socket.on('SESSION_JOINED', onSessionJoined);
    socket.on('ERROR', onError);

    return () => {
      socket.off('SESSION_JOINED', onSessionJoined);
      socket.off('ERROR', onError);
    };
  }, [dispatch, navigate]);

  function validate(): boolean {
    const errors: { roomCode?: string; displayName?: string } = {};
    const trimmedCode = roomCode.trim().toUpperCase();
    const trimmedName = displayName.trim();

    if (trimmedCode.length !== 6) {
      errors.roomCode = 'Room code must be 6 characters';
    }
    if (trimmedName.length < 1 || trimmedName.length > 20) {
      errors.displayName = 'Display name must be 1–20 characters';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSocketError(null);
    setCanRejoin(false);
    if (!validate()) return;

    setJoining(true);
    connectSocket();
    socket.emit('JOIN_SESSION', {
      roomCode: roomCode.trim().toUpperCase(),
      displayName: displayName.trim(),
    });
  }

  function handleRejoin() {
    setSocketError(null);
    if (!validate()) return;

    setJoining(true);
    connectSocket();
    socket.emit('REJOIN_SESSION', {
      roomCode: roomCode.trim().toUpperCase(),
      displayName: displayName.trim(),
    });
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 py-8">
      <div className="w-full max-w-sm animate-fade-in">
        <div className="text-center mb-7">
          <div className="w-14 h-14 rounded-2xl bg-cyan-400/20 border-2 border-cyan-400/50 flex items-center justify-center text-2xl mx-auto mb-3">
            ⚡
          </div>
          <h1 className="font-display text-4xl font-bold tracking-tight text-white">Join a Game</h1>
          <p className="text-indigo-200/75 text-sm mt-1">Enter your 6-character room code</p>
        </div>

        <form onSubmit={handleSubmit} className="arcade-card p-6 space-y-5">
          <div>
            <label className="block text-cyan-300 text-xs font-display font-bold uppercase tracking-wider mb-2">
              Room Code
            </label>
            <input
              type="text"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase().slice(0, 6))}
              placeholder="ABCD12"
              maxLength={6}
              className="w-full bg-indigo-950/90 border-2 border-indigo-400/30 text-yellow-300 rounded-2xl px-4 py-3 uppercase tracking-[0.25em] text-center text-2xl font-display font-bold focus:outline-none focus:border-cyan-400 transition-colors placeholder:normal-case placeholder:text-base placeholder:font-sans placeholder:font-normal placeholder:tracking-normal placeholder:text-indigo-400/60"
            />
            {fieldErrors.roomCode && (
              <p className="text-rose-300 text-xs mt-1.5 font-medium">{fieldErrors.roomCode}</p>
            )}
          </div>

          <div>
            <label className="block text-pink-300 text-xs font-display font-bold uppercase tracking-wider mb-2">
              Display Name
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value.slice(0, 20))}
              placeholder="Your player name"
              maxLength={20}
              className="w-full bg-indigo-950/90 border-2 border-indigo-400/30 text-white rounded-2xl px-4 py-3 focus:outline-none focus:border-pink-400 transition-colors placeholder:text-indigo-400/60"
            />
            {fieldErrors.displayName && (
              <p className="text-rose-300 text-xs mt-1.5 font-medium">{fieldErrors.displayName}</p>
            )}
          </div>

          {socketError && (
            <div className="bg-rose-500/20 border-2 border-rose-400 text-rose-100 rounded-2xl px-4 py-3 text-sm space-y-2 animate-pop-in">
              <p>{socketError}</p>
              {canRejoin && (
                <button
                  type="button"
                  onClick={handleRejoin}
                  className="underline text-yellow-300 hover:text-yellow-200 font-semibold"
                >
                  Disconnected? Rejoin as {displayName.trim()}
                </button>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={joining}
            className="w-full arcade-btn-cyan py-3.5 text-lg disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {joining ? 'Joining...' : 'Join Party →'}
          </button>
        </form>

        <p className="text-center mt-5">
          <Link to="/" className="text-indigo-300/70 hover:text-cyan-300 text-sm font-medium transition-colors">
            ← Back to title
          </Link>
        </p>
      </div>
    </div>
  );
}
