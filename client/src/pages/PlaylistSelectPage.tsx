import { useState, useEffect, useCallback } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { PlaylistMeta } from '../types';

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

/** Extract a Spotify playlist ID from a URL or bare ID */
export function extractPlaylistId(input: string): string | null {
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/playlist\/([A-Za-z0-9]+)/);
  if (urlMatch) return urlMatch[1];
  const uriMatch = trimmed.match(/spotify:playlist:([A-Za-z0-9]+)/);
  if (uriMatch) return uriMatch[1];
  if (/^[A-Za-z0-9]{22}$/.test(trimmed)) return trimmed;
  return null;
}

function mergePlaylists(entries: AddedPlaylist[]): {
  playlist: PlaylistMeta;
  tracks: LoadedTrack[];
} | null {
  if (entries.length === 0) return null;

  const seenTrackIds = new Set<string>();
  const combinedTracks: LoadedTrack[] = [];

  for (const entry of entries) {
    for (const track of entry.tracks) {
      if (!seenTrackIds.has(track.id)) {
        seenTrackIds.add(track.id);
        combinedTracks.push(track);
      }
    }
  }

  const combinedName =
    entries.length === 1
      ? entries[0].playlist.name
      : `${entries[0].playlist.name} + ${entries.length - 1} more`;

  return {
    playlist: {
      id: entries.map((e) => e.playlist.id).join('+'),
      name: combinedName,
      trackCount: combinedTracks.length,
      imageUrl: entries[0].playlist.imageUrl ?? null,
    },
    tracks: combinedTracks,
  };
}

export default function PlaylistSelectPage() {
  const { state, dispatch } = useAppContext();
  const navigate = useNavigate();

  // Public link lookup state
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addedPlaylists, setAddedPlaylists] = useState<AddedPlaylist[]>([]);

  // User Spotify playlists state (when logged in)
  const [userPlaylists, setUserPlaylists] = useState<PlaylistMeta[]>([]);
  const [loadingUserPlaylists, setLoadingUserPlaylists] = useState(false);
  const [userPlaylistsError, setUserPlaylistsError] = useState<string | null>(null);

  const merged = mergePlaylists(addedPlaylists);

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

  const fetchUserPlaylists = useCallback(async () => {
    if (!state.spotifyToken) return;
    setLoadingUserPlaylists(true);
    setUserPlaylistsError(null);

    try {
      const res = await fetchWithAuthRefresh(`${API_BASE_URL}/api/playlists`);
      if (!res) {
        setUserPlaylistsError('Spotify session expired. Please log in again or paste a public playlist link.');
        setLoadingUserPlaylists(false);
        return;
      }

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(errData.message || 'Failed to load your Spotify playlists.');
      }

      const data = (await res.json()) as { playlists: PlaylistMeta[] };
      setUserPlaylists(data.playlists ?? []);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not load your Spotify playlists.';
      setUserPlaylistsError(msg);
    } finally {
      setLoadingUserPlaylists(false);
    }
  }, [state.spotifyToken, fetchWithAuthRefresh]);

  useEffect(() => {
    if (state.spotifyToken) {
      fetchUserPlaylists();
    }
  }, [state.spotifyToken, fetchUserPlaylists]);

  function addLoadedPlaylist(playlist: PlaylistMeta, tracks: LoadedTrack[]) {
    setAddedPlaylists((prev) => {
      if (prev.some((p) => p.playlist.id === playlist.id)) {
        setError(`"${playlist.name}" is already added.`);
        return prev;
      }
      return [...prev, { playlist, tracks }];
    });
  }

  async function handleLookup() {
    setError(null);
    const id = extractPlaylistId(input);
    if (!id) {
      setError('Paste a Spotify playlist link (e.g. https://open.spotify.com/playlist/...)');
      return;
    }

    if (addedPlaylists.some((p) => p.playlist.id === id)) {
      setError('This playlist is already added.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/public/playlist/${id}`);

      let data: Record<string, unknown>;
      try {
        data = await res.json();
      } catch {
        setError('Unexpected response from server. Try again.');
        setLoading(false);
        return;
      }

      if (!res.ok) {
        setError((data.message as string) ?? 'Could not load playlist. Make sure it is public.');
        setLoading(false);
        return;
      }

      const playlist = data.playlist as PlaylistMeta;
      const tracks = data.tracks as LoadedTrack[];

      if (!playlist || !tracks) {
        setError('Unexpected response from server. Try again.');
        setLoading(false);
        return;
      }

      addLoadedPlaylist(playlist, tracks);
      setInput('');
    } catch {
      setError('Network error. Check your connection and try again.');
    }
    setLoading(false);
  }

  async function handleSelectUserPlaylist(playlist: PlaylistMeta) {
    if (addedPlaylists.some((p) => p.playlist.id === playlist.id)) {
      setError(`"${playlist.name}" is already added.`);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await fetchWithAuthRefresh(`${API_BASE_URL}/api/playlists/${playlist.id}/tracks`);
      if (!res || !res.ok) {
        throw new Error('Failed to load playlist tracks.');
      }
      const data = (await res.json()) as { tracks: LoadedTrack[] };
      addLoadedPlaylist(playlist, data.tracks ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not load playlist tracks.');
    } finally {
      setLoading(false);
    }
  }

  function handleRemovePlaylist(id: string) {
    setAddedPlaylists((prev) => prev.filter((p) => p.playlist.id !== id));
    setError(null);
  }

  function handleContinue() {
    if (!merged || merged.tracks.length < 4) {
      setError('You need at least 4 tracks across your selected playlists.');
      return;
    }

    sessionStorage.setItem('prefetchedTracks', JSON.stringify(merged.tracks));
    sessionStorage.setItem('prefetchedPlaylist', JSON.stringify(merged.playlist));
    dispatch({ type: 'SET_PLAYLIST', playlist: merged.playlist });
    navigate('/host/configure');
  }

  return (
    <div className="min-h-screen bg-neutral-950 flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg space-y-6 animate-fade-in">
        <div className="text-center">
          <h1 className="text-3xl font-bold tracking-tight text-white">Select Playlists</h1>
          <p className="text-neutral-400 mt-1.5 text-sm">
            Add one or more Spotify playlists to mix their songs together
          </p>
        </div>

        {/* Public playlist link box */}
        <div className="bg-neutral-900 border border-white/10 rounded-2xl p-6 space-y-4">
          <div>
            <label className="block text-neutral-200 text-sm font-medium mb-2">
              {addedPlaylists.length > 0 ? 'Add Another Spotify Playlist Link' : 'Spotify Playlist Link'}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={input}
                onChange={(e) => { setInput(e.target.value); setError(null); }}
                onKeyDown={(e) => e.key === 'Enter' && !loading && input.trim() && handleLookup()}
                placeholder="https://open.spotify.com/playlist/..."
                className="flex-1 bg-neutral-800 border border-white/10 text-white rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-green-500 transition-colors placeholder:text-neutral-500"
              />
              <button
                type="button"
                onClick={handleLookup}
                disabled={loading || !input.trim()}
                className="bg-neutral-800 hover:bg-neutral-700 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed border border-white/10 text-white font-semibold px-4 py-2.5 rounded-xl text-sm transition-all whitespace-nowrap"
              >
                {loading ? 'Adding...' : '+ Add'}
              </button>
            </div>
          </div>

          {error && (
            <div className="bg-red-500/10 border border-red-500/30 text-red-300 rounded-xl px-4 py-3 text-sm animate-pop-in">
              {error}
            </div>
          )}

          {/* Added playlists list */}
          {addedPlaylists.length > 0 && (
            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between text-xs uppercase tracking-wider">
                <span className="text-neutral-400 font-medium">
                  Added Playlists ({addedPlaylists.length})
                </span>
                <span className="text-green-400 font-semibold">
                  {merged?.tracks.length ?? 0} unique tracks
                </span>
              </div>

              <ul className="space-y-2">
                {addedPlaylists.map(({ playlist, tracks }) => (
                  <li
                    key={playlist.id}
                    className="flex items-center gap-3 bg-neutral-800/80 border border-white/5 rounded-xl p-2.5 animate-fade-in"
                  >
                    {playlist.imageUrl ? (
                      <img
                        src={playlist.imageUrl}
                        alt={playlist.name}
                        className="w-11 h-11 rounded-lg object-cover flex-shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 bg-neutral-700 rounded-lg flex items-center justify-center flex-shrink-0 text-lg">
                        🎵
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-white text-sm font-semibold truncate">{playlist.name}</p>
                      <p className="text-neutral-400 text-xs">{tracks.length} tracks</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemovePlaylist(playlist.id)}
                      className="text-neutral-500 hover:text-red-400 px-2 py-1 text-sm font-bold transition-colors"
                      title="Remove playlist"
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ul>

              <button
                type="button"
                onClick={handleContinue}
                className="w-full bg-green-500 hover:bg-green-400 active:scale-[0.99] text-black font-semibold py-3 rounded-full transition-all mt-2"
              >
                Continue with {merged?.tracks.length ?? 0} Tracks →
              </button>
            </div>
          )}
        </div>

        {/* Logged-in user's Spotify playlists */}
        {state.spotifyToken && (
          <div className="bg-neutral-900 border border-white/10 rounded-2xl p-6 space-y-4">
            <h2 className="text-white text-sm font-semibold">Your Spotify Playlists</h2>

            {loadingUserPlaylists && (
              <p className="text-neutral-400 text-sm text-center py-4">Loading your playlists...</p>
            )}

            {userPlaylistsError && (
              <div className="space-y-3">
                <div className="bg-red-500/10 border border-red-500/30 text-red-300 rounded-xl px-4 py-3 text-sm">
                  {userPlaylistsError}
                </div>
                <button
                  onClick={fetchUserPlaylists}
                  className="w-full bg-neutral-800 hover:bg-neutral-700 text-white font-medium py-2 rounded-full text-sm transition-colors"
                >
                  Retry
                </button>
              </div>
            )}

            {!loadingUserPlaylists && !userPlaylistsError && userPlaylists.length === 0 && (
              <p className="text-neutral-500 text-sm text-center py-2">
                No playlists with at least 4 tracks found.
              </p>
            )}

            {userPlaylists.length > 0 && (
              <ul className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {userPlaylists.map((pl) => {
                  const alreadyAdded = addedPlaylists.some((a) => a.playlist.id === pl.id);
                  return (
                    <li key={pl.id}>
                      <button
                        type="button"
                        disabled={loading || alreadyAdded}
                        onClick={() => handleSelectUserPlaylist(pl)}
                        className="w-full flex items-center gap-3 bg-neutral-800/70 hover:bg-neutral-800 disabled:opacity-50 border border-white/5 rounded-xl p-2.5 text-left transition-colors"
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
                          <p className="text-neutral-400 text-xs">{pl.trackCount} tracks</p>
                        </div>
                        <span className="text-green-400 text-xs font-semibold pr-1">
                          {alreadyAdded ? 'Added ✓' : '+ Add'}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <p className="text-center text-neutral-500 text-xs">
          Public playlists don't require login.{' '}
          <Link to="/" className="text-neutral-400 hover:text-white transition-colors">← Back</Link>
        </p>
      </div>
    </div>
  );
}
