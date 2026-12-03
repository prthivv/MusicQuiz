import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { config } from '../config';
import { refreshAccessToken } from '../spotify/client';

const router = Router();

// ── State stores ──────────────────────────────────────────────────────────────

/** OAuth CSRF states: state hex → expiry timestamp */
const oauthStates = new Map<string, number>();

interface PendingToken {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  /** Expiry of this pending entry itself (60 s after callback) */
  entryExpiresAt: number;
}

/** Short-lived auth tokens issued after callback: authToken hex → token data */
const pendingTokens = new Map<string, PendingToken>();

// ── Cleanup interval (every 5 minutes) ───────────────────────────────────────

setInterval(() => {
  const now = Date.now();

  for (const [state, expiry] of oauthStates) {
    if (now > expiry) oauthStates.delete(state);
  }

  for (const [token, entry] of pendingTokens) {
    if (now > entry.entryExpiresAt) pendingTokens.delete(token);
  }
}, 5 * 60 * 1000).unref();

// ── GET /auth/login ───────────────────────────────────────────────────────────

router.get('/login', (_req: Request, res: Response) => {
  const state = crypto.randomBytes(16).toString('hex');
  oauthStates.set(state, Date.now() + 600_000); // 10-minute expiry

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.spotify.clientId,
    redirect_uri: config.spotify.redirectUri,
    scope: 'playlist-read-private playlist-read-collaborative',
    state,
  });

  res.redirect(`https://accounts.spotify.com/authorize?${params.toString()}`);
});

// ── GET /auth/callback ────────────────────────────────────────────────────────

router.get('/callback', async (req: Request, res: Response) => {
  const { code, state, error } = req.query as Record<string, string | undefined>;
  const failureUrl = `${config.server.frontendUrl}/?error=auth_failed`;

  // Validate state and check for errors
  if (
    error ||
    !state ||
    !oauthStates.has(state) ||
    Date.now() > (oauthStates.get(state) as number)
  ) {
    return res.redirect(failureUrl);
  }

  // Consume the state (single-use)
  oauthStates.delete(state);

  // Exchange the authorization code for tokens
  const credentials = Buffer.from(
    `${config.spotify.clientId}:${config.spotify.clientSecret}`
  ).toString('base64');

  let tokenRes: Awaited<ReturnType<typeof fetch>>;
  try {
    tokenRes = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${credentials}`,
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: code ?? '',
        redirect_uri: config.spotify.redirectUri,
      }).toString(),
    });
  } catch {
    return res.redirect(failureUrl);
  }

  if (!tokenRes.ok) {
    return res.redirect(failureUrl);
  }

  const tokenData = (await tokenRes.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };

  // Issue a one-time authToken the frontend will exchange via POST /auth/token
  const authToken = crypto.randomBytes(32).toString('hex');
  pendingTokens.set(authToken, {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresAt: Date.now() + tokenData.expires_in * 1000,
    entryExpiresAt: Date.now() + 60_000, // 60-second claim window
  });

  res.redirect(`${config.server.frontendUrl}/callback?authToken=${authToken}`);
});

// ── POST /auth/token ──────────────────────────────────────────────────────────

router.post('/token', (req: Request, res: Response) => {
  const { authToken } = req.body as { authToken?: string };

  if (!authToken) {
    return res.status(400).json({ error: 'invalid_auth_token' });
  }

  const entry = pendingTokens.get(authToken);

  if (!entry || Date.now() > entry.entryExpiresAt) {
    pendingTokens.delete(authToken); // clean up if expired
    return res.status(400).json({ error: 'invalid_auth_token' });
  }

  // Single-use: remove immediately
  pendingTokens.delete(authToken);

  res.status(200).json({
    accessToken: entry.accessToken,
    refreshToken: entry.refreshToken,
    expiresAt: entry.expiresAt,
  });
});

// ── POST /auth/refresh ────────────────────────────────────────────────────────

router.post('/refresh', async (req: Request, res: Response) => {
  const { refreshToken } = req.body as { refreshToken?: string };

  if (!refreshToken) {
    return res.status(400).json({ error: 'invalid_refresh_token' });
  }

  try {
    const refreshed = await refreshAccessToken(refreshToken);
    return res.status(200).json(refreshed);
  } catch {
    return res.status(401).json({ error: 'refresh_failed' });
  }
});

export default router;
