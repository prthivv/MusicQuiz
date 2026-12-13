import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { socket, connectSocket } from '../socket/socketClient';
import { GameState, MCQOption, LeaderboardEntry, PlaylistMeta, PublicPlayer } from '../types';
import {
  isSfxMuted,
  setSfxMuted,
  playCorrectSfx,
  playWrongSfx,
  playCountdownTickSfx,
  playCountdownGoSfx,
  playFanfareSfx,
} from '../utils/soundEffects';

const END_REASON_MESSAGES: Record<string, string> = {
  insufficient_previews: 'Game ended: no more tracks with audio previews.',
  host_left: 'The host ended the game.',
  host_ended: 'The host ended the game.',
  timeout: 'Game session timed out due to inactivity.',
};

const CONFETTI_COLORS = ['#ff3b9a', '#22d3ee', '#facc15', '#a855f7', '#fb7185', '#38bdf8'];

function ConfettiBurst({ triggerKey }: { triggerKey: number }) {
  if (triggerKey === 0) return null;
  const pieces = Array.from({ length: 24 }, (_, i) => {
    const left = 10 + ((i * 37) % 80);
    const delay = (i % 6) * 45;
    const color = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
    return { id: `${triggerKey}-${i}`, left, delay, color };
  });

  return (
    <div className="pointer-events-none fixed inset-x-0 top-16 z-50 overflow-hidden h-64">
      {pieces.map((p) => (
        <span
          key={p.id}
          className="absolute top-0 w-3 h-3 rounded-sm animate-confetti"
          style={{
            left: `${p.left}%`,
            backgroundColor: p.color,
            animationDelay: `${p.delay}ms`,
          }}
        />
      ))}
    </div>
  );
}

function AnimatedScore({ value }: { value: number }) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const start = prevRef.current;
    const end = value;
    if (start === end) return;

    const duration = 550;
    const startTime = performance.now();
    let rafId = 0;

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(start + (end - start) * eased));
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        prevRef.current = end;
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  return <span className="font-display tabular-nums">{display.toLocaleString()}</span>;
}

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
  const [sfxMutedState, setSfxMutedState] = useState(() => isSfxMuted());

  // Visual feedback states
  const [confettiKey, setConfettiKey] = useState(0);
  const [floatingPoints, setFloatingPoints] = useState<{ key: number; pts: number } | null>(null);
  const [wrongFlashKey, setWrongFlashKey] = useState(0);
  const [countdown321, setCountdown321] = useState<string | null>(null);
  const [countdownDoneForRound, setCountdownDoneForRound] = useState<number | null>(null);

  const gs = state.gameState;
  const hasGameState = Boolean(gs);

  const myPlayerScore: number = state.displayName
    ? (gs?.players.find((p) => p.displayName === state.displayName)?.score ??
      gs?.leaderboard.find((l) => l.displayName === state.displayName)?.score ??
      0)
    : 0;

  function handleToggleSfx() {
    const next = !sfxMutedState;
    setSfxMutedState(next);
    setSfxMuted(next);
  }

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

  // 3-2-1 countdown overlay when a new round starts (respects prefers-reduced-motion)
  useEffect(() => {
    if (gs?.phase !== 'round' || !gs.currentRound) {
      setCountdown321(null);
      setCountdownDoneForRound(null);
      return;
    }

    const roundNum = gs.currentRound;
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      setCountdown321(null);
      setCountdownDoneForRound(roundNum);
      return;
    }

    setCountdownDoneForRound(null);
    setCountdown321('3');
    playCountdownTickSfx();
    const t1 = setTimeout(() => {
      setCountdown321('2');
      playCountdownTickSfx();
    }, 380);
    const t2 = setTimeout(() => {
      setCountdown321('1');
      playCountdownTickSfx();
    }, 760);
    const t3 = setTimeout(() => {
      setCountdown321('GO!');
      playCountdownGoSfx();
    }, 1140);
    const t4 = setTimeout(() => {
      setCountdown321(null);
      setCountdownDoneForRound(roundNum);
    }, 1450);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      clearTimeout(t4);
    };
  }, [gs?.phase, gs?.currentRound]);

  // Trigger confetti + SFX on correct guess, shake + red flash + SFX on wrong guess
  const prevFeedbackRef = useRef({
    mcq: null as boolean | null,
    title: null as boolean | null,
    artist: null as boolean | null,
    points: 0,
  });

  useEffect(() => {
    if (!gs || gs.phase !== 'round') {
      prevFeedbackRef.current = { mcq: null, title: null, artist: null, points: 0 };
      return;
    }

    const prev = prevFeedbackRef.current;
    const newPoints = gs.myRoundPoints ?? 0;

    if (gs.myGuessCorrect === true && prev.mcq !== true) {
      playCorrectSfx();
      setConfettiKey((k) => k + 1);
      setFloatingPoints({ key: Date.now(), pts: newPoints });
    } else if (gs.myGuessCorrect === false && prev.mcq !== false) {
      playWrongSfx();
      setWrongFlashKey((k) => k + 1);
    }

    const titleJustCorrect = gs.titleCorrect === true && prev.title !== true;
    const artistJustCorrect = gs.artistCorrect === true && prev.artist !== true;
    const titleJustWrong = gs.titleCorrect === false && prev.title !== false;
    const artistJustWrong = gs.artistCorrect === false && prev.artist !== false;

    if (titleJustCorrect || artistJustCorrect) {
      playCorrectSfx();
      setConfettiKey((k) => k + 1);
      const delta = Math.max(0, newPoints - prev.points);
      setFloatingPoints({ key: Date.now(), pts: delta || newPoints });
    } else if (titleJustWrong || artistJustWrong) {
      playWrongSfx();
      setWrongFlashKey((k) => k + 1);
    }

    prevFeedbackRef.current = {
      mcq: gs.myGuessCorrect,
      title: gs.titleCorrect,
      artist: gs.artistCorrect,
      points: newPoints,
    };
  }, [gs?.phase, gs?.myGuessCorrect, gs?.titleCorrect, gs?.artistCorrect, gs?.myRoundPoints]);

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

  // Preload audio for the round (without playing until countdown finishes)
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
    } else {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      setAudioStatus('idle');
      setAudioTime(0);
      setAudioDuration(0);
    }
  }, [gs?.phase, gs?.currentRound, gs?.previewUrl]);

  // Start audio playback only after the 3-2-1 countdown finishes
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (
      gs?.phase !== 'round' ||
      !gs.previewUrl ||
      countdownDoneForRound !== gs.currentRound
    ) {
      return;
    }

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
  }, [gs?.phase, gs?.currentRound, gs?.previewUrl, countdownDoneForRound]);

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
  const canPlay = state.role === 'player' || isHostPlaying;

  return (
    <div className="min-h-screen px-4 py-6 relative overflow-x-hidden">
      {/* Confetti burst */}
      <ConfettiBurst triggerKey={confettiKey} />

      {/* Red flash overlay on wrong guess */}
      {wrongFlashKey > 0 && (
        <div
          key={wrongFlashKey}
          className="pointer-events-none fixed inset-0 bg-rose-600/45 z-40 animate-red-flash"
        />
      )}

      {/* Floating +points */}
      {floatingPoints && floatingPoints.pts > 0 && (
        <div
          key={floatingPoints.key}
          className="pointer-events-none fixed left-1/2 top-32 z-50 font-display text-3xl sm:text-4xl font-bold text-yellow-300 drop-shadow-[0_3px_0_rgba(180,83,9,0.9)] animate-float-points"
        >
          +{floatingPoints.pts} pts!
        </div>
      )}

      {/* 3-2-1 Countdown Overlay */}
      {countdown321 && (
        <div className="fixed inset-0 z-50 bg-[#120d2d]/85 backdrop-blur-sm flex items-center justify-center">
          <div
            key={countdown321}
            className="font-display text-7xl sm:text-8xl font-bold text-yellow-300 drop-shadow-[0_6px_0_rgba(255,59,154,0.8)] animate-pop-in"
          >
            {countdown321}
          </div>
        </div>
      )}

      {/* Toast notification */}
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 bg-indigo-900 border-2 border-cyan-400 text-white px-5 py-2.5 rounded-full shadow-lg z-50 text-sm font-display font-bold animate-pop-in">
          {toast}
        </div>
      )}

      {/* Audio element */}
      <audio ref={audioRef} preload="auto" />

      {/* Top Arcade HUD Bar */}
      {gs && gs.phase !== 'lobby' && (
        <div className="max-w-3xl mx-auto mb-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 bg-indigo-900/80 border-2 border-indigo-400/25 rounded-2xl px-3.5 py-1.5">
            <span className="text-pink-400 text-xs font-display font-bold uppercase">Room</span>
            <span className="font-display text-yellow-300 font-bold tracking-wider text-sm">
              {state.roomCode}
            </span>
          </div>

          {canPlay && (
            <div className="flex items-center gap-2 bg-indigo-900/80 border-2 border-yellow-400/40 rounded-2xl px-4 py-1.5">
              <span className="text-yellow-300 text-xs font-display font-bold uppercase">Score</span>
              <span className="text-white font-bold text-base">
                <AnimatedScore value={myPlayerScore} />
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={handleToggleSfx}
            className="arcade-btn-indigo px-3.5 py-1.5 text-xs"
            title={sfxMutedState ? 'Unmute Sound Effects' : 'Mute Sound Effects'}
          >
            {sfxMutedState ? '🔇 SFX Off' : '🔊 SFX On'}
          </button>
        </div>
      )}

      {!gs && (
        <div className="flex items-center justify-center h-64">
          <p className="text-cyan-300 font-display text-lg">Connecting...</p>
        </div>
      )}

      {gs?.phase === 'lobby' && (
        <LobbyWaiting players={gs.players} playlists={gs.playlists} />
      )}
      {gs?.phase === 'round' && (
        <div key={wrongFlashKey > 0 ? `shake-${wrongFlashKey}` : 'no-shake'} className={wrongFlashKey > 0 ? 'animate-shake' : ''}>
          <RoundView
            gs={gs}
            canPlay={canPlay}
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
        </div>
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
          myDisplayName={state.displayName}
          canPlay={canPlay}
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
    <div className="max-w-md mx-auto text-center pt-8 animate-fade-in space-y-5">
      <div>
        <div className="w-16 h-16 rounded-3xl bg-gradient-to-br from-pink-500 to-violet-600 border-b-4 border-pink-800 flex items-center justify-center text-3xl mx-auto mb-4 animate-bounce">
          🎵
        </div>
        <h2 className="font-display text-3xl font-bold tracking-tight text-white mb-1.5">
          Waiting for host...
        </h2>
        <p className="text-indigo-200/75 text-sm">Get ready to guess the tracks!</p>
      </div>

      {playlists.length > 0 && (
        <div className="arcade-card p-5 text-left animate-fade-in">
          <h3 className="font-display text-cyan-300 text-sm font-bold mb-3">
            Playlists in this Game ({playlists.length})
          </h3>
          <ul className="space-y-2">
            {playlists.map((pl) => (
              <li
                key={pl.id}
                className="flex items-center gap-3 bg-indigo-950/70 border border-indigo-400/20 rounded-2xl p-2.5"
              >
                {pl.imageUrl ? (
                  <img
                    src={pl.imageUrl}
                    alt={pl.name}
                    className="w-11 h-11 rounded-xl object-cover flex-shrink-0"
                  />
                ) : (
                  <div className="w-11 h-11 bg-indigo-800 rounded-xl flex items-center justify-center flex-shrink-0">
                    🎵
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-white text-sm font-semibold truncate">{pl.name}</p>
                  {pl.trackCount > 0 && (
                    <p className="text-indigo-300/80 text-xs">{pl.trackCount} tracks</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {players.length > 0 && (
        <div className="arcade-card p-5 text-left">
          <h3 className="font-display text-yellow-300 text-sm font-bold mb-3">
            Players ({players.length})
          </h3>
          <ul className="space-y-1.5">
            {players.map((p) => (
              <li
                key={p.displayName}
                className="flex items-center gap-2.5 text-white text-sm py-2 px-3 rounded-xl bg-indigo-950/70 border border-indigo-400/20"
              >
                <span className={`w-2.5 h-2.5 rounded-full ${p.connected ? 'bg-cyan-400' : 'bg-indigo-700'}`} />
                <span className="font-medium">{p.displayName}</span>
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
  const isLowTime = gs.remainingTime <= 5 && gs.remainingTime > 0;
  const ringColor =
    gs.remainingTime <= 5
      ? 'stroke-rose-500 text-rose-400'
      : gs.remainingTime <= 10
        ? 'stroke-yellow-400 text-yellow-300'
        : 'stroke-cyan-400 text-cyan-300';

  const questionProgress = gs.totalRounds > 0 ? Math.min(100, (gs.currentRound / gs.totalRounds) * 100) : 0;
  const audioProgress = audioDuration > 0 ? Math.min(100, (audioTime / audioDuration) * 100) : 0;
  const isPlaying = audioStatus === 'playing';

  return (
    <div className="max-w-lg mx-auto animate-fade-in">
      {/* Question Progress Bar */}
      <div className="mb-5">
        <div className="flex items-center justify-between text-xs font-display font-bold uppercase tracking-wider mb-1.5">
          <span className="text-pink-300">
            Question {gs.currentRound} of {gs.totalRounds}
          </span>
          <span className="text-cyan-300 tabular-nums">{Math.round(questionProgress)}%</span>
        </div>
        <div className="h-3 bg-indigo-950 border border-indigo-400/30 rounded-full overflow-hidden p-0.5">
          <div
            className="h-full rounded-full bg-gradient-to-r from-pink-500 via-yellow-400 to-cyan-400 transition-[width] duration-500 ease-out"
            style={{ width: `${questionProgress}%` }}
          />
        </div>
      </div>

      {/* Circular SVG countdown timer */}
      <div className="flex justify-center mb-5">
        <div className={`relative w-24 h-24 flex items-center justify-center ${isLowTime ? 'animate-pulse-urgent' : ''}`}>
          <svg className="w-24 h-24 -rotate-90" viewBox="0 0 96 96">
            <circle
              cx="48"
              cy="48"
              r={radius}
              fill="none"
              strokeWidth="6"
              className="stroke-indigo-900"
            />
            <circle
              cx="48"
              cy="48"
              r={radius}
              fill="none"
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              className={`${ringColor} transition-[stroke-dashoffset,stroke] duration-700 ease-linear`}
            />
          </svg>
          <span className={`absolute font-display text-3xl font-bold tabular-nums ${ringColor.split(' ')[1]}`}>
            {gs.remainingTime}
          </span>
        </div>
      </div>

      {/* Spinning Vinyl + Audio Player Bar */}
      <div className="arcade-card px-4 py-3.5 mb-6 overflow-hidden">
        <div className="flex items-center justify-between gap-3">
          {/* Spinning Vinyl */}
          <div className="flex items-center gap-2.5">
            <div
              className={`w-10 h-10 rounded-full bg-gradient-to-tr from-indigo-950 via-pink-500/40 to-cyan-400/40 border-2 border-pink-400/60 flex items-center justify-center flex-shrink-0 ${
                isPlaying ? 'animate-vinyl' : ''
              }`}
            >
              <div className="w-3.5 h-3.5 rounded-full bg-yellow-400 border-2 border-indigo-950" />
            </div>

            <button
              type="button"
              onClick={onTogglePlay}
              className={`px-3.5 py-1.5 text-xs font-display font-bold ${
                audioStatus === 'blocked'
                  ? 'arcade-btn-yellow animate-pulse'
                  : 'arcade-btn-indigo'
              }`}
            >
              {isPlaying
                ? '⏸ Pause'
                : audioStatus === 'blocked'
                  ? '🔊 Tap to Play'
                  : '▶ Play'}
            </button>
          </div>

          {/* Equalizer Visualizer + Time */}
          <div className="flex items-center justify-center gap-2 flex-1">
            {isPlaying && (
              <div className="flex items-end gap-0.5 h-4" aria-hidden="true">
                <span className="w-1 h-4 bg-pink-400 rounded-full animate-eq" style={{ animationDelay: '0ms' }} />
                <span className="w-1 h-4 bg-cyan-400 rounded-full animate-eq" style={{ animationDelay: '150ms' }} />
                <span className="w-1 h-4 bg-yellow-400 rounded-full animate-eq" style={{ animationDelay: '300ms' }} />
                <span className="w-1 h-4 bg-pink-400 rounded-full animate-eq" style={{ animationDelay: '120ms' }} />
              </div>
            )}
            <span className="text-xs text-indigo-200 tabular-nums font-medium">
              {audioStatus === 'loading' && 'Loading...'}
              {isPlaying && `${formatSec(audioTime)}${audioDuration ? ` / ${formatSec(audioDuration)}` : ''}`}
              {audioStatus === 'paused' && `Paused ${formatSec(audioTime)}`}
              {audioStatus === 'blocked' && 'Tap Play'}
              {audioStatus === 'error' && 'Clip error'}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleMute}
              className="text-indigo-200 hover:text-yellow-300 text-sm transition-colors"
              title={muted ? 'Unmute Clip' : 'Mute Clip'}
            >
              {muted || volume === 0 ? '🔇' : '🎵'}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              className="w-14 accent-pink-500"
              aria-label="Volume"
            />
          </div>
        </div>
        <div className="h-1.5 bg-indigo-950 rounded-full mt-3 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-pink-500 to-cyan-400 rounded-full transition-[width] duration-200 ease-linear"
            style={{ width: `${audioProgress}%` }}
          />
        </div>
      </div>

      {/* Host view or Player guess UI */}
      {!canPlay ? (
        <div className="arcade-card p-6 text-center space-y-1.5">
          <p className="font-display text-white text-lg font-bold">Round in progress!</p>
          <p className="text-indigo-200/75 text-sm">Players are listening and locking in their answers.</p>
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

  const titleStyle = gs.titleLocked
    ? gs.titleCorrect
      ? 'border-cyan-400 bg-cyan-400/15 text-cyan-100'
      : 'border-rose-500 bg-rose-500/20 text-rose-100'
    : 'border-indigo-400/30 bg-indigo-950/90 text-white focus:border-pink-400';

  const artistStyle = gs.artistLocked
    ? gs.artistCorrect
      ? 'border-cyan-400 bg-cyan-400/15 text-cyan-100'
      : 'border-rose-500 bg-rose-500/20 text-rose-100'
    : 'border-indigo-400/30 bg-indigo-950/90 text-white focus:border-cyan-400';

  return (
    <form onSubmit={handleSubmitAll} className="arcade-card p-6 space-y-4">
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="text-pink-300 text-xs font-display font-bold uppercase tracking-wider">
            Song Title
          </label>
          {gs.titleLocked && (
            <span
              className={`text-xs font-display font-bold animate-pop-in ${
                gs.titleCorrect ? 'text-cyan-300' : 'text-rose-300'
              }`}
            >
              {gs.titleCorrect ? '✓ Spot On!' : '✗ Missed'}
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
            className={`flex-1 border-2 rounded-2xl px-4 py-2.5 text-sm focus:outline-none transition-colors disabled:opacity-80 disabled:cursor-not-allowed ${titleStyle}`}
          />
          {!gs.titleLocked && (
            <button
              type="button"
              onClick={submitTitle}
              disabled={!canSubmitTitle}
              className="arcade-btn-pink px-4 py-2 text-xs disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            >
              Guess
            </button>
          )}
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="text-cyan-300 text-xs font-display font-bold uppercase tracking-wider">
            Artist
          </label>
          {gs.artistLocked && (
            <span
              className={`text-xs font-display font-bold animate-pop-in ${
                gs.artistCorrect ? 'text-cyan-300' : 'text-rose-300'
              }`}
            >
              {gs.artistCorrect ? '✓ Spot On!' : '✗ Missed'}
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
            className={`flex-1 border-2 rounded-2xl px-4 py-2.5 text-sm focus:outline-none transition-colors disabled:opacity-80 disabled:cursor-not-allowed ${artistStyle}`}
          />
          {!gs.artistLocked && (
            <button
              type="button"
              onClick={submitArtist}
              disabled={!canSubmitArtist}
              className="arcade-btn-cyan px-4 py-2 text-xs disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            >
              Guess
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="text-rose-300 text-sm font-medium">{error}</div>
      )}

      {gs.myRoundPoints !== null && gs.myRoundPoints > 0 && (
        <div className="text-center text-yellow-300 font-display text-base font-bold animate-pop-in">
          +{gs.myRoundPoints} pts earned so far!
        </div>
      )}

      {allLocked ? (
        <div className="text-center text-indigo-200/80 text-xs font-medium py-1">
          Both fields locked — waiting for round to end!
        </div>
      ) : (
        <button
          type="submit"
          disabled={timeUp || (!canSubmitTitle && !canSubmitArtist)}
          className="w-full arcade-btn-yellow py-3 text-base disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {timeUp
            ? "Time's up!"
            : canSubmitTitle && canSubmitArtist
              ? '⚡ Submit Both'
              : '⚡ Submit Guess'}
        </button>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// MCQOptions (Kahoot-style distinct chunky 3D colored buttons)
// ---------------------------------------------------------------------------
interface MCQOptionsProps {
  gs: NonNullable<ReturnType<typeof useAppContext>['state']['gameState']>;
  roomCode: string;
  error: string | null;
}

const KAHOOT_THEMES = [
  {
    shape: '▲',
    idle: 'bg-pink-500 hover:bg-pink-400 border-pink-700 text-white',
    badge: 'bg-pink-700/60 text-white',
  },
  {
    shape: '◆',
    idle: 'bg-cyan-400 hover:bg-cyan-300 border-cyan-600 text-indigo-950',
    badge: 'bg-cyan-600/35 text-indigo-950',
  },
  {
    shape: '●',
    idle: 'bg-yellow-400 hover:bg-yellow-300 border-amber-600 text-indigo-950',
    badge: 'bg-amber-600/30 text-indigo-950',
  },
  {
    shape: '■',
    idle: 'bg-violet-500 hover:bg-violet-400 border-violet-700 text-white',
    badge: 'bg-violet-700/60 text-white',
  },
];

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
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {(gs.options ?? []).map((opt: MCQOption, idx: number) => {
          const isSelected = selectedId === opt.id;
          const theme = KAHOOT_THEMES[idx % KAHOOT_THEMES.length];

          let btnStyle = theme.idle;
          if (gs.myGuessSubmitted) {
            if (isSelected && gs.myGuessCorrect === false) {
              btnStyle = 'bg-rose-600 border-rose-800 text-white ring-4 ring-rose-300/60';
            } else if (isSelected && gs.myGuessCorrect === true) {
              btnStyle = `${theme.idle} ring-4 ring-yellow-300`;
            } else {
              btnStyle = `${theme.idle} opacity-45`;
            }
          }

          return (
            <button
              key={opt.id}
              onClick={() => handleSelect(opt.id)}
              disabled={disabled}
              className={`w-full rounded-2xl px-4 py-4 text-left border-b-4 active:border-b-0 active:translate-y-1 transition-all flex items-center justify-between gap-2.5 shadow-md disabled:active:translate-y-0 disabled:cursor-not-allowed ${btnStyle}`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className={`w-8 h-8 rounded-xl flex items-center justify-center text-sm font-display font-bold flex-shrink-0 ${theme.badge}`}>
                  {theme.shape}
                </span>
                <p className="font-display font-bold text-base leading-snug line-clamp-2">{opt.title}</p>
              </div>
              {isSelected && gs.myGuessSubmitted && gs.myGuessCorrect === true && gs.myRoundPoints !== null && (
                <span className="bg-indigo-950 text-yellow-300 text-xs font-display font-bold px-2.5 py-1 rounded-full whitespace-nowrap animate-pop-in">
                  +{gs.myRoundPoints}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {error && (
        <div className="text-rose-300 text-sm text-center pt-1 font-medium">{error}</div>
      )}
      {gs.myGuessSubmitted && (
        <div
          className={`text-center font-display text-base font-bold py-2 animate-pop-in ${
            gs.myGuessCorrect === false ? 'text-rose-300' : 'text-yellow-300'
          }`}
        >
          {gs.myGuessCorrect === false
            ? '✗ Wrong answer! Hang tight...'
            : gs.myGuessCorrect === true
              ? '★ Nailed it!'
              : '✓ Locked in!'}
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

const BAR_COLORS = ['bg-yellow-400', 'bg-cyan-400', 'bg-pink-500'];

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
      <h2 className="font-display text-3xl font-bold tracking-tight text-white text-center mb-5">
        Round {gs.currentRound} <span className="text-yellow-400">Results</span>
      </h2>

      {/* Correct answer */}
      {gs.correctAnswer && (
        <div className="arcade-card border-cyan-400/50 p-5 mb-6 text-center max-w-lg mx-auto animate-pop-in">
          {gs.correctAnswer.imageUrl && (
            <img
              src={gs.correctAnswer.imageUrl}
              alt={gs.correctAnswer.title}
              className="w-24 h-24 rounded-2xl object-cover mx-auto mb-3 shadow-lg border-2 border-yellow-400/60"
            />
          )}
          <p className="text-cyan-300 text-xs font-display font-bold uppercase tracking-widest mb-1">
            Correct Answer
          </p>
          <p className="font-display text-white text-2xl font-bold">{gs.correctAnswer.title}</p>
          <p className="text-pink-300 text-sm font-medium mt-0.5">{gs.correctAnswer.artist}</p>
        </div>
      )}

      {/* Top 3 Animated Bar Graph + Side Leaderboard */}
      {gs.leaderboard.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 mb-6">
          {/* Animated Top 3 Bar Graph */}
          <div className="arcade-card p-5 flex flex-col justify-between">
            <h3 className="font-display text-yellow-300 text-base font-bold mb-4">Top 3 Progress</h3>
            <div className="flex items-end justify-around gap-4 h-44 pt-5 pb-2 border-b-2 border-indigo-400/20">
              {top3.map((entry, idx) => {
                const roundPts = gs.roundScores[entry.displayName] ?? 0;
                const prevScore = Math.max(0, entry.score - roundPts);
                const prevPct = Math.round((prevScore / maxScore) * 100);
                const currPct = Math.round((entry.score / maxScore) * 100);
                const targetPct = animated ? currPct : prevPct;
                const displayScore = animated ? entry.score : prevScore;

                return (
                  <div key={entry.displayName} className="flex-1 flex flex-col items-center h-full justify-end">
                    <div className="text-xs font-display font-bold text-cyan-300 mb-0.5 h-4 tabular-nums">
                      {roundPts > 0 ? `+${roundPts}` : ''}
                    </div>
                    <div className="font-display text-xs font-bold text-white mb-1.5 tabular-nums">{displayScore}</div>
                    <div className="w-full max-w-[3.25rem] h-full flex items-end bg-indigo-950/80 rounded-t-2xl overflow-hidden border border-indigo-400/20">
                      <div
                        className={`w-full ${BAR_COLORS[idx % BAR_COLORS.length]} rounded-t-xl transition-all duration-700 ease-out`}
                        style={{ height: `${Math.max(targetPct, entry.score > 0 ? 8 : 3)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex justify-around gap-4 pt-2.5">
              {top3.map((entry) => (
                <div key={entry.displayName} className="flex-1 text-center min-w-0">
                  <p className="text-pink-300 text-[11px] font-display font-bold">#{entry.rank}</p>
                  <p className="text-white text-xs font-semibold truncate">{entry.displayName}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Side Leaderboard */}
          <div className="arcade-card p-5">
            <h3 className="font-display text-cyan-300 text-base font-bold mb-3">Leaderboard</h3>
            <ul className="space-y-1.5">
              {gs.leaderboard.map((entry: LeaderboardEntry) => {
                const roundPts = gs.roundScores[entry.displayName] ?? 0;
                const answerSec = gs.roundTimes[entry.displayName];
                const isMe = myDisplayName && entry.displayName === myDisplayName;
                return (
                  <li
                    key={entry.displayName}
                    className={`flex items-center gap-2.5 text-sm py-2 px-3 rounded-2xl ${
                      isMe
                        ? 'bg-pink-500/20 border-2 border-pink-400/60 text-white'
                        : 'bg-indigo-950/60 border border-indigo-400/15 text-indigo-100'
                    }`}
                  >
                    <span className="font-display text-yellow-300 w-5 text-right tabular-nums text-xs font-bold">
                      {entry.rank}.
                    </span>
                    <span className="flex-1 truncate font-semibold">{entry.displayName}</span>
                    {answerSec !== undefined && answerSec !== null && (
                      <span className="text-xs text-cyan-300 tabular-nums font-medium">{answerSec.toFixed(1)}s</span>
                    )}
                    {roundPts > 0 && (
                      <span className="text-xs text-yellow-300 font-display font-bold tabular-nums">+{roundPts}</span>
                    )}
                    <span className="font-display text-white font-bold tabular-nums">{entry.score}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      <div className="max-w-md mx-auto">
        <div className="text-center text-cyan-300 text-xs font-display font-bold uppercase tracking-wider mb-3 tabular-nums">
          {isLastRound
            ? `Showing final results in ${countdown}s...`
            : `Next song in ${countdown}s...`}
        </div>

        {role === 'host' && (
          <button
            onClick={isLastRound ? handleViewFinal : handleNext}
            className="w-full arcade-btn-indigo py-2.5 text-sm"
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
function getRankTitle(accuracyPct: number): { title: string; badge: string } {
  if (accuracyPct >= 90) return { title: 'Platinum DJ', badge: '👑' };
  if (accuracyPct >= 70) return { title: 'Beat Master', badge: '⚡' };
  if (accuracyPct >= 50) return { title: 'Groove Guru', badge: '🎧' };
  return { title: 'Rhythm Rookie', badge: '🎵' };
}

interface FinalResultsViewProps {
  gs: NonNullable<ReturnType<typeof useAppContext>['state']['gameState']>;
  role: 'host' | 'player' | null;
  roomCode: string;
  hostToken: string | null;
  myDisplayName: string | null;
  canPlay: boolean;
}

function FinalResultsView({ gs, role, roomCode, hostToken, myDisplayName, canPlay }: FinalResultsViewProps) {
  const { dispatch } = useAppContext();
  const navigate = useNavigate();
  const [highScoreInfo, setHighScoreInfo] = useState<{ best: number; isNew: boolean }>({ best: 0, isNew: false });

  const myScore: number = myDisplayName
    ? (gs.leaderboard.find((e) => e.displayName === myDisplayName)?.score ?? 0)
    : 0;
  const totalRounds = Math.max(1, gs.totalRounds || 1);
  const accuracyPct = Math.min(100, Math.round((gs.correctRounds / totalRounds) * 100));
  const rankInfo = getRankTitle(accuracyPct);

  useEffect(() => {
    playFanfareSfx();
  }, []);

  useEffect(() => {
    if (!canPlay) return;
    try {
      const prevBest = Number(localStorage.getItem('musicQuizHighScore') || '0') || 0;
      if (myScore > prevBest) {
        localStorage.setItem('musicQuizHighScore', String(myScore));
        setHighScoreInfo({ best: myScore, isNew: true });
      } else {
        setHighScoreInfo({ best: prevBest, isNew: false });
      }
    } catch {
      setHighScoreInfo({ best: myScore, isNew: false });
    }
  }, [canPlay, myScore]);

  function handleNextGame() {
    dispatch({ type: 'SET_GAME_RESET', players: gs.players });
    socket.emit('RESET_FOR_NEXT_GAME', { roomCode, hostToken });
    navigate('/host/lobby');
  }

  function handleEndOrLeave() {
    if (role === 'host') {
      socket.emit('END_SESSION', { roomCode, hostToken });
      dispatch({ type: 'RESET_SESSION' });
      navigate('/');
    } else {
      socket.emit('LEAVE_SESSION', { roomCode });
      dispatch({ type: 'RESET_SESSION' });
      navigate('/');
    }
  }

  return (
    <div className="max-w-lg mx-auto text-center animate-fade-in">
      <div className="text-5xl mb-2">🏆</div>
      <h2 className="font-display text-4xl font-bold tracking-tight text-white mb-2">
        Final <span className="text-yellow-400">Results</span>
      </h2>

      {gs.winners.length > 0 && (
        <p className="text-cyan-300 font-display text-base font-bold mb-5">
          Winner{gs.winners.length > 1 ? 's' : ''}: {gs.winners.join(', ')}
        </p>
      )}

      {/* Personal Rank, Accuracy & High Score Card */}
      {canPlay && (
        <div className="arcade-card border-pink-400/40 p-5 mb-5 animate-pop-in">
          <div className="flex items-center justify-center gap-2 mb-3">
            <span className="text-2xl">{rankInfo.badge}</span>
            <span className="font-display text-xl font-bold text-yellow-300">{rankInfo.title}</span>
            {highScoreInfo.isNew && (
              <span className="bg-pink-500 text-white text-[11px] font-display font-bold px-2.5 py-0.5 rounded-full">
                NEW HIGH SCORE!
              </span>
            )}
          </div>
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="bg-indigo-950/80 rounded-2xl p-2.5 border border-indigo-400/20">
              <p className="text-[11px] text-indigo-300 uppercase font-semibold">Score</p>
              <p className="font-display text-lg font-bold text-white tabular-nums">{myScore.toLocaleString()}</p>
            </div>
            <div className="bg-indigo-950/80 rounded-2xl p-2.5 border border-indigo-400/20">
              <p className="text-[11px] text-indigo-300 uppercase font-semibold">Accuracy</p>
              <p className="font-display text-lg font-bold text-cyan-300 tabular-nums">
                {accuracyPct}%
              </p>
            </div>
            <div className="bg-indigo-950/80 rounded-2xl p-2.5 border border-indigo-400/20">
              <p className="text-[11px] text-indigo-300 uppercase font-semibold">Best</p>
              <p className="font-display text-lg font-bold text-yellow-300 tabular-nums">
                {highScoreInfo.best.toLocaleString()}
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="arcade-card p-5 mb-6 text-left">
        <h3 className="font-display text-cyan-300 text-base font-bold mb-3">Final Leaderboard</h3>
        <ul className="space-y-2">
          {gs.leaderboard.map((entry: LeaderboardEntry) => {
            const isWinner = gs.winners.includes(entry.displayName);
            return (
              <li
                key={entry.displayName}
                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-sm ${
                  isWinner
                    ? 'bg-yellow-400/15 border-2 border-yellow-400/60 text-yellow-100'
                    : 'bg-indigo-950/60 border border-indigo-400/15 text-indigo-100'
                }`}
              >
                <span className="font-display text-pink-300 w-5 text-right tabular-nums text-xs font-bold">
                  {entry.rank}.
                </span>
                <span className="flex-1 font-semibold">
                  {entry.displayName} {isWinner && '🏆'}
                </span>
                <span className={`font-display font-bold tabular-nums ${isWinner ? 'text-yellow-300' : 'text-cyan-300'}`}>
                  {entry.score}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      {role === 'host' ? (
        <div className="space-y-3">
          <button
            onClick={handleNextGame}
            className="w-full arcade-btn-pink py-3.5 text-lg"
          >
            🔁 Next Game (Keep Players)
          </button>
          <button
            onClick={handleEndOrLeave}
            className="w-full text-indigo-300/70 hover:text-rose-300 text-sm py-2 font-medium transition-colors"
          >
            End Room
          </button>
        </div>
      ) : (
        <button
          onClick={handleEndOrLeave}
          className="w-full arcade-btn-cyan py-3.5 text-lg"
        >
          Leave Party
        </button>
      )}
    </div>
  );
}
