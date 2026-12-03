import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AppProvider, useAppContext } from './context/AppContext';
import { socket } from './socket/socketClient';
import { LeaderboardEntry, MCQOption, PlaylistMeta, PublicPlayer, RoundScores, RoundTimes, SessionConfig, TrackInfo } from './types';
import LandingPage from './pages/LandingPage';
import SpotifyCallback from './pages/SpotifyCallback';
import PlaylistSelectPage from './pages/PlaylistSelectPage';
import ConfigurePage from './pages/ConfigurePage';
import LobbyPage from './pages/LobbyPage';
import JoinPage from './pages/JoinPage';
import GamePage from './pages/GamePage';

function SocketSync() {
  const { dispatch } = useAppContext();

  useEffect(() => {
    function onLobbyUpdated({ players }: { players: PublicPlayer[] }) {
      dispatch({ type: 'UPDATE_PLAYERS', players });
    }

    function onPlaylistsUpdated({ playlists }: { playlists: PlaylistMeta[] }) {
      dispatch({ type: 'UPDATE_PLAYLISTS', playlists });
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
      previewUrl: string | null;
      remainingTime: number;
      options: MCQOption[] | null;
    }) {
      dispatch({
        type: 'SET_ROUND_STARTED',
        roundNumber,
        previewUrl,
        remainingTime,
        options: options ?? null,
      });
    }

    function onTimerTick({ remainingTime }: { remainingTime: number }) {
      dispatch({ type: 'UPDATE_TIMER', remainingTime });
    }

    function onRoundEnded({
      correctAnswer,
      roundScores,
      roundTimes,
      leaderboard,
      autoAdvanceSeconds,
    }: {
      correctAnswer: TrackInfo;
      roundScores: RoundScores;
      roundTimes?: RoundTimes;
      leaderboard: LeaderboardEntry[];
      autoAdvanceSeconds?: number;
    }) {
      dispatch({ type: 'SET_ROUND_ENDED', correctAnswer, roundScores, roundTimes, leaderboard, autoAdvanceSeconds });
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

    function onGuessAccepted(payload?: {
      isCorrect?: boolean | null;
      pointsAwarded?: number | null;
      titleLocked?: boolean;
      artistLocked?: boolean;
      titleCorrect?: boolean | null;
      artistCorrect?: boolean | null;
    }) {
      dispatch({
        type: 'SET_GUESS_SUBMITTED',
        isCorrect: payload?.isCorrect ?? null,
        pointsAwarded: payload?.pointsAwarded ?? null,
        titleLocked: payload?.titleLocked,
        artistLocked: payload?.artistLocked,
        titleCorrect: payload?.titleCorrect ?? null,
        artistCorrect: payload?.artistCorrect ?? null,
      });
    }

    function onGameReset({
      players,
      playlists,
      config,
    }: {
      players: PublicPlayer[];
      playlists?: PlaylistMeta[];
      config?: SessionConfig;
    }) {
      dispatch({ type: 'SET_GAME_RESET', players });
      if (playlists) {
        dispatch({ type: 'UPDATE_PLAYLISTS', playlists });
      }
      if (config) {
        dispatch({ type: 'UPDATE_CONFIG', config });
      }
    }

    function onConfigUpdated({ config }: { config: SessionConfig }) {
      dispatch({ type: 'UPDATE_CONFIG', config });
    }

    function onSessionEnded({ reason }: { reason?: string }) {
      dispatch({ type: 'SET_SESSION_ENDED', reason: reason ?? 'ended' });
    }

    socket.on('LOBBY_UPDATED', onLobbyUpdated);
    socket.on('PLAYLISTS_UPDATED', onPlaylistsUpdated);
    socket.on('GAME_STARTED', onGameStarted);
    socket.on('ROUND_STARTED', onRoundStarted);
    socket.on('TIMER_TICK', onTimerTick);
    socket.on('ROUND_ENDED', onRoundEnded);
    socket.on('FINAL_RESULTS', onFinalResults);
    socket.on('GUESS_ACCEPTED', onGuessAccepted);
    socket.on('GAME_RESET', onGameReset);
    socket.on('CONFIG_UPDATED', onConfigUpdated);
    socket.on('SESSION_ENDED', onSessionEnded);

    return () => {
      socket.off('LOBBY_UPDATED', onLobbyUpdated);
      socket.off('PLAYLISTS_UPDATED', onPlaylistsUpdated);
      socket.off('GAME_STARTED', onGameStarted);
      socket.off('ROUND_STARTED', onRoundStarted);
      socket.off('TIMER_TICK', onTimerTick);
      socket.off('ROUND_ENDED', onRoundEnded);
      socket.off('FINAL_RESULTS', onFinalResults);
      socket.off('GUESS_ACCEPTED', onGuessAccepted);
      socket.off('GAME_RESET', onGameReset);
      socket.off('CONFIG_UPDATED', onConfigUpdated);
      socket.off('SESSION_ENDED', onSessionEnded);
    };
  }, [dispatch]);

  return null;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/callback" element={<SpotifyCallback />} />
      <Route path="/host/playlists" element={<PlaylistSelectPage />} />
      <Route path="/host/configure" element={<ConfigurePage />} />
      <Route path="/host/lobby" element={<LobbyPage />} />
      <Route path="/join" element={<JoinPage />} />
      <Route path="/game" element={<GamePage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AppProvider>
      <SocketSync />
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AppProvider>
  );
}
