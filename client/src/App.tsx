import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AppProvider, useAppContext } from './context/AppContext';
import LandingPage from './pages/LandingPage';
import SpotifyCallback from './pages/SpotifyCallback';
import PlaylistSelectPage from './pages/PlaylistSelectPage';
import ConfigurePage from './pages/ConfigurePage';
import LobbyPage from './pages/LobbyPage';
import JoinPage from './pages/JoinPage';
import GamePage from './pages/GamePage';
import ResultsPage from './pages/ResultsPage';

function HostRoute({ children }: { children: React.ReactNode }) {
  const { state } = useAppContext();
  if (!state.spotifyToken) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/callback" element={<SpotifyCallback />} />
      <Route path="/host/playlists" element={<HostRoute><PlaylistSelectPage /></HostRoute>} />
      <Route path="/host/configure" element={<HostRoute><ConfigurePage /></HostRoute>} />
      <Route path="/host/lobby" element={<HostRoute><LobbyPage /></HostRoute>} />
      <Route path="/join" element={<JoinPage />} />
      <Route path="/game" element={<GamePage />} />
      <Route path="/results" element={<ResultsPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AppProvider>
  );
}
