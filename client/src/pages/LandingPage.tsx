import { useSearchParams, Link } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';

export default function LandingPage() {
  const { state } = useAppContext();
  const [searchParams] = useSearchParams();
  const hasError = searchParams.get('error') === 'auth_failed';

  return (
    <div className="min-h-screen bg-gray-900 flex flex-col items-center justify-center px-4">
      <div className="text-center max-w-md w-full">
        <div className="text-6xl mb-4">🎵</div>
        <h1 className="text-5xl font-bold text-white mb-2">Music Quiz</h1>
        <p className="text-gray-400 mb-10 text-lg">Test your music knowledge against friends</p>

        {hasError && (
          <div className="bg-red-900 border border-red-500 text-red-200 rounded-lg px-4 py-3 mb-6 text-sm">
            Login failed. Please try again.
          </div>
        )}

        {state.spotifyToken ? (
          <div className="space-y-4">
            <div className="text-green-400 font-medium mb-6">✓ You're logged in with Spotify</div>
            <Link
              to="/host/playlists"
              className="block w-full bg-green-500 hover:bg-green-400 text-black font-bold py-3 px-6 rounded-full transition-colors text-center"
            >
              Host a Game
            </Link>
            <Link
              to="/join"
              className="block w-full bg-gray-700 hover:bg-gray-600 text-white font-bold py-3 px-6 rounded-full transition-colors text-center"
            >
              Join a Game
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            <Link
              to="/host/playlists"
              className="block w-full bg-green-500 hover:bg-green-400 text-black font-bold py-3 px-6 rounded-full transition-colors text-center"
            >
              Host a Game
            </Link>
            <Link
              to="/join"
              className="block w-full bg-gray-700 hover:bg-gray-600 text-white font-bold py-3 px-6 rounded-full transition-colors text-center"
            >
              Join a Game
            </Link>
            <a
              href={`${API_BASE_URL}/auth/login`}
              className="block w-full border border-gray-600 hover:border-green-500 text-gray-400 hover:text-green-400 font-medium py-3 px-6 rounded-full transition-colors text-center text-sm"
            >
              Login with Spotify (optional — to use your own playlists)
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
