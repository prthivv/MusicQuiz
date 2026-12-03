import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { PlaylistMeta } from '../types';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';

/** Extract a Spotify playlist ID from a URL or bare ID */
function extractPlaylistId(input: string): string | null {
  const trimmed = input.trim();
  // Full URL: https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=...
  const urlMatch = trimmed.match(/playlist\/([A-Za-z0-9]+)/);
  if (urlMatch) return urlMatch[1];
  // Spotify URI: spotify:playlist:37i9dQZF1DXcBWIGoYBM5M
  const uriMatch = trimmed.match(/spotify:playlist:([A-Za-z0-9]+)/);
  if (uriMatch) return uriMatch[1];
  // Bare ID: 37i9dQZF1DXcBWIGoYBM5M
  if (/^[A-Za-z0-9]{22}$/.test(trimmed)) return trimmed;
  return null;
}

export default function PlaylistSelectPage() {
  const { dispatch } = useAppContext();
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ playlist: PlaylistMeta; trackCount: number } | null>(null);

  async function handleLookup() {
    setError(null);
    setPreview(null);
    const id = extractPlaylistId(input);
    if (!id) {
      setError('Paste a Spotify playlist link (e.g. https://open.spotify.com/playlist/...)');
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
      const tracks = data.tracks as unknown[];

      if (!playlist || !tracks) {
        setError('Unexpected response from server. Try again.');
        setLoading(false);
        return;
      }

      // Store tracks in sessionStorage so ConfigurePage can use them without re-fetching
      sessionStorage.setItem('prefetchedTracks', JSON.stringify(tracks));
      sessionStorage.setItem('prefetchedPlaylist', JSON.stringify(playlist));

      setPreview({ playlist, trackCount: tracks.length });
      dispatch({ type: 'SET_PLAYLIST', playlist });
    } catch {
      setError('Network error. Check your connection and try again.');
    }
    setLoading(false);
  }

  function handleContinue() {
    navigate('/host/configure');
  }

  return (
    <div className="min-h-screen bg-gray-900 flex flex-col items-center justify-center px-4">
      <div className="w-full max-w-lg">
        <div className="text-center mb-8">
          <div className="text-5xl mb-3">🎵</div>
          <h1 className="text-3xl font-bold text-white">Add a Playlist</h1>
          <p className="text-gray-400 mt-2">Paste any public Spotify playlist link to get started</p>
        </div>

        <div className="bg-gray-800 rounded-xl p-6 space-y-4">
          <div>
            <label className="block text-white font-medium mb-2">Spotify Playlist Link</label>
            <input
              type="text"
              value={input}
              onChange={(e) => { setInput(e.target.value); setError(null); setPreview(null); }}
              onKeyDown={(e) => e.key === 'Enter' && !loading && handleLookup()}
              placeholder="https://open.spotify.com/playlist/..."
              className="w-full bg-gray-700 border border-gray-600 text-white rounded-lg px-4 py-3 focus:outline-none focus:border-green-500 placeholder:text-gray-500"
            />
          </div>

          {error && (
            <div className="bg-red-900/50 border border-red-500 text-red-300 rounded-lg px-4 py-3 text-sm">
              {error}
            </div>
          )}

          {preview && (
            <div className="flex items-center gap-4 bg-gray-700 rounded-lg p-4">
              {preview.playlist.imageUrl ? (
                <img
                  src={preview.playlist.imageUrl}
                  alt={preview.playlist.name}
                  className="w-16 h-16 rounded-lg object-cover flex-shrink-0"
                />
              ) : (
                <div className="w-16 h-16 bg-gray-600 rounded-lg flex items-center justify-center flex-shrink-0">
                  <span className="text-2xl">🎵</span>
                </div>
              )}
              <div className="min-w-0">
                <p className="text-white font-semibold truncate">{preview.playlist.name}</p>
                <p className="text-green-400 text-sm">{preview.trackCount} tracks loaded ✓</p>
              </div>
            </div>
          )}

          {!preview ? (
            <button
              onClick={handleLookup}
              disabled={loading || !input.trim()}
              className="w-full bg-green-500 hover:bg-green-400 disabled:opacity-50 disabled:cursor-not-allowed text-black font-bold py-3 rounded-full transition-colors"
            >
              {loading ? 'Loading...' : 'Load Playlist'}
            </button>
          ) : (
            <button
              onClick={handleContinue}
              className="w-full bg-green-500 hover:bg-green-400 text-black font-bold py-3 rounded-full transition-colors"
            >
              Continue →
            </button>
          )}
        </div>

        <p className="text-center text-gray-500 text-sm mt-4">
          The playlist must be public on Spotify.{' '}
          <Link to="/" className="text-gray-400 hover:text-white">← Back</Link>
        </p>
      </div>
    </div>
  );
}
