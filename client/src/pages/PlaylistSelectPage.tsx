import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { PlaylistMeta } from '../types';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';

export default function PlaylistSelectPage() {
  const { state, dispatch } = useAppContext();
  const navigate = useNavigate();
  const [playlists, setPlaylists] = useState<PlaylistMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchPlaylists = useCallback(() => {
    setLoading(true);
    setError(null);

    fetch(`${API_BASE_URL}/api/playlists`, {
      headers: { Authorization: `Bearer ${state.spotifyToken}` },
    })
      .then((res) => {
        if (!res.ok) throw new Error('Failed to load playlists');
        return res.json();
      })
      .then((data: { playlists: PlaylistMeta[] }) => {
        setPlaylists(data.playlists);
        setLoading(false);
      })
      .catch((err: Error) => {
        setError(err.message || 'Something went wrong');
        setLoading(false);
      });
  }, [state.spotifyToken]);

  useEffect(() => {
    fetchPlaylists();
  }, [fetchPlaylists]);

  function handleSelectPlaylist(playlist: PlaylistMeta) {
    dispatch({ type: 'SET_PLAYLIST', playlist });
    navigate('/host/configure');
  }

  return (
    <div className="min-h-screen bg-gray-900 px-4 py-8">
      <div className="max-w-4xl mx-auto">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-white">Choose a Playlist</h1>
          <p className="text-gray-400 mt-1">Select the playlist to quiz your players on</p>
        </div>

        {loading && (
          <div className="flex items-center justify-center py-20">
            <div className="text-center">
              <div className="text-4xl mb-3 animate-spin">🎵</div>
              <p className="text-gray-400">Loading your playlists...</p>
            </div>
          </div>
        )}

        {error && !loading && (
          <div className="text-center py-16">
            <p className="text-red-400 mb-4">{error}</p>
            <button
              onClick={fetchPlaylists}
              className="bg-green-500 hover:bg-green-400 text-black font-bold py-2 px-6 rounded-full transition-colors"
            >
              Try Again
            </button>
          </div>
        )}

        {!loading && !error && playlists.length === 0 && (
          <div className="text-center py-16">
            <p className="text-gray-400 text-lg">No eligible playlists found.</p>
            <p className="text-gray-500 mt-2 text-sm">Playlists need at least 4 tracks to be used for a quiz.</p>
          </div>
        )}

        {!loading && !error && playlists.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {playlists.map((playlist) => (
              <button
                key={playlist.id}
                onClick={() => handleSelectPlaylist(playlist)}
                className="bg-gray-800 hover:bg-gray-700 border border-gray-700 hover:border-green-500 rounded-xl p-4 text-left transition-all group"
              >
                {playlist.imageUrl ? (
                  <img
                    src={playlist.imageUrl}
                    alt={playlist.name}
                    className="w-full aspect-square object-cover rounded-lg mb-3"
                  />
                ) : (
                  <div className="w-full aspect-square bg-gray-700 rounded-lg mb-3 flex items-center justify-center">
                    <span className="text-5xl">🎵</span>
                  </div>
                )}
                <p className="text-white font-semibold truncate group-hover:text-green-400 transition-colors">
                  {playlist.name}
                </p>
                <p className="text-gray-400 text-sm mt-1">{playlist.trackCount} tracks</p>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
