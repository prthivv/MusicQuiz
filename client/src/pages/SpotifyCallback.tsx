import { useEffect, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';

export default function SpotifyCallback() {
  const { dispatch } = useAppContext();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const calledRef = useRef(false);

  useEffect(() => {
    if (calledRef.current) return;
    calledRef.current = true;

    const authToken = searchParams.get('authToken');

    if (!authToken) {
      dispatch({ type: 'CLEAR_AUTH' });
      navigate('/?error=auth_failed', { replace: true });
      return;
    }

    fetch(`${API_BASE_URL}/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authToken }),
    })
      .then((res) => {
        if (!res.ok) throw new Error('Token exchange failed');
        return res.json();
      })
      .then((data: { accessToken: string; refreshToken: string; expiresAt: number }) => {
        dispatch({
          type: 'SET_AUTH',
          token: data.accessToken,
          refreshToken: data.refreshToken ?? '',
          expiresAt: data.expiresAt,
        });
        navigate('/', { replace: true });
      })
      .catch(() => {
        dispatch({ type: 'CLEAR_AUTH' });
        navigate('/?error=auth_failed', { replace: true });
      });
  }, [dispatch, navigate, searchParams]);

  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="text-center arcade-card px-8 py-7 animate-fade-in">
        <div className="text-4xl mb-4 animate-bounce">🎧</div>
        <p className="font-display text-white text-2xl font-bold">Logging you in...</p>
        <p className="text-cyan-300 mt-2 text-sm">Connecting to Spotify</p>
      </div>
    </div>
  );
}
