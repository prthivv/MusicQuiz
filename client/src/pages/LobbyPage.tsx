import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { socket, connectSocket } from '../socket/socketClient';
import { PublicPlayer } from '../types';

export default function LobbyPage() {
  const { state, dispatch } = useAppContext();
  const navigate = useNavigate();
  const [startError, setStartError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!state.roomCode || state.role !== 'host') {
      navigate('/', { replace: true });
      return;
    }

    connectSocket();

    function onLobbyUpdated({ players }: { players: PublicPlayer[] }) {
      dispatch({ type: 'UPDATE_PLAYERS', players });
    }

    function onGameStarted() {
      navigate('/game');
    }

    function onSessionEnded() {
      navigate('/');
    }

    function onError({ code }: { code: string; message: string }) {
      if (code === 'INSUFFICIENT_PLAYERS') {
        setStartError('Need at least one player to start the game.');
      }
    }

    socket.on('LOBBY_UPDATED', onLobbyUpdated);
    socket.on('GAME_STARTED', onGameStarted);
    socket.on('SESSION_ENDED', onSessionEnded);
    socket.on('ERROR', onError);

    return () => {
      socket.off('LOBBY_UPDATED', onLobbyUpdated);
      socket.off('GAME_STARTED', onGameStarted);
      socket.off('SESSION_ENDED', onSessionEnded);
      socket.off('ERROR', onError);
    };
  }, [state.roomCode, state.role, dispatch, navigate]);

  function handleStartGame() {
    setStartError(null);
    socket.emit('START_GAME', { roomCode: state.roomCode });
  }

  function handleCopyCode() {
    if (state.roomCode) {
      navigator.clipboard.writeText(state.roomCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  const players = state.gameState?.players ?? [];

  return (
    <div className="min-h-screen bg-gray-900 px-4 py-8">
      <div className="max-w-lg mx-auto">
        <div className="text-center mb-8">
          <h1 className="text-2xl font-bold text-white mb-6">Game Lobby</h1>

          <div className="bg-gray-800 rounded-xl p-6 mb-6">
            <p className="text-gray-400 text-sm mb-2">Room Code</p>
            <div className="flex items-center justify-center gap-3">
              <span className="text-5xl font-bold text-green-400 tracking-widest">
                {state.roomCode}
              </span>
              <button
                onClick={handleCopyCode}
                className="text-gray-400 hover:text-white transition-colors p-2"
                title="Copy code"
              >
                {copied ? '✓' : '📋'}
              </button>
            </div>
            <p className="text-gray-500 text-sm mt-3">Share this code with your players</p>
          </div>
        </div>

        <div className="bg-gray-800 rounded-xl p-5 mb-6">
          <h2 className="text-white font-semibold mb-3">
            Players ({players.length})
          </h2>
          {players.length === 0 ? (
            <p className="text-gray-500 text-sm text-center py-4">
              Waiting for players to join...
            </p>
          ) : (
            <ul className="space-y-2">
              {players.map((player) => (
                <li
                  key={player.displayName}
                  className="flex items-center gap-3 text-white py-2 border-b border-gray-700 last:border-0"
                >
                  <span
                    className={`w-2 h-2 rounded-full ${player.connected ? 'bg-green-500' : 'bg-gray-500'}`}
                  />
                  {player.displayName}
                </li>
              ))}
            </ul>
          )}
        </div>

        {startError && (
          <div className="bg-red-900 border border-red-500 text-red-200 rounded-lg px-4 py-3 text-sm mb-4">
            {startError}
          </div>
        )}

        <button
          onClick={handleStartGame}
          disabled={players.length === 0}
          className="w-full bg-green-500 hover:bg-green-400 disabled:opacity-50 disabled:cursor-not-allowed text-black font-bold py-3 rounded-full transition-colors"
        >
          Start Game
        </button>
      </div>
    </div>
  );
}
