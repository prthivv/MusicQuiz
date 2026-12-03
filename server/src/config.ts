import dotenv from 'dotenv';
dotenv.config();

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function optionalEnv(name: string, defaultValue: string): string {
  return process.env[name] || defaultValue;
}

export const config = {
  spotify: {
    clientId: requireEnv('SPOTIFY_CLIENT_ID'),
    clientSecret: requireEnv('SPOTIFY_CLIENT_SECRET'),
    redirectUri: requireEnv('SPOTIFY_REDIRECT_URI'),
  },
  server: {
    port: parseInt(optionalEnv('PORT', '3001'), 10),
    frontendUrl: requireEnv('FRONTEND_URL').replace(/\/+$/, ''),
  },
  session: {
    ttlMs: parseInt(optionalEnv('SESSION_TTL_MS', '7200000'), 10),
  },
} as const;
