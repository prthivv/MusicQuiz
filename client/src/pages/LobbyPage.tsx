import { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { socket, connectSocket } from '../socket/socketClient';
import { GameMode, PlaylistMeta } from '../types';
import { extractPlaylistId } from './PlaylistSelectPage';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';

interface LoadedTrack {
  id: string;
  title: string;
  artist: string;
  previewUrl: string | null;
  imageUrl?: string | null;
}

interface AddedPlaylist {
  playlist: PlaylistMeta;
  tracks: LoadedTrack[];
}

function getStorageKey(roomCode: string | null): string {
  return `roomPlaylists_${roomCode ?? 'default'}`;
}

function loadSavedPlaylists(roomCode: string | null): AddedPlaylist[] {
  try {
    const raw = sessionStorage.getItem(getStorageKey(roomCode));
    return raw ? (JSON.parse(raw) as AddedPlaylist[]) : [];
  } catch {
    return [];
  }
}

function mergeUniqueTracks(entries: AddedPlaylist[]): LoadedTrack[] {
  const seen = new Set<string>();
  const combined: LoadedTrack[] = [];
  for (const entry of entries) {
    for (const t of entry.tracks) {
      if (!seen.has(t.id)) {
        seen.add(t.id);
        combined.push(t);
      }
    }
  }
  return combined;
}

export default function LobbyPage() {
  const { state, dispatch } = useAppContext();
  const navigate = useNavigate();

  // Room & player join state
  const [startError, setStartError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [hostPlayerName, setHostPlayerName] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joiningAsPlayer, setJoiningAsPlayer] = useState(false);

  // Playlist builder state (persisted per roomCode so Next Game keeps them)
  const [addedPlaylists, setAddedPlaylists] = useState<AddedPlaylist[]>(() =>
    loadSavedPlaylists(state.roomCode)
  );
  const [input, setInput] = useState('');
  const [loadingPlaylist, setLoadingPlaylist] = useState(false);
  const [playlistError, setPlaylistError] = useState<string | null>(null);

  // User Spotify playlists (if logged in)
  const [userPlaylists, setUserPlaylists] = useState<PlaylistMeta[]>([]);
  const [loadingUserPlaylists, setLoadingUserPlaylists] = useState(false);

  // Config state (preserved across Next Game)
  const combinedTracks = mergeUniqueTracks(addedPlaylists);
  const maxRounds = Math.max(1, combinedTracks.length);
  const [rounds, setRounds] = useState<number>(() =>
    state.gameState?.totalRounds || Math.min(10, maxRounds)
  );
  const [timeLimit, setTimeLimit] = useState<number>(() =>
    state.gameState?.roundTimeLimit || 30
  );
  const [mode, setMode] = useState<GameMode>(() =>
    state.gameState?.mode || 'free_text'
  );
  const didInitTracksRef = useRef(combinedTracks.length > 0);

  const players = state.gameState?.players ?? [];
  const hostIsPlaying = Boolean(
    state.displayName &&
      state.displayName !== 'Host' &&
      players.some((p) => p.displayName === state.displayName)
  );

  // Save added playlists to sessionStorage whenever they change
  useEffect(() => {
    if (!state.roomCode) return;
    try {
      sessionStorage.setItem(getStorageKey(state.roomCode), JSON.stringify(addedPlaylists));
    } catch { /* ignore */ }
  }, [addedPlaylists, state.roomCode]);

  // Sync playlists + config to server whenever they change (debounced to avoid spamming server)
  useEffect(() => {
    if (!state.roomCode || !state.hostToken) return;

    const validRounds = Math.min(maxRounds, Math.max(1, Math.floor(rounds) || 1));
    const validTime = Math.min(60, Math.max(5, Math.floor(timeLimit) || 30));

    dispatch({
      type: 'UPDATE_CONFIG',
      config: { totalRounds: validRounds, timeLimit: validTime, mode },
    });

    const timer = setTimeout(() => {
      fetch(`${API_BASE_URL}/api/sessions/${state.roomCode}/setup`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostToken: state.hostToken,
          playlists: addedPlaylists.map((a) => a.playlist),
          tracks: combinedTracks,
          config: { totalRounds: validRounds, timeLimit: validTime, mode },
        }),
      }).catch(() => { /* ignore transient network errors */ });
    }, 300);

    return () => clearTimeout(timer);
  }, [state.roomCode, state.hostToken, addedPlaylists, combinedTracks.length, rounds, timeLimit, mode, maxRounds, dispatch]);

  // Socket connection & host join
  useEffect(() => {
    if (!state.roomCode || state.role !== 'host') {
      navigate('/', { replace: true });
      return;
    }

    connectSocket();

    function joinAsHost() {
      socket.emit('HOST_JOIN', {
        roomCode: state.roomCode,
        hostToken: state.hostToken,
      });
    }

    if (socket.connected) {
      joinAsHost();
    }

    function onSessionJoined({
      displayName,
      players: joinedPlayers,
    }: {
      displayName?: string;
      players?: Array<{ displayName: string; score: number; connected: boolean }>;
    }) {
      if (Array.isArray(joinedPlayers)) {
        dispatch({ type: 'UPDATE_PLAYERS', players: joinedPlayers });
      }
      if (displayName && displayName !== 'Host' && state.roomCode) {
        setJoiningAsPlayer(false);
        setJoinError(null);
        dispatch({
          type: 'SET_ROOM',
          roomCode: state.roomCode,
          role: 'host',
          displayName,
          hostToken: state.hostToken,
        });
      }
    }

    function onError({ code, message }: { code: string; message: string }) {
      setJoiningAsPlayer(false);
      if (code === 'INSUFFICIENT_PLAYERS') {
        setStartError('Need at least one player to start the game.');
      } else if (code === 'NAME_TAKEN' || code === 'INVALID_INPUT') {
        if (message.toLowerCase().includes('track')) {
          setStartError(message);
        } else {
          setJoinError(message || 'Could not join as player.');
        }
      } else if (code === 'ROOM_NOT_FOUND') {
        dispatch({ type: 'RESET_SESSION' });
        navigate('/', { replace: true });
      } else {
        setStartError(message || 'An error occurred.');
      }
    }

    socket.on('connect', joinAsHost);
    socket.on('SESSION_JOINED', onSessionJoined);
    socket.on('ERROR', onError);

    return () => {
      socket.off('connect', joinAsHost);
      socket.off('SESSION_JOINED', onSessionJoined);
      socket.off('ERROR', onError);
    };
  }, [state.roomCode, state.role, state.hostToken, dispatch, navigate]);

  useEffect(() => {
    if (state.gameState?.phase === 'round') {
      navigate('/game');
    }
  }, [state.gameState?.phase, navigate]);

  useEffect(() => {
    if (state.sessionEndedReason) {
      dispatch({ type: 'RESET_SESSION' });
      navigate('/', { replace: true });
    }
  }, [state.sessionEndedReason, dispatch, navigate]);

  // Fetch user's Spotify playlists if logged in
  const fetchWithAuthRefresh = useCallback(
    async (url: string) => {
      if (!state.spotifyToken) return null;
      let res = await fetch(url, {
        headers: { Authorization: `Bearer ${state.spotifyToken}` },
      });
      if (res.status === 401 && state.refreshToken) {
        const refreshRes = await fetch(`${API_BASE_URL}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: state.refreshToken }),
        });
        if (refreshRes.ok) {
          const refreshed = (await refreshRes.json()) as { accessToken: string; expiresAt: number };
          dispatch({
            type: 'SET_AUTH',
            token: refreshed.accessToken,
            refreshToken: state.refreshToken,
            expiresAt: refreshed.expiresAt,
          });
          res = await fetch(url, {
            headers: { Authorization: `Bearer ${refreshed.accessToken}` },
          });
        } else {
          dispatch({ type: 'CLEAR_AUTH' });
          return null;
        }
      }
      return res;
    },
    [state.spotifyToken, state.refreshToken, dispatch]
  );

  useEffect(() => {
    if (!state.spotifyToken) return;
    setLoadingUserPlaylists(true);
    fetchWithAuthRefresh(`${API_BASE_URL}/api/playlists`)
      .then((res) => (res && res.ok ? res.json() : null))
      .then((data: { playlists?: PlaylistMeta[] } | null) => {
        if (data?.playlists) setUserPlaylists(data.playlists);
      })
      .catch(() => {})
      .finally(() => setLoadingUserPlaylists(false));
  }, [state.spotifyToken, fetchWithAuthRefresh]);

  function addLoadedPlaylist(playlist: PlaylistMeta, tracks: LoadedTrack[]) {
    setAddedPlaylists((prev) => {
      if (prev.some((p) => p.playlist.id === playlist.id)) {
        setPlaylistError(`"${playlist.name}" is already added.`);
        return prev;
      }
      const next = [...prev, { playlist, tracks }];
      const nextTracks = mergeUniqueTracks(next);
      if (!didInitTracksRef.current) {
        didInitTracksRef.current = true;
        setRounds(Math.min(10, nextTracks.length));
      } else if (rounds > nextTracks.length) {
        setRounds(nextTracks.length);
      }
      return next;
    });
  }

  async function handleLookup() {
    setPlaylistError(null);
    const id = extractPlaylistId(input);
    if (!id) {
      setPlaylistError('Paste a Spotify playlist link (e.g. https://open.spotify.com/playlist/...)');
      return;
    }
    if (addedPlaylists.some((p) => p.playlist.id === id)) {
      setPlaylistError('This playlist is already added.');
      return;
    }

    setLoadingPlaylist(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/public/playlist/${id}`);
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setPlaylistError((data.message as string) ?? 'Could not load playlist. Make sure it is public.');
        setLoadingPlaylist(false);
        return;
      }
      const playlist = data.playlist as PlaylistMeta;
      const tracks = data.tracks as LoadedTrack[];
      if (!playlist || !tracks) {
        setPlaylistError('Unexpected response from server.');
        setLoadingPlaylist(false);
        return;
      }
      addLoadedPlaylist(playlist, tracks);
      setInput('');
    } catch {
      setPlaylistError('Network error. Check your connection and try again.');
    }
    setLoadingPlaylist(false);
  }

  async function handleSelectUserPlaylist(pl: PlaylistMeta) {
    if (addedPlaylists.some((p) => p.playlist.id === pl.id)) return;
    setLoadingPlaylist(true);
    setPlaylistError(null);
    try {
      const res = await fetchWithAuthRefresh(`${API_BASE_URL}/api/playlists/${pl.id}/tracks`);
      if (!res || !res.ok) throw new Error('Failed to load playlist tracks.');
      const data = (await res.json()) as { tracks: LoadedTrack[] };
      addLoadedPlaylist(pl, data.tracks ?? []);
    } catch (err: unknown) {
      setPlaylistError(err instanceof Error ? err.message : 'Could not load playlist tracks.');
    } finally {
      setLoadingPlaylist(false);
    }
  }

  function handleRemovePlaylist(id: string) {
    setAddedPlaylists((prev) => {
      const next = prev.filter((p) => p.playlist.id !== id);
      const nextCount = mergeUniqueTracks(next).length;
      if (nextCount > 0 && rounds > nextCount) {
        setRounds(nextCount);
      }
      return next;
    });
    setPlaylistError(null);
  }

  function handleJoinAsPlayer(e: React.FormEvent) {
    e.preventDefault();
    setJoinError(null);
    const trimmed = hostPlayerName.trim();
    if (!trimmed || trimmed.length > 20) {
      setJoinError('Display name must be 1–20 characters.');
      return;
    }
    setJoiningAsPlayer(true);
    socket.emit('JOIN_SESSION', {
      roomCode: state.roomCode,
      displayName: trimmed,
    });
  }

  function handleStartGame() {
    setStartError(null);
    if (combinedTracks.length < 4) {
      setStartError('Add at least 4 tracks before starting the game.');
      return;
    }
    socket.emit('START_GAME', {
      roomCode: state.roomCode,
      hostToken: state.hostToken,
    });
  }

  function handleCancelGame() {
    if (state.roomCode) {
      try {
        sessionStorage.removeItem(getStorageKey(state.roomCode));
      } catch { /* ignore */ }
    }
    socket.emit('END_SESSION', {
      roomCode: state.roomCode,
      hostToken: state.hostToken,
    });
    dispatch({ type: 'RESET_SESSION' });
    navigate('/');
  }

  function handleCopyCode() {
    if (state.roomCode) {
      navigator.clipboard.writeText(state.roomCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  const canStart = players.length > 0 && combinedTracks.length >= 4;

  return (
    <div className="min-h-screen px-4 py-8">
      <div className="max-w-5xl mx-auto animate-fade-in">
        <div className="mb-6">
          <h1 className="font-display text-3xl font-bold tracking-tight text-white">
            Party <span className="text-pink-400">Lobby</span>
          </h1>
          <p className="text-indigo-200/75 text-sm mt-1">
            Share the room code so players can join while you mix playlists and configure rounds
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left column: Playlists + Settings */}
          <div className="lg:col-span-7 space-y-5">
            {/* Add Playlists */}
            <div className="arcade-card p-5 space-y-4">
              <div>
                <h2 className="font-display text-cyan-300 text-base font-bold mb-2">
                  {addedPlaylists.length > 0 ? '➕ Add Another Spotify Playlist' : '🎵 Add Spotify Playlists'}
                </h2>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={input}
                    onChange={(e) => { setInput(e.target.value); setPlaylistError(null); }}
                    onKeyDown={(e) => e.key === 'Enter' && !loadingPlaylist && input.trim() && handleLookup()}
                    placeholder="https://open.spotify.com/playlist/..."
                    className="flex-1 bg-indigo-950/90 border-2 border-indigo-400/30 text-white rounded-2xl px-4 py-2.5 text-sm focus:outline-none focus:border-cyan-400 transition-colors placeholder:text-indigo-400/60"
                  />
                  <button
                    type="button"
                    onClick={handleLookup}
                    disabled={loadingPlaylist || !input.trim()}
                    className="arcade-btn-cyan px-4 py-2.5 text-sm disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    {loadingPlaylist ? 'Adding...' : '+ Add'}
                  </button>
                </div>
              </div>

              {playlistError && (
                <div className="bg-rose-500/20 border-2 border-rose-400 text-rose-100 rounded-2xl px-4 py-2.5 text-sm animate-pop-in">
                  {playlistError}
                </div>
              )}

              {addedPlaylists.length > 0 ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs uppercase tracking-wider">
                    <span className="text-indigo-300 font-semibold">
                      Added Playlists ({addedPlaylists.length})
                    </span>
                    <span className="text-yellow-300 font-display font-bold tabular-nums">
                      {combinedTracks.length} unique tracks
                    </span>
                  </div>
                  <ul className="space-y-2">
                    {addedPlaylists.map(({ playlist, tracks }) => (
                      <li
                        key={playlist.id}
                        className="flex items-center gap-3 bg-indigo-950/70 border border-indigo-400/20 rounded-2xl p-2.5 animate-fade-in"
                      >
                        {playlist.imageUrl ? (
                          <img
                            src={playlist.imageUrl}
                            alt={playlist.name}
                            className="w-11 h-11 rounded-xl object-cover flex-shrink-0 border border-white/10"
                          />
                        ) : (
                          <div className="w-11 h-11 bg-indigo-800 rounded-xl flex items-center justify-center flex-shrink-0">
                            🎵
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-white text-sm font-semibold truncate">{playlist.name}</p>
                          <p className="text-cyan-300/80 text-xs">{tracks.length} tracks</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemovePlaylist(playlist.id)}
                          className="text-indigo-400 hover:text-rose-400 px-2 py-1 text-sm font-bold transition-colors"
                          title="Remove playlist"
                        >
                          ✕
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-indigo-300/70 text-xs">
                  Paste any public Spotify playlist URL to start adding songs.
                </p>
              )}

              {/* Logged-in user's Spotify playlists */}
              {state.spotifyToken && !loadingUserPlaylists && userPlaylists.length > 0 && (
                <div className="pt-3 border-t border-indigo-400/20">
                  <p className="text-pink-300 text-xs font-display font-bold uppercase tracking-wider mb-2">
                    Your Spotify Playlists
                  </p>
                  <ul className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {userPlaylists.map((pl) => {
                      const alreadyAdded = addedPlaylists.some((a) => a.playlist.id === pl.id);
                      return (
                        <li key={pl.id}>
                          <button
                            type="button"
                            disabled={loadingPlaylist || alreadyAdded}
                            onClick={() => handleSelectUserPlaylist(pl)}
                            className="w-full flex items-center gap-2.5 bg-indigo-950/60 hover:bg-indigo-900/80 disabled:opacity-50 border border-indigo-400/20 rounded-xl p-2 text-left transition-colors"
                          >
                            {pl.imageUrl ? (
                              <img src={pl.imageUrl} alt={pl.name} className="w-9 h-9 rounded-lg object-cover flex-shrink-0" />
                            ) : (
                              <div className="w-9 h-9 bg-indigo-800 rounded-lg flex items-center justify-center flex-shrink-0 text-sm">🎵</div>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-white text-xs font-medium truncate">{pl.name}</p>
                              <p className="text-indigo-300/70 text-[11px]">{pl.trackCount} tracks</p>
                            </div>
                            <span className="text-yellow-300 text-xs font-display font-bold pr-1">
                              {alreadyAdded ? 'Added ✓' : '+ Add'}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>

            {/* Round Settings */}
            <div className="arcade-card p-5 space-y-4">
              <h2 className="font-display text-yellow-300 text-base font-bold">⚙️ Game Settings</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-indigo-200 text-xs font-semibold mb-1.5">
                    Rounds (1 – {maxRounds})
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={maxRounds}
                    value={rounds}
                    onChange={(e) => setRounds(Math.max(1, Math.min(maxRounds, Number(e.target.value) || 1)))}
                    className="w-full bg-indigo-950/90 border-2 border-indigo-400/30 text-white rounded-xl px-3.5 py-2 text-sm focus:outline-none focus:border-yellow-400 tabular-nums font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-indigo-200 text-xs font-semibold mb-1.5">
                    Time Limit (5 – 60s)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={60}
                    value={timeLimit}
                    onChange={(e) => setTimeLimit(Math.max(5, Math.min(60, Number(e.target.value) || 30)))}
                    className="w-full bg-indigo-950/90 border-2 border-indigo-400/30 text-white rounded-xl px-3.5 py-2 text-sm focus:outline-none focus:border-yellow-400 tabular-nums font-semibold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-indigo-200 text-xs font-semibold mb-1.5">Game Mode</label>
                <div className="grid grid-cols-2 gap-2 bg-indigo-950/90 p-1.5 rounded-2xl border-2 border-indigo-400/25">
                  <button
                    type="button"
                    onClick={() => setMode('free_text')}
                    className={`py-2.5 rounded-xl text-xs font-display font-bold transition-all ${
                      mode === 'free_text'
                        ? 'bg-pink-500 text-white border-b-2 border-pink-700'
                        : 'text-indigo-300 hover:text-white'
                    }`}
                  >
                    ✍️ Free Text
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('mcq')}
                    className={`py-2.5 rounded-xl text-xs font-display font-bold transition-all ${
                      mode === 'mcq'
                        ? 'bg-cyan-400 text-indigo-950 border-b-2 border-cyan-600'
                        : 'text-indigo-300 hover:text-white'
                    }`}
                  >
                    🎯 Multiple Choice
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right column: Room Code + Play Along + Players + Start */}
          <div className="lg:col-span-5 space-y-5">
            <div className="arcade-card p-5 text-center">
              <p className="text-cyan-300 text-xs font-display font-bold uppercase tracking-widest mb-2">
                Room Code
              </p>
              <div className="flex items-center justify-center gap-3">
                <span className="font-display text-4xl font-bold text-yellow-300 tracking-[0.2em] tabular-nums">
                  {state.roomCode}
                </span>
                <button
                  onClick={handleCopyCode}
                  className="arcade-btn-indigo px-3 py-1.5 text-xs"
                  title="Copy code"
                >
                  {copied ? 'Copied ✓' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="arcade-card p-5">
              <h2 className="font-display text-pink-300 text-sm font-bold mb-2">Play Along?</h2>
              {hostIsPlaying ? (
                <p className="text-cyan-300 text-sm font-semibold animate-pop-in">
                  ✓ Joined as {state.displayName}
                </p>
              ) : (
                <form onSubmit={handleJoinAsPlayer} className="space-y-2.5">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={hostPlayerName}
                      onChange={(e) => { setHostPlayerName(e.target.value.slice(0, 20)); setJoinError(null); }}
                      placeholder="Your player name"
                      maxLength={20}
                      className="flex-1 bg-indigo-950/90 border-2 border-indigo-400/30 text-white rounded-xl px-3.5 py-2 text-sm focus:outline-none focus:border-pink-400 transition-colors"
                    />
                    <button
                      type="submit"
                      disabled={joiningAsPlayer}
                      className="arcade-btn-yellow px-4 py-2 text-sm disabled:opacity-50"
                    >
                      {joiningAsPlayer ? 'Joining...' : 'Join'}
                    </button>
                  </div>
                  {joinError && <p className="text-rose-300 text-xs">{joinError}</p>}
                </form>
              )}
            </div>

            <div className="arcade-card p-5">
              <h2 className="font-display text-white text-sm font-bold mb-3">
                Players ({players.length})
              </h2>
              {players.length === 0 ? (
                <p className="text-indigo-300/60 text-sm text-center py-3">
                  Waiting for players to join...
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {players.map((player) => (
                    <li
                      key={player.displayName}
                      className="flex items-center gap-2.5 text-white text-sm py-2 px-3 rounded-xl bg-indigo-950/70 border border-indigo-400/20 animate-fade-in"
                    >
                      <span className={`w-2.5 h-2.5 rounded-full ${player.connected ? 'bg-cyan-400' : 'bg-indigo-700'}`} />
                      <span className="font-medium">{player.displayName}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {startError && (
              <div className="bg-rose-500/20 border-2 border-rose-400 text-rose-100 rounded-2xl px-4 py-3 text-sm">
                {startError}
              </div>
            )}

            <div className="space-y-3">
              <button
                onClick={handleStartGame}
                disabled={!canStart}
                className="w-full arcade-btn-pink py-3.5 text-lg disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {combinedTracks.length < 4
                  ? 'Add at least 4 tracks to start'
                  : players.length === 0
                    ? 'Waiting for players...'
                    : '🚀 Start Game'}
              </button>
              <button
                type="button"
                onClick={handleCancelGame}
                className="w-full text-indigo-300/70 hover:text-rose-300 text-sm py-2 font-medium transition-colors"
              >
                Cancel Game
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
