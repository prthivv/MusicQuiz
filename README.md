# Spotify Music Quiz

A real-time multiplayer music quiz game. The host picks a Spotify playlist, configures the round settings, and shares a 6-character room code. Players join from any device, listen to 30-second song previews, and guess the title and artist (or pick from four options in MCQ mode). Scores are time-weighted — faster correct answers earn more points.

The backend runs on Node.js with Express and Socket.io. The frontend is a React SPA built with Vite. All game state lives in memory on the server; no database is required.

---

## Prerequisites

- [Node.js 20+](https://nodejs.org)
- A [Spotify Developer](https://developer.spotify.com/dashboard) account and app
- A [Fly.io](https://fly.io) account with [`flyctl`](https://fly.io/docs/hands-on/install-flyctl/) installed
- A [Vercel](https://vercel.com) account

---

## Local Development

```bash
# 1. Clone and install
npm install

# 2. Set up environment variables
cp server/.env.example server/.env
cp client/.env.example client/.env.local
# Edit both files with your values

# 3. Run both dev servers
npm run dev
# Client: http://localhost:5173
# Server: http://localhost:3001
```

Both servers run concurrently. Changes to the server TypeScript source are compiled on save; changes to the client trigger Vite's HMR.

---

## Spotify App Setup

1. Go to [https://developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) and create a new app.
2. Add these **Redirect URIs** in your app's settings:
   - `http://localhost:3001/auth/callback` (local dev)
   - `https://<your-fly-app>.fly.dev/auth/callback` (production)
3. Copy the **Client ID** and **Client Secret** into your `.env` files (see [Environment Variables](#environment-variables) below).

The OAuth flow uses `playlist-read-private` and `playlist-read-collaborative` scopes. Only playlists with at least 4 tracks appear in the host's selection list.

---

## Deploying the Backend (Fly.io)

```bash
cd server

# First deploy — creates the app and provisions a machine
fly launch --no-deploy

# Set required secrets (never commit these to source control)
fly secrets set \
  SPOTIFY_CLIENT_ID=your_client_id \
  SPOTIFY_CLIENT_SECRET=your_client_secret \
  SPOTIFY_REDIRECT_URI=https://your-app.fly.dev/auth/callback \
  FRONTEND_URL=https://your-app.vercel.app

# Build and deploy
fly deploy

# Check status
fly status
fly logs
```

The `fly.toml` keeps `auto_stop_machines = "off"` and `min_machines_running = 1` so the server is always running. This is required for persistent WebSocket connections — a cold-starting machine would drop all active game sessions.

---

## Deploying the Frontend (Vercel)

```bash
cd client
npm run build

# Deploy via the Vercel CLI
vercel --prod
```

Alternatively, connect your GitHub repository in the Vercel dashboard. Set the following environment variables in your Vercel project settings:

```
VITE_API_BASE_URL=https://your-app.fly.dev
VITE_SPOTIFY_CLIENT_ID=your_client_id
```

The `client/vercel.json` already includes a catch-all rewrite to `index.html` for client-side routing.

---

## Environment Variables

### Backend (`server/.env`)

| Variable | Required | Description |
|---|---|---|
| `SPOTIFY_CLIENT_ID` | Yes | From Spotify Developer Dashboard |
| `SPOTIFY_CLIENT_SECRET` | Yes | From Spotify Developer Dashboard |
| `SPOTIFY_REDIRECT_URI` | Yes | Must match exactly what's registered in your Spotify app settings |
| `FRONTEND_URL` | Yes | Your Vercel deployment URL — used for CORS and OAuth redirects |
| `PORT` | No | Server port, default `3001` |
| `SESSION_TTL_MS` | No | Session inactivity timeout in milliseconds, default `7200000` (2 hours) |

### Frontend (`client/.env.local`)

| Variable | Required | Description |
|---|---|---|
| `VITE_API_BASE_URL` | Yes | Your Fly.io backend URL (e.g. `https://music-quiz-server.fly.dev`) |
| `VITE_SPOTIFY_CLIENT_ID` | Yes | From Spotify Developer Dashboard |
