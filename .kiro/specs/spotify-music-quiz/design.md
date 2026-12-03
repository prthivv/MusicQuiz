# Technical Design Document

## Overview

The Spotify Music Quiz app is split into two independently deployable pieces: a React single-page application (frontend) and a Node.js/Express server with Socket.io (backend). The frontend is served as static assets from any CDN or static host. The backend holds all session state in memory and communicates with clients over WebSockets. Spotify's Web API is used only by the backend — the frontend never calls Spotify directly after the OAuth handshake completes.

---

## Architecture

```
┌─────────────────────────────────────────────────────┐
│                   Browser (Player/Host)              │
│                                                     │
│  React SPA (Vite)                                   │
│  ┌──────────────┐   REST (HTTPS)   ┌─────────────┐ │
│  │  Pages /     │ ───────────────► │             │ │
│  │  Components  │                  │  Express    │ │
│  │              │ ◄─────────────── │  REST API   │ │
│  │              │                  │             │ │
│  │              │   WebSocket      │  Socket.io  │ │
│  │  Socket.io   │ ◄──────────────► │  Server     │ │
│  │  client      │                  │             │ │
│  └──────────────┘                  └──────┬──────┘ │
└─────────────────────────────────────────────────────┘
                                           │
                                   Spotify Web API
                                   (HTTPS from server)
```

**Key decisions:**
- **No database.** Session state lives in a server-side `Map`. Sessions expire when the server restarts or after a 2-hour inactivity TTL. This keeps deployment trivial.
- **Spotify OAuth via backend.** The client secret never leaves the server. The backend exchanges the authorization code, stores the access token per session, and proxies playlist/track requests.
- **Audio played in-browser.** The backend sends the preview URL to the client; the browser's `<audio>` element streams it directly from Spotify's CDN. This avoids proxying audio through the server.
- **Timer authority is the server.** The server starts a countdown per round and broadcasts `TIMER_TICK` every second. Clients display this value. This prevents clock drift between players.

---

## Frontend

### Tech Stack

| Concern | Choice |
|---|---|
| Framework | React 18 with TypeScript |
| Build tool | Vite |
| Routing | React Router v6 |
| Real-time | Socket.io-client |
| Styling | Tailwind CSS |
| State | React Context + useReducer |

### Pages and Routes

| Route | Component | Who sees it |
|---|---|---|
| `/` | `LandingPage` | Everyone |
| `/callback` | `SpotifyCallback` | Host (OAuth redirect) |
| `/host/playlists` | `PlaylistSelectPage` | Host |
| `/host/configure` | `ConfigurePage` | Host |
| `/host/lobby` | `LobbyPage` | Host |
| `/join` | `JoinPage` | Players |
| `/game` | `GamePage` | Everyone in session |
| `/results` | `ResultsPage` | Everyone in session |

### Component Tree (GamePage)

```
GamePage
├── RoundHeader          (round number, song count)
├── AudioPlayer          (hidden <audio>, plays preview URL)
├── CountdownTimer       (displays server-broadcast remaining_time)
├── GuessForm            (Free_Text_Mode)
│   ├── TitleInput
│   ├── ArtistInput
│   └── SubmitButton
└── MCQOptions           (MCQ_Mode)
    └── OptionButton × 4
```

### Client-Side State Shape

```typescript
interface AppState {
  // Auth
  spotifyToken: string | null;
  tokenExpiresAt: number | null;

  // Host session config
  selectedPlaylist: { id: string; name: string; trackCount: number } | null;
  config: SessionConfig | null;

  // Shared game state (kept in sync via WebSocket)
  roomCode: string | null;
  role: 'host' | 'player' | null;
  displayName: string | null;
  gameState: GameState | null;
}

interface GameState {
  phase: 'lobby' | 'round' | 'round_results' | 'final_results';
  players: Player[];
  currentRound: number;
  totalRounds: number;
  roundTimeLimit: number;
  remainingTime: number;
  previewUrl: string | null;        // null until round starts
  options: MCQOption[] | null;      // MCQ_Mode only
  correctAnswer: TrackInfo | null;  // revealed after round ends
  roundScores: Record<string, number>; // playerId → points this round
  leaderboard: LeaderboardEntry[];
  myGuessSubmitted: boolean;
}
```

---

## Backend

### Tech Stack

| Concern | Choice |
|---|---|
| Runtime | Node.js 20 LTS |
| HTTP framework | Express 4 |
| WebSockets | Socket.io 4 |
| Spotify client | Custom thin wrapper over `node-fetch` |
| Session storage | In-memory `Map<roomCode, Session>` |

### Module Structure

```
server/
├── index.ts              Entry point; wires Express + Socket.io
├── config.ts             Reads env vars with validation
├── routes/
│   ├── auth.ts           GET /auth/login, GET /auth/callback
│   └── playlists.ts      GET /api/playlists, GET /api/playlists/:id/tracks
├── socket/
│   ├── index.ts          Socket.io connection handler
│   ├── lobbyHandlers.ts  CREATE_SESSION, JOIN_SESSION, START_GAME
│   ├── gameHandlers.ts   SUBMIT_GUESS, (server emits round events)
│   └── sessionManager.ts In-memory session store
├── game/
│   ├── roundEngine.ts    Round lifecycle: start → tick → end → score
│   ├── scorer.ts         Scoring formula implementation
│   └── mcqGenerator.ts   Builds 4 distinct MCQ options per round
└── spotify/
    ├── client.ts         Token management + API wrapper
    └── types.ts          Spotify API response types
```

### Environment Variables

| Variable | Required | Description |
|---|---|---|
| `SPOTIFY_CLIENT_ID` | Yes | Spotify app client ID |
| `SPOTIFY_CLIENT_SECRET` | Yes | Spotify app client secret |
| `SPOTIFY_REDIRECT_URI` | Yes | OAuth callback URL |
| `FRONTEND_URL` | Yes | Allowed CORS origin |
| `PORT` | No (default 3001) | Server listening port |
| `SESSION_TTL_MS` | No (default 7200000) | Session inactivity TTL |

---

## Data Models

### Session

```typescript
interface Session {
  roomCode: string;               // 6-char alphanumeric
  hostSocketId: string;
  status: 'waiting' | 'in_progress' | 'finished';
  config: SessionConfig;
  playlist: PlaylistMeta;
  tracks: Track[];                // full track list fetched at session creation
  playedTrackIds: Set<string>;
  players: Map<string, Player>;   // socketId → Player
  currentRound: RoundState | null;
  spotifyAccessToken: string;     // host's token, used for track fetching
  lastActivityAt: number;         // unix ms, for TTL cleanup
}
```

### SessionConfig

```typescript
interface SessionConfig {
  totalRounds: number;            // 1 – playlist track count
  timeLimit: number;              // 5 – 60 seconds
  mode: 'free_text' | 'mcq';
}
```

### Player

```typescript
interface Player {
  socketId: string;
  displayName: string;            // 1–20 chars, unique within session
  score: number;                  // cumulative
  connected: boolean;
  currentGuess: Guess | null;     // cleared each round
}
```

### Track

```typescript
interface Track {
  id: string;
  title: string;
  artist: string;                 // primary artist name
  previewUrl: string | null;
}
```

### RoundState

```typescript
interface RoundState {
  roundNumber: number;
  track: Track;
  options: MCQOption[] | null;    // MCQ_Mode only; null in free_text
  startedAt: number;              // unix ms
  remainingTime: number;          // seconds, decremented by server timer
  timerHandle: NodeJS.Timeout;
  guesses: Map<string, Guess>;    // socketId → Guess
  ended: boolean;
}
```

### Guess

```typescript
interface Guess {
  title: string;
  artist: string;
  submittedAt: number;            // unix ms
  remainingTimeAtSubmit: number;  // seconds
  pointsAwarded: number;
}
```

### MCQOption

```typescript
interface MCQOption {
  id: string;        // track id
  title: string;
  artist: string;
  isCorrect: boolean;
}
```

---

## REST API Endpoints

### Authentication

#### `GET /auth/login`
Redirects the browser to Spotify's OAuth authorize URL.

Query params: none  
Redirect URL built from `SPOTIFY_CLIENT_ID`, `SPOTIFY_REDIRECT_URI`, scopes: `playlist-read-private playlist-read-collaborative`

---

#### `GET /auth/callback`
Handles Spotify's redirect with an authorization code.

Query params: `code`, `state`, `error`  
On success: exchanges code for tokens, stores `{ accessToken, refreshToken, expiresAt }` in a temporary server-side map keyed by a short-lived `authToken`, redirects to `FRONTEND_URL/callback?authToken=<token>`  
On error: redirects to `FRONTEND_URL/?error=auth_failed`

---

#### `POST /auth/token`
Frontend calls this once with the `authToken` received from the callback redirect to claim the Spotify tokens.

```
Request:  { authToken: string }
Response: { accessToken: string, expiresAt: number }
```

The `authToken` is consumed on first use (single-use, 60-second TTL).

---

### Playlists

All playlist endpoints require `Authorization: Bearer <accessToken>` header.

#### `GET /api/playlists`
Returns the authenticated user's playlists with ≥ 4 tracks.

```
Response: {
  playlists: Array<{
    id: string;
    name: string;
    trackCount: number;
    imageUrl: string | null;
  }>
}
```

---

#### `GET /api/playlists/:playlistId/tracks`
Returns all tracks for a playlist, filtered for eligibility.

```
Response: {
  tracks: Array<{
    id: string;
    title: string;
    artist: string;
    previewUrl: string | null;
  }>
}
```

---

### Session Creation

#### `POST /api/sessions`
Creates a new session. Called by the host after configuring the quiz.

```
Request: {
  playlistId: string;
  config: {
    totalRounds: number;
    timeLimit: number;
    mode: 'free_text' | 'mcq';
  }
}
Headers: Authorization: Bearer <accessToken>

Response: {
  roomCode: string;   // 6-char alphanumeric
}
```

The server fetches all tracks at this point, validates config bounds, and stores the session. Returns 400 on invalid config.

---

## WebSocket Event Protocol

All events use Socket.io's `emit(eventName, payload)` pattern. The server validates every incoming event and emits an `ERROR` event back to the sender on failure.

### Client → Server Events

| Event | Payload | Description |
|---|---|---|
| `JOIN_SESSION` | `{ roomCode, displayName }` | Player joins lobby |
| `REJOIN_SESSION` | `{ roomCode, displayName }` | Reconnecting player |
| `START_GAME` | `{ roomCode }` | Host starts the game |
| `SUBMIT_GUESS` | `{ roomCode, title, artist }` | Free-text guess |
| `SELECT_OPTION` | `{ roomCode, optionId }` | MCQ selection |
| `NEXT_ROUND` | `{ roomCode }` | Host advances to next round |
| `VIEW_FINAL_RESULTS` | `{ roomCode }` | Host moves to final screen |
| `LEAVE_SESSION` | `{ roomCode }` | Player leaves |

### Server → Client Events

| Event | Payload | Sent to |
|---|---|---|
| `SESSION_JOINED` | `{ roomCode, players, config }` | Joining player |
| `LOBBY_UPDATED` | `{ players: Player[] }` | All in room |
| `GAME_STARTED` | `{ roundNumber, totalRounds, timeLimit, mode }` | All in room |
| `ROUND_STARTED` | `{ roundNumber, previewUrl, remainingTime, options? }` | All in room |
| `TIMER_TICK` | `{ remainingTime }` | All in room |
| `GUESS_ACCEPTED` | `{}` | Submitting player only |
| `ROUND_ENDED` | `{ correctAnswer, roundScores, leaderboard }` | All in room |
| `FINAL_RESULTS` | `{ leaderboard, winners }` | All in room |
| `PLAYER_REJOINED` | `{ displayName, score }` | All in room |
| `SESSION_ENDED` | `{ reason }` | All in room |
| `ERROR` | `{ code, message }` | Requesting client |

### Error Codes

| Code | Meaning |
|---|---|
| `ROOM_NOT_FOUND` | No session with that room code |
| `ROOM_FULL` | 20-player cap reached |
| `GAME_IN_PROGRESS` | Attempt to join started session |
| `GAME_ENDED` | Attempt to join finished session |
| `NAME_TAKEN` | Display name already in use |
| `GUESS_ALREADY_SUBMITTED` | Second guess attempt |
| `ROUND_EXPIRED` | Guess submitted after timer |
| `NOT_HOST` | Host-only action from player |
| `INSUFFICIENT_PLAYERS` | Start game with 0 players |

---

## Game Round Lifecycle

```
Host clicks "Start Game"
        │
        ▼
Server: validates ≥1 player
        │
        ▼
Server: emits GAME_STARTED → all clients
        │
        ▼ (for each round)
Server: selects next unplayed track with previewUrl
        │  (skips tracks without previewUrl; ends session if none left)
        │
        ▼
Server: builds MCQ options if mode=mcq
        │
        ▼
Server: emits ROUND_STARTED { previewUrl, options?, remainingTime=timeLimit }
        │
        ▼
Clients: <audio>.src = previewUrl; play()
        │
        ▼
Server: starts 1-second interval, emits TIMER_TICK each second
        │
        ├── Players submit guesses → server scores immediately,
        │   stores result, emits GUESS_ACCEPTED to that player
        │
        ▼ (timer reaches 0 OR all players submitted)
Server: clears timer interval
Server: stops audio signal (clients stop on ROUND_ENDED)
Server: calculates final scores for round
Server: emits ROUND_ENDED { correctAnswer, roundScores, leaderboard }
        │
        ├── If more rounds remain:
        │   Host clicks "Next Round" → server emits next ROUND_STARTED
        │
        └── If last round:
            Host clicks "View Final Results"
            Server emits FINAL_RESULTS { leaderboard, winners }
```

---

## Scoring Logic

Implemented in `server/game/scorer.ts`:

```typescript
function scoreGuess(
  guess: Guess,
  correctTrack: Track,
  timeLimit: number,
  mode: 'free_text' | 'mcq'
): number {
  if (mode === 'mcq') {
    // correctness determined by optionId match, not text
    // base_points = 1000 if correct, 0 if wrong
    // handled in gameHandlers before calling scorer
  }

  const normalize = (s: string) => s.trim().toLowerCase();
  const titleMatch = normalize(guess.title) === normalize(correctTrack.title);
  const artistMatch = normalize(guess.artist) === normalize(correctTrack.artist);

  let basePoints = 0;
  if (titleMatch && artistMatch) basePoints = 1000;
  else if (titleMatch || artistMatch) basePoints = 500;
  else return 0;

  return Math.floor(basePoints * (guess.remainingTimeAtSubmit / timeLimit));
}
```

**MCQ scoring** (in `gameHandlers.ts`):
```typescript
// on SELECT_OPTION:
const isCorrect = round.options.find(o => o.id === optionId)?.isCorrect ?? false;
const basePoints = isCorrect ? 1000 : 0;
const points = Math.floor(basePoints * (round.remainingTime / session.config.timeLimit));
```

---

## MCQ Option Generation

Implemented in `server/game/mcqGenerator.ts`:

1. Take the correct track.
2. Build a pool of all other tracks in the playlist (including those without `previewUrl`).
3. Shuffle the pool using Fisher-Yates.
4. Pick the first 3 distinct tracks (distinct by `title + artist` pair).
5. If the pool has fewer than 3 eligible tracks, the config validator at session creation prevents this scenario (playlist must have ≥ 4 tracks; Req 2.2).
6. Combine correct + 3 incorrect options, shuffle again, return.

---

## Spotify Token Management

The host's Spotify access token is stored on the `Session` object. The backend refreshes it automatically before any Spotify API call if `expiresAt - Date.now() < 60_000`. If the refresh fails mid-game, the backend logs the error and continues (tracks were already fetched at session creation; the token is no longer needed during gameplay).

Token flow:
1. `GET /auth/login` → redirect to Spotify
2. `GET /auth/callback` → exchange code, store tokens, redirect to frontend with a one-time `authToken`
3. `POST /auth/token` → frontend claims Spotify `accessToken` (for playlist API calls)
4. `POST /api/sessions` → backend stores Spotify tokens on the Session, fetches all tracks

After step 4, the frontend's copy of the access token is used only for `GET /api/playlists` and `GET /api/playlists/:id/tracks`. The backend retains its own copy for token refresh if needed.

---

## Room Code Generation

```typescript
function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no ambiguous chars (0/O, 1/I)
  let code: string;
  do {
    code = Array.from({ length: 6 }, () =>
      chars[Math.floor(Math.random() * chars.length)]
    ).join('');
  } while (sessionStore.has(code));
  return code;
}
```

---

## Session Cleanup

A `setInterval` runs every 10 minutes on the server and removes sessions where `Date.now() - session.lastActivityAt > SESSION_TTL_MS`. This prevents unbounded memory growth on a long-running server. Active WebSocket connections in a cleaned-up room receive a `SESSION_ENDED` event.

---

## Deployment

### Frontend (e.g. Vercel / Netlify)

Build output: `dist/` from `vite build`

Required env vars at build time:
```
VITE_API_BASE_URL=https://your-backend.example.com
VITE_SPOTIFY_CLIENT_ID=...
```

`vercel.json` / `netlify.toml` rewrites all routes to `index.html` for client-side routing.

### Backend (e.g. Railway / Render / Fly.io)

```dockerfile
FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY dist/ ./dist/
EXPOSE 3001
CMD ["node", "dist/index.js"]
```

Required env vars at runtime:
```
SPOTIFY_CLIENT_ID=...
SPOTIFY_CLIENT_SECRET=...
SPOTIFY_REDIRECT_URI=https://your-backend.example.com/auth/callback
FRONTEND_URL=https://your-frontend.example.com
PORT=3001
```

CORS is configured to allow only `FRONTEND_URL`. Socket.io is configured with the same CORS origin.

---

## Key Trade-offs

| Decision | Chosen | Alternative | Reason |
|---|---|---|---|
| Session storage | In-memory Map | Redis / Postgres | No persistence needed; avoids infra complexity |
| Timer authority | Server-side interval | Client-side | Prevents clock drift between players |
| Audio delivery | Direct from Spotify CDN | Proxied via server | Avoids server bandwidth cost; Spotify CDN is fast |
| Auth flow | Backend-driven OAuth | Implicit grant (PKCE) | Keeps client secret off browser; safer |
| Frontend framework | React + Vite | Next.js | Static export is simpler; no SSR needed |
| Real-time protocol | Socket.io | Raw WebSocket | Built-in reconnection, rooms, and fallback transports |

---

## Components and Interfaces

### Frontend Components

| Component | Props / Interface | Responsibility |
|---|---|---|
| `LandingPage` | — | Shows login button if unauthenticated; join link |
| `SpotifyCallback` | — | Calls `POST /auth/token`, stores token, redirects to `/host/playlists` |
| `PlaylistSelectPage` | — | Fetches and renders playlist list; enforces ≥4 track filter |
| `ConfigurePage` | `playlist: PlaylistMeta` | Renders config form with validation; calls `POST /api/sessions` |
| `LobbyPage` | `roomCode: string` | Displays room code and player list; "Start Game" button for host |
| `JoinPage` | — | Room code + display name form; emits `JOIN_SESSION` |
| `GamePage` | — | Orchestrates round playback, timer, and guess UI |
| `AudioPlayer` | `previewUrl: string \| null` | Hidden `<audio>` element; plays/stops on prop change |
| `CountdownTimer` | `remainingTime: number` | Renders seconds countdown |
| `GuessForm` | `onSubmit`, `disabled: boolean` | Free-text title + artist inputs |
| `MCQOptions` | `options: MCQOption[]`, `onSelect`, `disabled: boolean` | 4 option buttons |
| `RoundResultsPage` | — | Correct answer reveal + per-round scores + leaderboard |
| `FinalResultsPage` | — | Final leaderboard with winner highlight; Play Again / Leave |

### Backend Module Interfaces

```typescript
// sessionManager.ts
interface SessionManager {
  create(config: SessionConfig, tracks: Track[], hostSocketId: string, token: string): Session;
  get(roomCode: string): Session | undefined;
  delete(roomCode: string): void;
  cleanup(): void; // removes TTL-expired sessions
}

// roundEngine.ts
interface RoundEngine {
  startRound(session: Session, io: Server): void;
  endRound(session: Session, io: Server): void;
}

// scorer.ts
interface Scorer {
  score(guess: Guess, correctTrack: Track, timeLimit: number, mode: SessionConfig['mode']): number;
}

// mcqGenerator.ts
interface MCQGenerator {
  generate(correctTrack: Track, allTracks: Track[]): MCQOption[];
}

// spotify/client.ts
interface SpotifyClient {
  getPlaylists(accessToken: string): Promise<PlaylistMeta[]>;
  getTracks(accessToken: string, playlistId: string): Promise<Track[]>;
  refreshToken(refreshToken: string): Promise<{ accessToken: string; expiresAt: number }>;
}
```

---

## Correctness Properties

These properties are enforced by the backend and are testable with property-based tests.

### Property 1: Score Non-Negativity
For any guess and any `timeLimit ∈ [5, 60]`, `score(guess) >= 0`.

**Validates: Requirements 9.1, 9.2, 9.3**

### Property 2: Score Upper Bound
For any guess with `remainingTime <= timeLimit`, `score(guess) <= 1000`.

**Validates: Requirements 9.1, 7.4**

### Property 3: MCQ Option Uniqueness
For any call to `mcqGenerator.generate`, the returned 4 options have distinct `title+artist` pairs.

**Validates: Requirements 8.1, 8.3**

### Property 4: MCQ Exactly One Correct
For any call to `mcqGenerator.generate`, exactly 1 option has `isCorrect === true`.

**Validates: Requirements 8.2**

### Property 5: No Repeated Tracks
Within a Session, no `Track.id` appears in `playedTrackIds` more than once across all rounds.

**Validates: Requirements 6.1**

### Property 6: Guess Finality
Once a Player's `currentGuess` is set for a round, it cannot be overwritten within that round.

**Validates: Requirements 7.6, 8.5**

### Property 7: Player Cap
`session.players.size` never exceeds 20 for any Session in `waiting` status.

**Validates: Requirements 4.5, 4.6**

### Property 8: Room Code Uniqueness
Two simultaneously active Sessions never share the same `roomCode`.

**Validates: Requirements 3.6**

### Property 9: Timer Monotonicity
`remainingTime` is strictly decreasing during a round (never increases).

**Validates: Requirements 6.4**

### Property 10: Leaderboard Ordering
The leaderboard emitted in `ROUND_ENDED` and `FINAL_RESULTS` is sorted by `score DESC, displayName ASC`.

**Validates: Requirements 10.3, 11.1**

---

## Error Handling

### Backend

| Scenario | Handling |
|---|---|
| Invalid `JOIN_SESSION` payload (missing fields, wrong format) | Emit `ERROR { code: 'ROOM_NOT_FOUND' \| 'ROOM_FULL' \| 'GAME_IN_PROGRESS' \| 'GAME_ENDED' \| 'NAME_TAKEN' }` to sender; do not modify state |
| `SUBMIT_GUESS` after round ended | Emit `ERROR { code: 'ROUND_EXPIRED' }` to sender |
| `SUBMIT_GUESS` when guess already submitted | Emit `ERROR { code: 'GUESS_ALREADY_SUBMITTED' }` to sender |
| `START_GAME` with 0 players | Emit `ERROR { code: 'INSUFFICIENT_PLAYERS' }` to host |
| `START_GAME` from non-host socket | Emit `ERROR { code: 'NOT_HOST' }` to sender |
| Spotify API error during playlist fetch | Return HTTP 502 with `{ error: 'spotify_error', message }` |
| Spotify API error during track fetch at session creation | Return HTTP 502; session is not created |
| No eligible tracks remaining mid-game | Emit `SESSION_ENDED { reason: 'insufficient_previews' }` to all; mark session `finished` |
| Uncaught exception in Express handler | 500 response; logged to stderr |
| Socket disconnection during active round | Mark player `connected: false`; award 0 points at round end if not reconnected |

### Frontend

| Scenario | Handling |
|---|---|
| `POST /auth/token` fails | Redirect to `/` with error state; show "Login failed" message |
| `GET /api/playlists` fails | Show inline error + retry button on `PlaylistSelectPage` |
| `POST /api/sessions` returns 400 | Show validation error message on `ConfigurePage` |
| WebSocket `ERROR` event received | Show toast/inline error message; do not navigate away |
| `SESSION_ENDED` received | Show reason message; navigate to landing page after 3 seconds |
| Audio preview fails to load | Log warning; game continues (players still see timer and can guess) |

---

## Testing Strategy

### Unit Tests (Vitest on backend)

- `scorer.ts`: property-based tests for score non-negativity, upper bound, partial match, and zero for no guess. Use fast-check to generate arbitrary `remainingTime ∈ [0, 60]` and `timeLimit ∈ [5, 60]`.
- `mcqGenerator.ts`: property-based tests for option count (always 4), uniqueness, and exactly-one-correct invariants across shuffled track pools.
- `sessionManager.ts`: unit tests for create, get, delete, and TTL cleanup.
- `roundEngine.ts`: unit tests for track selection (no repeats), MCQ generation call, and timer tick behavior using fake timers.

### Integration Tests (Supertest + Socket.io-client)

- Full OAuth callback flow: mock Spotify token endpoint, assert `authToken` issued and claimable once.
- Session creation: valid and invalid config, assert 400 on out-of-range values.
- Full game loop: single session, 2 simulated players, 2 rounds in free-text mode — assert correct `ROUND_ENDED` payloads and final leaderboard order.
- Reconnection: drop player socket mid-round, reconnect, assert score restored and round guess not restored.
- Player cap: 20 players joined, 21st receives `ROOM_FULL`.

### End-to-End Tests (Playwright)

- Host login → playlist select → configure → lobby (verify room code displayed).
- Player joins with valid room code → appears in host's lobby list.
- Full round: audio plays, timer counts down, free-text guess accepted, correct answer revealed.
- MCQ round: 4 options displayed, single selection locks in, correct answer highlighted.
- Final results: winner highlighted, "Play Again" navigates host to playlist page.
