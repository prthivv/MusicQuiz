import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { socket, connectSocket } from '../socket/socketClient';
import { GameState, PublicPlayer } from '../types';

const ERROR_MESSAGES: Record<string, string> = {
  ROOM_NOT_FOUND: 'Room not found. Please check the code and try again.',
  ROOM_FULL: 'This room is full.',
  GAME_IN_PROGRESS: 'This game has already started.',
  GAME_ENDED: 'This game has already ended.',
  NAME_TAKEN: 'That display name is already taken.',
};

export default function JoinPage() {
  const { dispatch } = useAppContext();
  const navigate = useNavigate();
  const [roomCode, setRoomCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ roomCode?: string; displayName?: string }>({});
  const [socketError, setSocketError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    function onSessionJoined({
      roomCode: rc,
      players,
      config,
    }: {
      roomCode: string;
      players: PublicPlayer[];
      config: { totalRounds: number; timeLimit: number; mode: 'free_text' | 'mcq' };
    }) {
      dispatch({
        type: 'SET_ROOM',
        roomCode: rc,
        role: 'player',
        displayName: displayName.trim(),
      });

      const initialGameState: GameState = {
        phase: 'lobby',
        players,
        currentRound: 0,
        totalRounds: config.totalRounds,
        roundTimeLimit: config.timeLimit,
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
      navigate('/game');
    }

    function onError({ code, message }: { code: string; message: string }) {
      setSocketError(ERROR_MESSAGES[code] ?? message ?? 'An error occurred.');
      setJoining(false);
    }

    socket.on('SESSION_JOINED', onSessionJoined);
    socket.on('ERROR', onError);

    return () => {
      socket.off('SESSION_JOINED', onSessionJoined);
      socket.off('ERROR', onError);
    };
  }, [dispatch, navigate, displayName]);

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
    if (!validate()) return;

    setJoining(true);
    connectSocket();
    socket.emit('JOIN_SESSION', {
      roomCode: roomCode.trim().toUpperCase(),
      displayName: displayName.trim(),
    });
  }

  return (
    <div className="min-h-screen bg-gray-900 flex flex-col items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="text-5xl mb-3">🎵</div>
          <h1 className="text-3xl font-bold text-white">Join a Game</h1>
        </div>

        <form onSubmit={handleSubmit} className="bg-gray-800 rounded-xl p-6 space-y-5">
          <div>
            <label className="block text-white font-medium mb-2">Room Code</label>
            <input
              type="text"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase().slice(0, 6))}
              placeholder="ABCD12"
              maxLength={6}
              className="w-full bg-gray-700 border border-gray-600 text-white rounded-lg px-4 py-2 uppercase tracking-widest text-center text-xl font-bold focus:outline-none focus:border-green-500 placeholder:normal-case placeholder:text-base placeholder:font-normal placeholder:tracking-normal"
            />
            {fieldErrors.roomCode && (
              <p className="text-red-400 text-sm mt-1">{fieldErrors.roomCode}</p>
            )}
          </div>

          <div>
            <label className="block text-white font-medium mb-2">Display Name</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value.slice(0, 20))}
              placeholder="Your name"
              maxLength={20}
              className="w-full bg-gray-700 border border-gray-600 text-white rounded-lg px-4 py-2 focus:outline-none focus:border-green-500"
            />
            {fieldErrors.displayName && (
              <p className="text-red-400 text-sm mt-1">{fieldErrors.displayName}</p>
            )}
          </div>

          {socketError && (
            <div className="bg-red-900 border border-red-500 text-red-200 rounded-lg px-4 py-3 text-sm">
              {socketError}
            </div>
          )}

          <button
            type="submit"
            disabled={joining}
            className="w-full bg-green-500 hover:bg-green-400 disabled:opacity-50 disabled:cursor-not-allowed text-black font-bold py-3 rounded-full transition-colors"
          >
            {joining ? 'Joining...' : 'Join Game'}
          </button>
        </form>

        <p className="text-center mt-4">
          <Link to="/" className="text-gray-400 hover:text-white text-sm">
            ← Back to home
          </Link>
        </p>
      </div>
    </div>
  );
}
