import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { socket, connectSocket } from '../socket/socketClient';
import { GameState, MCQOption, LeaderboardEntry, PlaylistMeta, PublicPlayer } from '../types';

const END_REASON_MESSAGES: Record<string, string> = {
  insufficient_previews: 'Game ended: no more tracks with audio previews.',
  host_left: 'The host ended the game.',
  host_ended: 'The host ended the game.',
  timeout: 'Game session timed out due to inactivity.',
};

// ---------------------------------------------------------------------------
// GamePage
// ---------------------------------------------------------------------------
export default function GamePage() {
  const { state, dispatch } = useAppContext();
  const navigate = useNavigate();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [audioStatus, setAudioStatus] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'blocked' | 'error'>('idle');
  const [audioTime, setAudioTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);

  const gs = state.gameState;
  const hasGameState = Boolean(gs);

  // Redirect if no active room session, or attempt rejoin after refresh
  useEffect(() => {
    if (!state.roomCode) {
      navigate('/', { replace: true });
      return;
    }

    connectSocket();

    function attemptRejoin() {
      if (!state.roomCode) return;
      if (state.role === 'player' && state.displayName) {
        socket.emit('REJOIN_SESSION', {
          roomCode: state.roomCode,
          displayName: state.displayName,
        });
      } else if (state.role === 'host' && state.hostToken) {
        socket.emit('HOST_JOIN', {
          roomCode: state.roomCode,
          hostToken: state.hostToken,
        });
      }
    }

    // If gameState is null (e.g. browser refresh), rejoin automatically
    if (!hasGameState && socket.connected) {
      attemptRejoin();
    }

    function onSessionJoined({
      players,
      playlists,
      config,
    }: {
      roomCode: string;
      players: PublicPlayer[];
      playlists?: PlaylistMeta[];
      config: { totalRounds: number; timeLimit: number; mode: 'free_text' | 'mcq' };
    }) {
      if (!hasGameState) {
        const restoredState: GameState = {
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
        dispatch({ type: 'SET_GAME_STATE', gameState: restoredState });
      }
    }

    function onError({ code, message }: { code: string; message: string }) {
      if (code === 'ROOM_NOT_FOUND' || code === 'GAME_ENDED') {
        dispatch({ type: 'RESET_SESSION' });
        navigate('/', { replace: true });
        return;
      }
      dispatch({ type: 'SET_ERROR', error: message });
    }

    socket.on('connect', attemptRejoin);
    socket.on('SESSION_JOINED', onSessionJoined);
    socket.on('ERROR', onError);

    return () => {
      socket.off('connect', attemptRejoin);
      socket.off('SESSION_JOINED', onSessionJoined);
      socket.off('ERROR', onError);
    };
  }, [state.roomCode, state.role, state.displayName, state.hostToken, hasGameState, dispatch, navigate]);

  // Handle SESSION_ENDED state
  useEffect(() => {
    if (!state.sessionEndedReason) return;

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }

    const msg = END_REASON_MESSAGES[state.sessionEndedReason] ?? 'Game ended.';
    setToast(msg);

    const timer = setTimeout(() => {
      dispatch({ type: 'RESET_SESSION' });
      navigate('/', { replace: true });
    }, 2500);

    return () => clearTimeout(timer);
  }, [state.sessionEndedReason, dispatch, navigate]);

  // Manage audio playback across round transitions
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const handleLoadStart = () => setAudioStatus('loading');
    const handlePlaying = () => setAudioStatus('playing');
    const handleWaiting = () => setAudioStatus('loading');
    const handlePause = () => {
      if (!audio.ended && gs?.phase === 'round') {
        setAudioStatus((prev) => (prev === 'blocked' || prev === 'error' ? prev : 'paused'));
      }
    };
    const handleEnded = () => setAudioStatus('paused');
    const handleTimeUpdate = () => setAudioTime(audio.currentTime || 0);
    const handleDurationChange = () => setAudioDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    const handleError = () => setAudioStatus('error');

    audio.addEventListener('loadstart', handleLoadStart);
    audio.addEventListener('playing', handlePlaying);
    audio.addEventListener('waiting', handleWaiting);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('durationchange', handleDurationChange);
    audio.addEventListener('error', handleError);

    return () => {
      audio.removeEventListener('loadstart', handleLoadStart);
      audio.removeEventListener('playing', handlePlaying);
      audio.removeEventListener('waiting', handleWaiting);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('durationchange', handleDurationChange);
      audio.removeEventListener('error', handleError);
    };
  }, [gs?.phase]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (gs?.phase === 'round' && gs.previewUrl) {
      setAudioStatus('loading');
      setAudioTime(0);
      setAudioDuration(0);
      audio.pause();
      audio.src = gs.previewUrl;
      audio.load();

      let cancelled = false;
      const attemptPlay = () => {
        if (cancelled) return;
        const playPromise = audio.play();
        if (playPromise !== undefined) {
          playPromise
            .then(() => {
              if (!cancelled) setAudioStatus('playing');
            })
            .catch(() => {
              if (!cancelled) setAudioStatus('blocked');
            });
        }
      };

      if (audio.readyState >= 2) {
        attemptPlay();
      } else {
        audio.addEventListener('canplay', attemptPlay, { once: true });
      }

      return () => {
        cancelled = true;
        audio.removeEventListener('canplay', attemptPlay);
      };
    } else {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      setAudioStatus('idle');
      setAudioTime(0);
      setAudioDuration(0);
    }
  }, [gs?.phase, gs?.currentRound, gs?.previewUrl]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    audio.muted = muted;
  }, [volume, muted]);

  function handleTogglePlay() {
    const audio = audioRef.current;
    if (!audio) return;

    if (audio.paused) {
      audio.play().then(() => {
        setAudioStatus('playing');
      }).catch(() => {
        setAudioStatus('blocked');
      });
    } else {
      audio.pause();
      setAudioStatus('paused');
    }
  }

  const isHostPlaying = Boolean(
    state.role === 'host' &&
      state.displayName &&
      state.displayName !== 'Host' &&
      gs?.players.some((p) => p.displayName === state.displayName)
  );

  return (
    <div className="min-h-screen bg-neutral-950 px-4 py-8">
      {/* Toast notification */}
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 bg-neutral-800 border border-white/10 text-white px-5 py-2.5 rounded-full shadow-lg z-50 text-sm animate-pop-in">
          {toast}
        </div>
      )}

      {/* Audio element */}
      <audio ref={audioRef} preload="auto" />

      {!gs && (
        <div className="flex items-center justify-center h-64">
          <p className="text-neutral-400 text-sm">Connecting...</p>
        </div>
      )}

      {gs?.phase === 'lobby' && (
        <LobbyWaiting players={gs.players} playlists={gs.playlists} />
      )}
      {gs?.phase === 'round' && (
        <RoundView
          gs={gs}
          canPlay={state.role === 'player' || isHostPlaying}
          roomCode={state.roomCode ?? ''}
          error={state.error}
          audioStatus={audioStatus}
          audioTime={audioTime}
          audioDuration={audioDuration}
          volume={volume}
          muted={muted}
          onTogglePlay={handleTogglePlay}
          onVolumeChange={(v) => {
            setVolume(v);
            if (v > 0 && muted) setMuted(false);
          }}
          onToggleMute={() => setMuted((m) => !m)}
        />
      )}
      {gs?.phase === 'round_results' && (
        <RoundResultsView
          gs={gs}
          role={state.role}
          roomCode={state.roomCode ?? ''}
          myDisplayName={state.displayName}
        />
      )}
      {gs?.phase === 'final_results' && (
        <FinalResultsView
          gs={gs}
          role={state.role}
          roomCode={state.roomCode ?? ''}
          hostToken={state.hostToken}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// LobbyWaiting
// ---------------------------------------------------------------------------
function LobbyWaiting({ players, playlists }: { players: PublicPlayer[]; playlists: PlaylistMeta[] }) {
  return (
    <div className="max-w-md mx-auto text-center pt-10 animate-fade-in space-y-5">
      <div>
        <div className="w-14 h-14 rounded-2xl bg-green-500/10 border border-green-500/20 flex items-center justify-center text-2xl mx-auto mb-4 animate-pulse">
          🎵
        </div>
        <h2 className="text-2xl font-bold tracking-tight text-white mb-1.5">Waiting for host to start...</h2>
        <p className="text-neutral-400 text-sm">Get ready to guess some songs</p>
      </div>

      {playlists.length > 0 && (
        <div className="bg-neutral-900 border border-white/10 rounded-2xl p-5 text-left animate-fade-in">
          <h3 className="text-white text-sm font-semibold mb-3">
            Playlists in this Game ({playlists.length})
          </h3>
          <ul className="space-y-2">
            {playlists.map((pl) => (
              <li
                key={pl.id}
                className="flex items-center gap-3 bg-neutral-800/60 border border-white/5 rounded-xl p-2.5"
              >
                {pl.imageUrl ? (
                  <img
                    src={pl.imageUrl}
                    alt={pl.name}
                    className="w-11 h-11 rounded-lg object-cover flex-shrink-0"
                  />
                ) : (
                  <div className="w-11 h-11 bg-neutral-700 rounded-lg flex items-center justify-center flex-shrink-0">
                    🎵
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-white text-sm font-medium truncate">{pl.name}</p>
                  {pl.trackCount > 0 && (
                    <p className="text-neutral-400 text-xs">{pl.trackCount} tracks</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {players.length > 0 && (
        <div className="bg-neutral-900 border border-white/10 rounded-2xl p-5 text-left">
          <h3 className="text-white text-sm font-semibold mb-3">Players ({players.length})</h3>
          <ul className="space-y-1.5">
            {players.map((p) => (
              <li key={p.displayName} className="flex items-center gap-2.5 text-white text-sm py-1.5 px-2 rounded-lg bg-neutral-800/40">
                <span className={`w-2 h-2 rounded-full ${p.connected ? 'bg-green-500' : 'bg-neutral-600'}`} />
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
  canPlay: boolean;
  roomCode: string;
  error: string | null;
  audioStatus: 'idle' | 'loading' | 'playing' | 'paused' | 'blocked' | 'error';
  audioTime: number;
  audioDuration: number;
  volume: number;
  muted: boolean;
  onTogglePlay: () => void;
  onVolumeChange: (v: number) => void;
  onToggleMute: () => void;
}

function formatSec(sec: number): string {
  const s = Math.floor(sec);
  return `0:${String(s).padStart(2, '0')}`;
}

function RoundView({
  gs,
  canPlay,
  roomCode,
  error,
  audioStatus,
  audioTime,
  audioDuration,
  volume,
  muted,
  onTogglePlay,
  onVolumeChange,
  onToggleMute,
}: RoundViewProps) {
  const mode = gs.options !== null ? 'mcq' : 'free_text';
  const totalTime = gs.roundTimeLimit || 30;
  const progress = Math.max(0, Math.min(1, gs.remainingTime / totalTime));
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - progress);
  const ringColor =
    gs.remainingTime <= 5
      ? 'stroke-red-500 text-red-400'
      : gs.remainingTime <= 10
        ? 'stroke-amber-400 text-amber-300'
        : 'stroke-green-500 text-green-400';

  const audioProgress = audioDuration > 0 ? Math.min(100, (audioTime / audioDuration) * 100) : 0;

  return (
    <div className="max-w-lg mx-auto animate-fade-in">
      {/* Round header */}
      <div className="text-center mb-5">
        <p className="text-neutral-500 text-xs uppercase tracking-widest font-medium">Round</p>
        <p className="text-white text-3xl font-bold tabular-nums mt-0.5">
          {gs.currentRound} <span className="text-neutral-600 text-xl">/ {gs.totalRounds}</span>
        </p>
      </div>

      {/* Circular SVG countdown timer */}
      <div className="flex justify-center mb-6">
        <div className="relative w-24 h-24 flex items-center justify-center">
          <svg className="w-24 h-24 -rotate-90" viewBox="0 0 96 96">
            <circle
              cx="48"
              cy="48"
              r={radius}
              fill="none"
              strokeWidth="5"
              className="stroke-neutral-800"
            />
            <circle
              cx="48"
              cy="48"
              r={radius}
              fill="none"
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              className={`${ringColor} transition-[stroke-dashoffset,stroke] duration-700 ease-linear`}
            />
          </svg>
          <span className={`absolute text-3xl font-bold tabular-nums ${ringColor.split(' ')[1]}`}>
            {gs.remainingTime}
          </span>
        </div>
      </div>

      {/* Audio player bar */}
      <div className="bg-neutral-900 border border-white/10 rounded-2xl px-4 py-3 mb-6 overflow-hidden">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onTogglePlay}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all active:scale-[0.98] ${
              audioStatus === 'blocked'
                ? 'bg-green-500 hover:bg-green-400 text-black animate-pulse'
                : 'bg-neutral-800 hover:bg-neutral-700 border border-white/10 text-white'
            }`}
          >
            {audioStatus === 'playing'
              ? '⏸ Pause'
              : audioStatus === 'blocked'
                ? '🔊 Tap to Play'
                : '▶ Play'}
          </button>

          <span className="text-xs text-neutral-400 flex-1 text-center tabular-nums">
            {audioStatus === 'loading' && 'Loading clip...'}
            {audioStatus === 'playing' && `Playing ${formatSec(audioTime)}${audioDuration ? ` / ${formatSec(audioDuration)}` : ''}`}
            {audioStatus === 'paused' && `Paused ${formatSec(audioTime)}`}
            {audioStatus === 'blocked' && 'Autoplay blocked'}
            {audioStatus === 'error' && 'Could not load audio clip'}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleMute}
              className="text-neutral-400 hover:text-white text-sm transition-colors"
              title={muted ? 'Unmute' : 'Mute'}
            >
              {muted || volume === 0 ? '🔇' : '🔊'}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              className="w-16 accent-green-500"
              aria-label="Volume"
            />
          </div>
        </div>
        <div className="h-1 bg-neutral-800 rounded-full mt-2.5 overflow-hidden">
          <div
            className="h-full bg-green-500/80 rounded-full transition-[width] duration-200 ease-linear"
            style={{ width: `${audioProgress}%` }}
          />
        </div>
      </div>

      {/* Host view or Player guess UI */}
      {!canPlay ? (
        <div className="bg-neutral-900 border border-white/10 rounded-2xl p-6 text-center space-y-1.5">
          <p className="text-white font-semibold">Round in progress</p>
          <p className="text-neutral-400 text-sm">Players are listening and submitting their guesses.</p>
        </div>
      ) : mode === 'free_text' ? (
        <GuessForm gs={gs} roomCode={roomCode} error={error} />
      ) : (
        <MCQOptions gs={gs} roomCode={roomCode} error={error} />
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
  const timeUp = gs.remainingTime === 0;
  const titleDisabled = gs.titleLocked || timeUp;
  const artistDisabled = gs.artistLocked || timeUp;
  const canSubmitTitle = !titleDisabled && Boolean(title.trim());
  const canSubmitArtist = !artistDisabled && Boolean(artist.trim());
  const allLocked = gs.titleLocked && gs.artistLocked;

  useEffect(() => {
    setTitle('');
    setArtist('');
  }, [gs.currentRound]);

  function submitTitle() {
    if (!canSubmitTitle) return;
    socket.emit('SUBMIT_GUESS', { roomCode, title: title.trim(), artist: '' });
  }

  function submitArtist() {
    if (!canSubmitArtist) return;
    socket.emit('SUBMIT_GUESS', { roomCode, title: '', artist: artist.trim() });
  }

  function handleSubmitAll(e: React.FormEvent) {
    e.preventDefault();
    if (timeUp || allLocked) return;
    const payloadTitle = canSubmitTitle ? title.trim() : '';
    const payloadArtist = canSubmitArtist ? artist.trim() : '';
    if (!payloadTitle && !payloadArtist) return;
    socket.emit('SUBMIT_GUESS', { roomCode, title: payloadTitle, artist: payloadArtist });
  }

  function handleTitleChange(val: string) {
    setTitle(val);
    if (error) dispatch({ type: 'SET_ERROR', error: null });
  }

  function handleArtistChange(val: string) {
    setArtist(val);
    if (error) dispatch({ type: 'SET_ERROR', error: null });
  }

  const titleBorder = gs.titleLocked
    ? gs.titleCorrect
      ? 'border-green-500 bg-green-500/10 text-green-100'
      : 'border-red-500 bg-red-500/10 text-red-200'
    : 'border-white/10 bg-neutral-800 text-white focus:border-green-500';

  const artistBorder = gs.artistLocked
    ? gs.artistCorrect
      ? 'border-green-500 bg-green-500/10 text-green-100'
      : 'border-red-500 bg-red-500/10 text-red-200'
    : 'border-white/10 bg-neutral-800 text-white focus:border-green-500';

  return (
    <form onSubmit={handleSubmitAll} className="bg-neutral-900 border border-white/10 rounded-2xl p-6 space-y-4">
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="text-neutral-300 text-xs font-medium">Song Title</label>
          {gs.titleLocked && (
            <span
              className={`text-xs font-semibold animate-pop-in ${
                gs.titleCorrect ? 'text-green-400' : 'text-red-400'
              }`}
            >
              {gs.titleCorrect ? '✓ Correct' : '✗ Wrong'}
            </span>
          )}
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={title}
            onChange={(e) => handleTitleChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !canSubmitArtist) {
                e.preventDefault();
                submitTitle();
              }
            }}
            disabled={titleDisabled}
            placeholder="Enter song title..."
            className={`flex-1 border rounded-xl px-4 py-2.5 text-sm focus:outline-none transition-colors disabled:opacity-75 disabled:cursor-not-allowed ${titleBorder}`}
          />
          {!gs.titleLocked && (
            <button
              type="button"
              onClick={submitTitle}
              disabled={!canSubmitTitle}
              className="bg-neutral-800 hover:bg-neutral-700 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed border border-white/10 text-white font-semibold px-3.5 py-2 rounded-xl text-xs transition-all whitespace-nowrap"
            >
              Guess
            </button>
          )}
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="text-neutral-300 text-xs font-medium">Artist</label>
          {gs.artistLocked && (
            <span
              className={`text-xs font-semibold animate-pop-in ${
                gs.artistCorrect ? 'text-green-400' : 'text-red-400'
              }`}
            >
              {gs.artistCorrect ? '✓ Correct' : '✗ Wrong'}
            </span>
          )}
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={artist}
            onChange={(e) => handleArtistChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !canSubmitTitle) {
                e.preventDefault();
                submitArtist();
              }
            }}
            disabled={artistDisabled}
            placeholder="Enter artist name..."
            className={`flex-1 border rounded-xl px-4 py-2.5 text-sm focus:outline-none transition-colors disabled:opacity-75 disabled:cursor-not-allowed ${artistBorder}`}
          />
          {!gs.artistLocked && (
            <button
              type="button"
              onClick={submitArtist}
              disabled={!canSubmitArtist}
              className="bg-neutral-800 hover:bg-neutral-700 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed border border-white/10 text-white font-semibold px-3.5 py-2 rounded-xl text-xs transition-all whitespace-nowrap"
            >
              Guess
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="text-red-400 text-sm">{error}</div>
      )}

      {gs.myRoundPoints !== null && gs.myRoundPoints > 0 && (
        <div className="text-center text-green-400 text-sm font-semibold animate-pop-in">
          +{gs.myRoundPoints} pts earned so far
        </div>
      )}

      {allLocked ? (
        <div className="text-center text-neutral-400 text-xs font-medium py-1">
          Both fields locked — waiting for round to end
        </div>
      ) : (
        <button
          type="submit"
          disabled={timeUp || (!canSubmitTitle && !canSubmitArtist)}
          className="w-full bg-green-500 hover:bg-green-400 active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed text-black font-semibold py-3 rounded-full transition-all"
        >
          {timeUp
            ? "Time's up!"
            : canSubmitTitle && canSubmitArtist
              ? 'Submit Both'
              : 'Submit Guess'}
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
  error: string | null;
}

const OPTION_LABELS = ['A', 'B', 'C', 'D'];

function MCQOptions({ gs, roomCode, error }: MCQOptionsProps) {
  const { dispatch } = useAppContext();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const disabled = gs.myGuessSubmitted || gs.remainingTime === 0;

  useEffect(() => {
    setSelectedId(null);
  }, [gs.currentRound]);

  function handleSelect(optionId: string) {
    if (disabled) return;
    if (error) dispatch({ type: 'SET_ERROR', error: null });
    setSelectedId(optionId);
    socket.emit('SELECT_OPTION', { roomCode, optionId });
  }

  return (
    <div className="space-y-2.5">
      {(gs.options ?? []).map((opt: MCQOption, idx: number) => {
        const isSelected = selectedId === opt.id;
        let cardStyle =
          'bg-neutral-900 hover:bg-neutral-800 border-white/10 hover:border-green-500/50 text-white';
        if (isSelected && gs.myGuessSubmitted) {
          cardStyle =
            gs.myGuessCorrect === false
              ? 'bg-red-500/15 border-red-500 text-red-100'
              : 'bg-green-500/15 border-green-500 text-green-100';
        } else if (isSelected) {
          cardStyle = 'bg-green-500/10 border-green-500/60 text-white';
        }

        return (
          <button
            key={opt.id}
            onClick={() => handleSelect(opt.id)}
            disabled={disabled}
            className={`w-full rounded-2xl px-4 py-3.5 text-left transition-all active:scale-[0.99] border flex items-center justify-between gap-3 ${cardStyle} disabled:opacity-75 disabled:cursor-not-allowed`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-7 h-7 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-xs font-semibold text-neutral-400 flex-shrink-0">
                {OPTION_LABELS[idx] ?? idx + 1}
              </span>
              <p className="font-medium text-sm sm:text-base truncate">{opt.title}</p>
            </div>
            {isSelected && gs.myGuessSubmitted && gs.myGuessCorrect === true && gs.myRoundPoints !== null && (
              <span className="bg-green-500 text-black text-xs font-bold px-2.5 py-1 rounded-full whitespace-nowrap animate-pop-in">
                +{gs.myRoundPoints} pts
              </span>
            )}
          </button>
        );
      })}
      {error && (
        <div className="text-red-400 text-sm text-center pt-1">{error}</div>
      )}
      {gs.myGuessSubmitted && (
        <div
          className={`text-center text-sm font-medium py-2 animate-pop-in ${
            gs.myGuessCorrect === false ? 'text-red-400' : 'text-green-400'
          }`}
        >
          {gs.myGuessCorrect === false
            ? '✗ Wrong answer'
            : gs.myGuessCorrect === true
              ? '✓ Correct'
              : '✓ Answer selected'}
        </div>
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
  myDisplayName: string | null;
}

function RoundResultsView({ gs, role, roomCode, myDisplayName }: RoundResultsViewProps) {
  const isLastRound = gs.currentRound >= gs.totalRounds;
  const totalWait = gs.autoAdvanceSeconds ?? 5;
  const [countdown, setCountdown] = useState(totalWait);
  const [animated, setAnimated] = useState(false);

  useEffect(() => {
    setCountdown(totalWait);
    const interval = setInterval(() => {
      setCountdown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [gs.currentRound, totalWait]);

  useEffect(() => {
    setAnimated(false);
    const timer = setTimeout(() => setAnimated(true), 80);
    return () => clearTimeout(timer);
  }, [gs.currentRound, gs.leaderboard]);

  function handleNext() {
    socket.emit('NEXT_ROUND', { roomCode });
  }

  function handleViewFinal() {
    socket.emit('VIEW_FINAL_RESULTS', { roomCode });
  }

  const top3 = gs.leaderboard.slice(0, 3);
  const maxScore = Math.max(...gs.leaderboard.map((e) => e.score), 1);

  return (
    <div className="max-w-3xl mx-auto animate-fade-in">
      <h2 className="text-2xl font-bold tracking-tight text-white text-center mb-6">
        Round {gs.currentRound} Results
      </h2>

      {/* Correct answer */}
      {gs.correctAnswer && (
        <div className="bg-neutral-900 border border-green-500/40 rounded-2xl p-5 mb-6 text-center max-w-lg mx-auto animate-pop-in">
          {gs.correctAnswer.imageUrl && (
            <img
              src={gs.correctAnswer.imageUrl}
              alt={gs.correctAnswer.title}
              className="w-24 h-24 rounded-xl object-cover mx-auto mb-3 shadow-md"
            />
          )}
          <p className="text-green-400 text-xs font-semibold uppercase tracking-widest mb-1">Correct Answer</p>
          <p className="text-white text-xl font-bold">{gs.correctAnswer.title}</p>
          <p className="text-neutral-400 text-sm mt-0.5">{gs.correctAnswer.artist}</p>
        </div>
      )}

      {/* Top 3 Animated Bar Graph + Side Leaderboard */}
      {gs.leaderboard.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 mb-6">
          {/* Animated Top 3 Bar Graph */}
          <div className="bg-neutral-900 border border-white/10 rounded-2xl p-5 flex flex-col justify-between">
            <h3 className="text-white text-sm font-semibold mb-4">Top 3 Progress</h3>
            <div className="flex items-end justify-around gap-4 h-44 pt-5 pb-2 border-b border-white/10">
              {top3.map((entry) => {
                const roundPts = gs.roundScores[entry.displayName] ?? 0;
                const prevScore = Math.max(0, entry.score - roundPts);
                const prevPct = Math.round((prevScore / maxScore) * 100);
                const currPct = Math.round((entry.score / maxScore) * 100);
                const targetPct = animated ? currPct : prevPct;
                const displayScore = animated ? entry.score : prevScore;

                return (
                  <div key={entry.displayName} className="flex-1 flex flex-col items-center h-full justify-end">
                    <div className="text-xs font-semibold text-green-400 mb-0.5 h-4 tabular-nums">
                      {roundPts > 0 ? `+${roundPts}` : ''}
                    </div>
                    <div className="text-xs font-semibold text-white mb-1.5 tabular-nums">{displayScore}</div>
                    <div className="w-full max-w-[3.25rem] h-full flex items-end bg-white/5 rounded-t-xl overflow-hidden">
                      <div
                        className="w-full bg-green-500 rounded-t-xl transition-all duration-700 ease-out"
                        style={{ height: `${Math.max(targetPct, entry.score > 0 ? 6 : 2)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex justify-around gap-4 pt-2.5">
              {top3.map((entry) => (
                <div key={entry.displayName} className="flex-1 text-center min-w-0">
                  <p className="text-neutral-500 text-[11px] font-medium">#{entry.rank}</p>
                  <p className="text-white text-xs font-medium truncate">{entry.displayName}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Side Leaderboard */}
          <div className="bg-neutral-900 border border-white/10 rounded-2xl p-5">
            <h3 className="text-white text-sm font-semibold mb-3">Leaderboard</h3>
            <ul className="space-y-1.5">
              {gs.leaderboard.map((entry: LeaderboardEntry) => {
                const roundPts = gs.roundScores[entry.displayName] ?? 0;
                const answerSec = gs.roundTimes[entry.displayName];
                const isMe = myDisplayName && entry.displayName === myDisplayName;
                return (
                  <li
                    key={entry.displayName}
                    className={`flex items-center gap-2.5 text-sm py-2 px-2.5 rounded-xl ${
                      isMe ? 'bg-green-500/10 border border-green-500/20 text-white' : 'text-neutral-200'
                    }`}
                  >
                    <span className="text-neutral-500 w-5 text-right tabular-nums text-xs">{entry.rank}.</span>
                    <span className="flex-1 truncate font-medium">{entry.displayName}</span>
                    {answerSec !== undefined && answerSec !== null && (
                      <span className="text-xs text-neutral-400 tabular-nums">{answerSec.toFixed(1)}s</span>
                    )}
                    {roundPts > 0 && (
                      <span className="text-xs text-green-400 font-medium tabular-nums">+{roundPts}</span>
                    )}
                    <span className="text-white font-semibold tabular-nums">{entry.score}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      <div className="max-w-md mx-auto">
        <div className="text-center text-neutral-400 text-xs font-medium mb-3 tabular-nums">
          {isLastRound
            ? `Showing final results in ${countdown}s...`
            : `Next song in ${countdown}s...`}
        </div>

        {role === 'host' && (
          <button
            onClick={isLastRound ? handleViewFinal : handleNext}
            className="w-full bg-neutral-900 hover:bg-neutral-800 active:scale-[0.99] border border-white/10 text-white font-medium py-2.5 rounded-full text-sm transition-all"
          >
            {isLastRound ? 'View Final Results Now' : 'Skip Wait →'}
          </button>
        )}
      </div>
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
  hostToken: string | null;
}

function FinalResultsView({ gs, role, roomCode, hostToken }: FinalResultsViewProps) {
  const { dispatch } = useAppContext();
  const navigate = useNavigate();

  function handleNextGame() {
    dispatch({ type: 'SET_GAME_RESET', players: gs.players });
    socket.emit('RESET_FOR_NEXT_GAME', { roomCode, hostToken });
    navigate('/host/lobby');
  }

  function handleEndOrLeave() {
    if (role === 'host') {
      socket.emit('END_SESSION', { roomCode, hostToken });
      dispatch({ type: 'RESET_SESSION' });
      navigate('/host/playlists');
    } else {
      socket.emit('LEAVE_SESSION', { roomCode });
      dispatch({ type: 'RESET_SESSION' });
      navigate('/');
    }
  }

  return (
    <div className="max-w-lg mx-auto text-center animate-fade-in">
      <div className="text-4xl mb-2">🏆</div>
      <h2 className="text-3xl font-bold tracking-tight text-white mb-2">Final Results</h2>

      {gs.winners.length > 0 && (
        <p className="text-green-400 text-sm font-medium mb-6">
          Winner{gs.winners.length > 1 ? 's' : ''}: {gs.winners.join(', ')}
        </p>
      )}

      <div className="bg-neutral-900 border border-white/10 rounded-2xl p-5 mb-6 text-left">
        <h3 className="text-white text-sm font-semibold mb-3">Final Leaderboard</h3>
        <ul className="space-y-2">
          {gs.leaderboard.map((entry: LeaderboardEntry) => {
            const isWinner = gs.winners.includes(entry.displayName);
            return (
              <li
                key={entry.displayName}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm ${
                  isWinner
                    ? 'bg-amber-500/10 border border-amber-400/30 text-amber-200'
                    : 'bg-neutral-800/40 text-neutral-200'
                }`}
              >
                <span className="text-neutral-500 w-5 text-right tabular-nums text-xs">{entry.rank}.</span>
                <span className="flex-1 font-medium">
                  {entry.displayName} {isWinner && '🏆'}
                </span>
                <span className={`font-bold tabular-nums ${isWinner ? 'text-amber-300' : 'text-green-400'}`}>
                  {entry.score}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      {role === 'host' ? (
        <div className="space-y-2.5">
          <button
            onClick={handleNextGame}
            className="w-full bg-green-500 hover:bg-green-400 active:scale-[0.99] text-black font-semibold py-3 rounded-full transition-all"
          >
            Next Game (Keep Players)
          </button>
          <button
            onClick={handleEndOrLeave}
            className="w-full text-neutral-500 hover:text-neutral-300 text-sm py-2 transition-colors"
          >
            End Room
          </button>
        </div>
      ) : (
        <button
          onClick={handleEndOrLeave}
          className="w-full bg-green-500 hover:bg-green-400 active:scale-[0.99] text-black font-semibold py-3 rounded-full transition-all"
        >
          Leave
        </button>
      )}
    </div>
  );
}
