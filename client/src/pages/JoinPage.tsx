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
    <div className="min-h-screen bg-neutral-950 flex flex-col items-center justify-center px-4">
      <div className="w-full max-w-sm animate-fade-in">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold tracking-tight text-white">Join a Game</h1>
          <p className="text-neutral-400 text-sm mt-1">Enter the 6-character room code</p>
        </div>

        <form onSubmit={handleSubmit} className="bg-neutral-900 border border-white/10 rounded-2xl p-6 space-y-5">
          <div>
            <label className="block text-neutral-200 text-sm font-medium mb-2">Room Code</label>
            <input
              type="text"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase().slice(0, 6))}
              placeholder="ABCD12"
              maxLength={6}
              className="w-full bg-neutral-800 border border-white/10 text-white rounded-xl px-4 py-2.5 uppercase tracking-[0.25em] text-center text-xl font-bold focus:outline-none focus:border-green-500 transition-colors placeholder:normal-case placeholder:text-base placeholder:font-normal placeholder:tracking-normal placeholder:text-neutral-500"
            />
            {fieldErrors.roomCode && (
              <p className="text-red-400 text-xs mt-1.5">{fieldErrors.roomCode}</p>
            )}
          </div>

          <div>
            <label className="block text-neutral-200 text-sm font-medium mb-2">Display Name</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value.slice(0, 20))}
              placeholder="Your name"
              maxLength={20}
              className="w-full bg-neutral-800 border border-white/10 text-white rounded-xl px-4 py-2.5 focus:outline-none focus:border-green-500 transition-colors placeholder:text-neutral-500"
            />
            {fieldErrors.displayName && (
              <p className="text-red-400 text-xs mt-1.5">{fieldErrors.displayName}</p>
            )}
          </div>

          {socketError && (
            <div className="bg-red-500/10 border border-red-500/30 text-red-200 rounded-xl px-4 py-3 text-sm space-y-2 animate-pop-in">
              <p>{socketError}</p>
              {canRejoin && (
                <button
                  type="button"
                  onClick={handleRejoin}
                  className="underline text-green-400 hover:text-green-300 font-medium"
                >
                  Disconnected? Rejoin as {displayName.trim()}
                </button>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={joining}
            className="w-full bg-green-500 hover:bg-green-400 active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed text-black font-semibold py-3 rounded-full transition-all"
          >
            {joining ? 'Joining...' : 'Join Game'}
          </button>
        </form>

        <p className="text-center mt-5">
          <Link to="/" className="text-neutral-500 hover:text-neutral-300 text-sm transition-colors">
            ← Back to home
          </Link>
        </p>
      </div>
    </div>
  );
}
