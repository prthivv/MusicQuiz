import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { socket, connectSocket } from '../socket/socketClient';
import { MCQOption, LeaderboardEntry, PublicPlayer, RoundScores, TrackInfo } from '../types';

// ---------------------------------------------------------------------------
// GamePage
// ---------------------------------------------------------------------------
export default function GamePage() {
  const { state, dispatch } = useAppContext();
  const navigate = useNavigate();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    connectSocket();

    function onLobbyUpdated({ players }: { players: PublicPlayer[] }) {
      dispatch({ type: 'UPDATE_PLAYERS', players });
    }

    function onGameStarted() {
      dispatch({ type: 'UPDATE_PHASE', phase: 'round' });
    }

    function onRoundStarted({
      roundNumber,
      previewUrl,
      remainingTime,
      options,
    }: {
      roundNumber: number;
      previewUrl: string;
      remainingTime: number;
      options: MCQOption[] | null;
    }) {
      dispatch({ type: 'SET_ROUND_STARTED', roundNumber, previewUrl, remainingTime, options: options ?? null });
      // play audio after state settles
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.play().catch(() => {
            // autoplay may be blocked; user will hear audio once they interact
          });
        }
      }, 100);
    }

    function onTimerTick({ remainingTime }: { remainingTime: number }) {
      dispatch({ type: 'UPDATE_TIMER', remainingTime });
    }

    function onRoundEnded({
      correctAnswer,
      roundScores,
      leaderboard,
    }: {
      correctAnswer: TrackInfo;
      roundScores: RoundScores;
      leaderboard: LeaderboardEntry[];
    }) {
      dispatch({ type: 'SET_ROUND_ENDED', correctAnswer, roundScores, leaderboard });
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
    }

    function onFinalResults({
      leaderboard,
      winners,
    }: {
      leaderboard: LeaderboardEntry[];
      winners: string[];
    }) {
      dispatch({ type: 'SET_FINAL_RESULTS', leaderboard, winners });
    }

    function onSessionEnded({ reason }: { reason?: string }) {
      setToast(reason ? `Game ended: ${reason}` : 'Game ended');
      setTimeout(() => navigate('/'), 3000);
    }

    function onGuessAccepted() {
      dispatch({ type: 'SET_GUESS_SUBMITTED' });
    }

    function onError({ message }: { code: string; message: string }) {
      dispatch({ type: 'SET_ERROR', error: message });
    }

    socket.on('LOBBY_UPDATED', onLobbyUpdated);
    socket.on('GAME_STARTED', onGameStarted);
    socket.on('ROUND_STARTED', onRoundStarted);
    socket.on('TIMER_TICK', onTimerTick);
    socket.on('ROUND_ENDED', onRoundEnded);
    socket.on('FINAL_RESULTS', onFinalResults);
    socket.on('SESSION_ENDED', onSessionEnded);
    socket.on('GUESS_ACCEPTED', onGuessAccepted);
    socket.on('ERROR', onError);

    return () => {
      socket.off('LOBBY_UPDATED', onLobbyUpdated);
      socket.off('GAME_STARTED', onGameStarted);
      socket.off('ROUND_STARTED', onRoundStarted);
      socket.off('TIMER_TICK', onTimerTick);
      socket.off('ROUND_ENDED', onRoundEnded);
      socket.off('FINAL_RESULTS', onFinalResults);
      socket.off('SESSION_ENDED', onSessionEnded);
      socket.off('GUESS_ACCEPTED', onGuessAccepted);
      socket.off('ERROR', onError);
    };
  }, [dispatch, navigate]);

  const gs = state.gameState;

  return (
    <div className="min-h-screen bg-gray-900 px-4 py-6">
      {/* Toast notification */}
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 bg-gray-700 text-white px-6 py-3 rounded-full shadow-lg z-50 text-sm">
          {toast}
        </div>
      )}

      {/* Hidden audio element */}
      <audio ref={audioRef} src={gs?.previewUrl ?? undefined} preload="auto" />

      {!gs && (
        <div className="flex items-center justify-center h-64">
          <p className="text-gray-400">Connecting...</p>
        </div>
      )}

      {gs?.phase === 'lobby' && <LobbyWaiting players={gs.players} />}
      {gs?.phase === 'round' && <RoundView gs={gs} roomCode={state.roomCode ?? ''} error={state.error} />}
      {gs?.phase === 'round_results' && (
        <RoundResultsView gs={gs} role={state.role} roomCode={state.roomCode ?? ''} />
      )}
      {gs?.phase === 'final_results' && (
        <FinalResultsView gs={gs} role={state.role} roomCode={state.roomCode ?? ''} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// LobbyWaiting
// ---------------------------------------------------------------------------
function LobbyWaiting({ players }: { players: PublicPlayer[] }) {
  return (
    <div className="max-w-md mx-auto text-center pt-16">
      <div className="text-5xl mb-4 animate-pulse">🎵</div>
      <h2 className="text-2xl font-bold text-white mb-2">Waiting for host to start...</h2>
      <p className="text-gray-400 mb-8">Get ready to guess some songs!</p>
      {players.length > 0 && (
        <div className="bg-gray-800 rounded-xl p-5 text-left">
          <h3 className="text-white font-semibold mb-3">Players ({players.length})</h3>
          <ul className="space-y-2">
            {players.map((p) => (
              <li key={p.displayName} className="flex items-center gap-2 text-white">
                <span className={`w-2 h-2 rounded-full ${p.connected ? 'bg-green-500' : 'bg-gray-500'}`} />
                {p.displayName}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// RoundView
// ---------------------------------------------------------------------------
interface RoundViewProps {
  gs: NonNullable<ReturnType<typeof useAppContext>['state']['gameState']>;
  roomCode: string;
  error: string | null;
}

function RoundView({ gs, roomCode, error }: RoundViewProps) {
  const mode = gs.options !== null ? 'mcq' : 'free_text';

  return (
    <div className="max-w-lg mx-auto">
      {/* Round header */}
      <div className="text-center mb-6">
        <p className="text-gray-400 text-sm uppercase tracking-widest">Round</p>
        <p className="text-white text-4xl font-bold">
          {gs.currentRound} <span className="text-gray-500 text-2xl">/ {gs.totalRounds}</span>
        </p>
      </div>

      {/* Countdown timer */}
      <div className="flex justify-center mb-8">
        <div
          className={`w-24 h-24 rounded-full border-4 flex items-center justify-center text-4xl font-bold transition-colors ${
            gs.remainingTime <= 5 ? 'border-red-500 text-red-400' : 'border-green-500 text-green-400'
          }`}
        >
          {gs.remainingTime}
        </div>
      </div>

      {/* Guess UI */}
      {mode === 'free_text' ? (
        <GuessForm gs={gs} roomCode={roomCode} error={error} />
      ) : (
        <MCQOptions gs={gs} roomCode={roomCode} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// GuessForm
// ---------------------------------------------------------------------------
interface GuessFormProps {
  gs: NonNullable<ReturnType<typeof useAppContext>['state']['gameState']>;
  roomCode: string;
  error: string | null;
}

function GuessForm({ gs, roomCode, error }: GuessFormProps) {
  const { dispatch } = useAppContext();
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const disabled = gs.myGuessSubmitted || gs.remainingTime === 0;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (disabled) return;
    socket.emit('SUBMIT_GUESS', { roomCode, title: title.trim(), artist: artist.trim() });
  }

  // Clear error when user starts typing
  function handleTitleChange(val: string) {
    setTitle(val);
    if (error) dispatch({ type: 'SET_ERROR', error: null });
  }

  return (
    <form onSubmit={handleSubmit} className="bg-gray-800 rounded-xl p-6 space-y-4">
      <div>
        <label className="block text-gray-300 text-sm font-medium mb-1">Song Title</label>
        <input
          type="text"
          value={title}
          onChange={(e) => handleTitleChange(e.target.value)}
          disabled={disabled}
          placeholder="Enter song title..."
          className="w-full bg-gray-700 border border-gray-600 text-white rounded-lg px-4 py-2 focus:outline-none focus:border-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
        />
      </div>
      <div>
        <label className="block text-gray-300 text-sm font-medium mb-1">Artist</label>
        <input
          type="text"
          value={artist}
          onChange={(e) => setArtist(e.target.value)}
          disabled={disabled}
          placeholder="Enter artist name..."
          className="w-full bg-gray-700 border border-gray-600 text-white rounded-lg px-4 py-2 focus:outline-none focus:border-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
        />
      </div>

      {error && (
        <div className="text-red-400 text-sm">{error}</div>
      )}

      {gs.myGuessSubmitted ? (
        <div className="text-center text-green-400 font-medium py-2">✓ Guess submitted!</div>
      ) : (
        <button
          type="submit"
          disabled={disabled}
          className="w-full bg-green-500 hover:bg-green-400 disabled:opacity-50 disabled:cursor-not-allowed text-black font-bold py-3 rounded-full transition-colors"
        >
          {gs.remainingTime === 0 ? "Time's up!" : 'Submit Guess'}
        </button>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// MCQOptions
// ---------------------------------------------------------------------------
interface MCQOptionsProps {
  gs: NonNullable<ReturnType<typeof useAppContext>['state']['gameState']>;
  roomCode: string;
}

function MCQOptions({ gs, roomCode }: MCQOptionsProps) {
  const { dispatch } = useAppContext();
  const disabled = gs.myGuessSubmitted || gs.remainingTime === 0;

  function handleSelect(optionId: string) {
    if (disabled) return;
    socket.emit('SELECT_OPTION', { roomCode, optionId });
    dispatch({ type: 'SET_GUESS_SUBMITTED' });
  }

  return (
    <div className="space-y-3">
      {(gs.options ?? []).map((opt: MCQOption) => (
        <button
          key={opt.id}
          onClick={() => handleSelect(opt.id)}
          disabled={disabled}
          className="w-full bg-gray-800 hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed border border-gray-600 hover:border-green-500 text-white rounded-xl px-5 py-4 text-left transition-all"
        >
          <p className="font-semibold">{opt.title}</p>
          <p className="text-gray-400 text-sm">{opt.artist}</p>
        </button>
      ))}
      {gs.myGuessSubmitted && (
        <div className="text-center text-green-400 font-medium py-2">✓ Answer selected!</div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// RoundResultsView
// ---------------------------------------------------------------------------
interface RoundResultsViewProps {
  gs: NonNullable<ReturnType<typeof useAppContext>['state']['gameState']>;
  role: 'host' | 'player' | null;
  roomCode: string;
}

function RoundResultsView({ gs, role, roomCode }: RoundResultsViewProps) {
  const isLastRound = gs.currentRound >= gs.totalRounds;

  function handleNext() {
    socket.emit('NEXT_ROUND', { roomCode });
  }

  function handleViewFinal() {
    socket.emit('VIEW_FINAL_RESULTS', { roomCode });
  }

  return (
    <div className="max-w-lg mx-auto">
      <h2 className="text-2xl font-bold text-white text-center mb-6">
        Round {gs.currentRound} Results
      </h2>

      {/* Correct answer */}
      {gs.correctAnswer && (
        <div className="bg-green-900 border border-green-500 rounded-xl p-5 mb-6 text-center">
          <p className="text-green-300 text-sm font-medium uppercase tracking-widest mb-1">Correct Answer</p>
          <p className="text-white text-xl font-bold">{gs.correctAnswer.title}</p>
          <p className="text-green-400">{gs.correctAnswer.artist}</p>
        </div>
      )}

      {/* Round scores */}
      {Object.keys(gs.roundScores).length > 0 && (
        <div className="bg-gray-800 rounded-xl p-5 mb-5">
          <h3 className="text-white font-semibold mb-3">Points This Round</h3>
          <ul className="space-y-2">
            {Object.entries(gs.roundScores)
              .sort(([, a], [, b]) => b - a)
              .map(([name, pts]) => (
                <li key={name} className="flex justify-between text-white">
                  <span>{name}</span>
                  <span className="text-green-400 font-bold">+{pts}</span>
                </li>
              ))}
          </ul>
        </div>
      )}

      {/* Leaderboard */}
      {gs.leaderboard.length > 0 && (
        <div className="bg-gray-800 rounded-xl p-5 mb-6">
          <h3 className="text-white font-semibold mb-3">Leaderboard</h3>
          <ul className="space-y-2">
            {gs.leaderboard.map((entry: LeaderboardEntry) => (
              <li key={entry.displayName} className="flex items-center gap-3 text-white">
                <span className="text-gray-400 w-6 text-right">{entry.rank}.</span>
                <span className="flex-1">{entry.displayName}</span>
                <span className="text-green-400 font-bold">{entry.score}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {role === 'host' ? (
        <button
          onClick={isLastRound ? handleViewFinal : handleNext}
          className="w-full bg-green-500 hover:bg-green-400 text-black font-bold py-3 rounded-full transition-colors"
        >
          {isLastRound ? 'View Final Results' : 'Next Round'}
        </button>
      ) : (
        <div className="text-center text-gray-400 py-3">Waiting for host...</div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// FinalResultsView
// ---------------------------------------------------------------------------
interface FinalResultsViewProps {
  gs: NonNullable<ReturnType<typeof useAppContext>['state']['gameState']>;
  role: 'host' | 'player' | null;
  roomCode: string;
}

function FinalResultsView({ gs, role, roomCode }: FinalResultsViewProps) {
  const { dispatch } = useAppContext();
  const navigate = useNavigate();

  function handleLeave() {
    socket.emit('LEAVE_SESSION', { roomCode });
    dispatch({ type: 'RESET_SESSION' });
    if (role === 'host') {
      navigate('/host/playlists');
    } else {
      navigate('/');
    }
  }

  return (
    <div className="max-w-lg mx-auto text-center">
      <div className="text-5xl mb-2">🏆</div>
      <h2 className="text-3xl font-bold text-white mb-2">Final Results</h2>

      {gs.winners.length > 0 && (
        <p className="text-green-400 font-medium mb-6">
          Winner{gs.winners.length > 1 ? 's' : ''}: {gs.winners.join(', ')}
        </p>
      )}

      <div className="bg-gray-800 rounded-xl p-5 mb-6 text-left">
        <h3 className="text-white font-semibold mb-3">Final Leaderboard</h3>
        <ul className="space-y-3">
          {gs.leaderboard.map((entry: LeaderboardEntry) => {
            const isWinner = gs.winners.includes(entry.displayName);
            return (
              <li
                key={entry.displayName}
                className={`flex items-center gap-3 p-2 rounded-lg ${isWinner ? 'bg-yellow-900 border border-yellow-500' : ''}`}
              >
                <span className="text-gray-400 w-6 text-right">{entry.rank}.</span>
                <span className={`flex-1 font-medium ${isWinner ? 'text-yellow-300' : 'text-white'}`}>
                  {entry.displayName} {isWinner && '🏆'}
                </span>
                <span className={`font-bold ${isWinner ? 'text-yellow-300' : 'text-green-400'}`}>
                  {entry.score}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      <button
        onClick={handleLeave}
        className="w-full bg-green-500 hover:bg-green-400 text-black font-bold py-3 rounded-full transition-colors"
      >
        {role === 'host' ? 'Play Again' : 'Leave'}
      </button>
    </div>
  );
}
