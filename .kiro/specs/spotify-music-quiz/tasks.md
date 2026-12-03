# Implementation Plan: Spotify Music Quiz

## Overview

This plan builds the Spotify Music Quiz app in 22 tasks across 11 waves. The backend foundation (types, config, OAuth, Spotify API, session management, WebSocket infrastructure) is built first. Game logic (round engine, scorer, MCQ generator, game handlers, reconnection) follows. The frontend is built in parallel with the backend game logic once the scaffold and routing are in place. Property-based tests and deployment artifacts complete the work.

## Task Dependency Graph

```json
{
  "waves": [
    { "wave": 1, "tasks": [1, 22] },
    { "wave": 2, "tasks": [2] },
    { "wave": 3, "tasks": [3, 6] },
    { "wave": 4, "tasks": [4, 7] },
    { "wave": 5, "tasks": [5, 8, 14] },
    { "wave": 6, "tasks": [9, 10, 11, 15] },
    { "wave": 7, "tasks": [12, 13, 16, 21] },
    { "wave": 8, "tasks": [17] },
    { "wave": 9, "tasks": [18] },
    { "wave": 10, "tasks": [19] },
    { "wave": 11, "tasks": [20] }
  ]
}
```

## Tasks

- [ ] 1. Scaffold monorepo with client and server packages
  - Create a monorepo root with two workspaces: `client/` (React + Vite + TypeScript + Tailwind) and `server/` (Node.js + TypeScript + Express + Socket.io)
  - Add root `package.json` with `dev`, `build`, and `test` scripts that run both workspaces
  - Configure TypeScript (`tsconfig.json`) for both packages with strict mode enabled
  - Add `.env.example` files to both `client/` and `server/` documenting all required environment variables
  - Add `eslint` and `prettier` configs shared across both packages
  - **Requirements:** 13.3, 13.4

- [ ] 2. Define shared types and backend configuration module
  - Create `server/src/types.ts` with all shared interfaces: `Session`, `SessionConfig`, `Player`, `Track`, `RoundState`, `Guess`, `MCQOption`, `PlaylistMeta`, `LeaderboardEntry`
  - Create `server/src/config.ts` that reads and validates all required env vars (`SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SPOTIFY_REDIRECT_URI`, `FRONTEND_URL`, `PORT`, `SESSION_TTL_MS`) at startup, throwing a descriptive error if any required var is missing
  - Export typed constants for all WebSocket event names (client→server and server→client) as a const enum or object to avoid magic strings
  - **Requirements:** 13.2, 13.4

- [ ] 3. Implement Spotify OAuth backend routes
  - Create `server/src/routes/auth.ts` with `GET /auth/login` that builds the Spotify OAuth authorize URL with `playlist-read-private` and `playlist-read-collaborative` scopes and redirects the browser
  - Implement `GET /auth/callback` that exchanges the authorization code for access + refresh tokens via Spotify's token endpoint; on success, store tokens in a temporary in-memory map keyed by a random single-use `authToken` with a 60-second TTL, then redirect to `FRONTEND_URL/callback?authToken=<token>`; on error, redirect to `FRONTEND_URL/?error=auth_failed`
  - Implement `POST /auth/token` that accepts `{ authToken }`, returns `{ accessToken, expiresAt }`, and deletes the entry (single-use)
  - Write unit tests mocking the Spotify token endpoint: valid code exchange, error redirect, single-use enforcement
  - **Requirements:** 1.2, 1.3, 1.4

- [ ] 4. Implement Spotify playlist and track API routes
  - Create `server/src/spotify/client.ts` with `getPlaylists(accessToken)` and `getTracks(accessToken, playlistId)` functions that call the Spotify Web API, handling pagination for playlists and tracks
  - `getPlaylists` returns only playlists with `trackCount >= 4`; include `id`, `name`, `trackCount`, `imageUrl`
  - `getTracks` returns all tracks mapped to `{ id, title, artist, previewUrl: string | null }`; artist is the first artist name
  - Create `GET /api/playlists` and `GET /api/playlists/:playlistId/tracks` Express routes that authenticate via `Authorization: Bearer` header, call the Spotify client, and return 502 with `{ error: 'spotify_error' }` on API failure
  - Write unit tests for the route handlers mocking the Spotify client
  - **Requirements:** 2.1, 2.2, 2.4

- [ ] 5. Implement session creation REST endpoint
  - Create `POST /api/sessions` in `server/src/routes/sessions.ts` that accepts `{ playlistId, config: { totalRounds, timeLimit, mode } }` with `Authorization: Bearer` header
  - Validate config: `totalRounds` must be between 1 and the playlist's track count (inclusive); `timeLimit` must be between 5 and 60 (inclusive); `mode` must be `'free_text'` or `'mcq'`; return 400 with a descriptive error on failure
  - Fetch all tracks for the playlist via the Spotify client and store them on the session
  - Call `sessionManager.create(...)` to generate a unique 6-character alphanumeric room code and store the session; return `{ roomCode }`
  - Apply default logic: if `totalRounds` is not provided and playlist has ≥10 tracks default to 10; if fewer than 10 tracks default to track count; `timeLimit` defaults to 30; `mode` defaults to `'free_text'`
  - Write unit and integration tests for valid creation, out-of-range validation, and Spotify error handling
  - **Requirements:** 3.1, 3.2, 3.3, 3.4, 3.5, 3.6

- [ ] 6. Implement in-memory session manager
  - Create `server/src/socket/sessionManager.ts` with a `Map<string, Session>` store
  - Implement `create`, `get`, `delete`, and `generateRoomCode` (6-char alphanumeric, no ambiguous characters 0/O/1/I, collision-safe loop)
  - Implement `cleanup()` that removes sessions where `Date.now() - session.lastActivityAt > SESSION_TTL_MS` and emits `SESSION_ENDED { reason: 'timeout' }` to any connected sockets in those rooms
  - Start a `setInterval` calling `cleanup()` every 10 minutes when the module is loaded
  - Write unit tests: create/get/delete lifecycle, room code uniqueness across concurrent creates, TTL cleanup removes correct sessions
  - **Requirements:** 3.6, 12.3

- [ ] 7. Set up Express server entry point and Socket.io infrastructure
  - Create `server/src/index.ts` that creates an Express app, attaches Socket.io, configures CORS to allow only `FRONTEND_URL`, and starts listening on `PORT`
  - Register all REST route files (`/auth`, `/api/playlists`, `/api/sessions`)
  - Create `server/src/socket/index.ts` that sets up the Socket.io `connection` handler and delegates to lobby, game, and reconnection handler modules
  - Add global error handler middleware for unhandled Express errors (log to stderr, return 500)
  - **Requirements:** 12.1, 13.4

- [ ] 8. Implement lobby WebSocket handlers
  - In `server/src/socket/lobbyHandlers.ts`, handle `JOIN_SESSION`: validate room code (6 alphanumeric chars), validate display name (1–20 chars), check session status (`waiting` only), check player cap (≤20), check name uniqueness; on success add player to session, join socket to Socket.io room, emit `SESSION_JOINED` to joiner and `LOBBY_UPDATED` to all in room; emit appropriate `ERROR` codes on each failure
  - Handle `LEAVE_SESSION`: remove player from session, emit `LOBBY_UPDATED` to remaining players
  - Handle `START_GAME`: verify socket is host, verify ≥1 player connected; emit `GAME_STARTED` to all, then immediately call `roundEngine.startRound`; emit `ERROR { code: 'INSUFFICIENT_PLAYERS' }` if 0 players
  - On socket `disconnect`: mark player `connected: false`, emit `LOBBY_UPDATED` if in lobby phase
  - Write integration tests: join with valid/invalid code, join full room, join in-progress session, start with 0 players
  - **Requirements:** 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 12.1

- [ ] 9. Implement round engine
  - Create `server/src/game/roundEngine.ts` with `startRound(session, io)` that selects the next unplayed track with a `previewUrl` (skipping null-preview tracks); if no eligible tracks remain, emit `SESSION_ENDED { reason: 'insufficient_previews' }` to all and mark session `finished`
  - For MCQ mode, call `mcqGenerator.generate(track, session.tracks)` before emitting
  - Emit `ROUND_STARTED { roundNumber, previewUrl, remainingTime: timeLimit, options? }` to the room
  - Start a `setInterval` that decrements `round.remainingTime` by 1 each second and emits `TIMER_TICK { remainingTime }` to the room
  - When `remainingTime` reaches 0, call `endRound(session, io)`: clear the interval, calculate scores for players who did not guess (award 0), update cumulative scores, build leaderboard sorted by `score DESC, displayName ASC`, emit `ROUND_ENDED { correctAnswer, roundScores, leaderboard }` to all, mark `round.ended = true`
  - Also call `endRound` early when all connected players have submitted guesses
  - Write unit tests with fake timers: round starts, ticks, ends at 0; ends early on all-submitted; insufficient preview path
  - **Requirements:** 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 10.1, 10.2, 10.3

- [ ] 10. Implement scoring module
  - Create `server/src/game/scorer.ts` with `score(guess, correctTrack, timeLimit, mode)` function
  - For `free_text` mode: normalize title and artist (lowercase, trim whitespace); if both match return `floor(1000 × remainingTimeAtSubmit / timeLimit)`; if only one matches return `floor(500 × remainingTimeAtSubmit / timeLimit)`; if neither matches return 0
  - For `mcq` mode: accept `basePoints` (1000 or 0) as parameter, return `floor(basePoints × remainingTime / timeLimit)`
  - Write property-based tests (fast-check) verifying: score is always ≥ 0; score is always ≤ 1000; partial match score ≤ full match score; score = 0 when `remainingTime = 0`
  - **Requirements:** 7.4, 7.5, 8.4, 9.1, 9.2, 9.3

- [ ] 11. Implement MCQ option generator
  - Create `server/src/game/mcqGenerator.ts` with `generate(correctTrack, allTracks)` function
  - Build a pool of all tracks except the correct one; shuffle using Fisher-Yates
  - Pick the first 3 tracks whose `title+artist` pair differs from the correct answer and from each other
  - Combine correct + 3 incorrect into an array of `MCQOption` objects; shuffle the final array; return
  - If the pool has fewer than 3 distinct options (guard for edge cases), throw an error so session creation fails fast
  - Write property-based tests (fast-check): always returns exactly 4 options; exactly 1 has `isCorrect === true`; all 4 have distinct `title+artist` pairs; correct track always present
  - **Requirements:** 8.1, 8.2, 8.3, 8.6

- [ ] 12. Implement in-game WebSocket handlers
  - In `server/src/socket/gameHandlers.ts`, handle `SUBMIT_GUESS { roomCode, title, artist }`: check round exists and not ended; check player has not already guessed; check round timer not expired; score the guess via `scorer.score`; store guess on round; emit `GUESS_ACCEPTED {}` to submitting player; check if all connected players have guessed and call `endRound` early if so
  - Handle `SELECT_OPTION { roomCode, optionId }`: same guard checks (round active, not already guessed); look up option, compute score with `scorer.score` using `basePoints = isCorrect ? 1000 : 0`; store guess; emit `GUESS_ACCEPTED {}`; check all-guessed condition
  - Handle `NEXT_ROUND { roomCode }`: verify host, verify not last round; call `roundEngine.startRound`
  - Handle `VIEW_FINAL_RESULTS { roomCode }`: verify host, verify last round ended; emit `FINAL_RESULTS { leaderboard, winners }` where winners are all players sharing the highest score
  - On socket `disconnect` during active round: mark player `connected: false`; disconnected players receive 0 points at round end
  - Write integration tests for all guard conditions (double guess, expired timer, non-host control)
  - **Requirements:** 7.2, 7.3, 7.6, 7.7, 8.4, 8.5, 9.4, 10.4, 10.5, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 12.5

- [ ] 13. Implement player reconnection
  - In `server/src/socket/index.ts`, handle `REJOIN_SESSION { roomCode, displayName }`: find session by room code; verify session is `in_progress`; find existing player by `displayName`; if name not found emit `ERROR { code: 'ROOM_NOT_FOUND' }`; if name matches a different currently-connected player emit `ERROR { code: 'NAME_TAKEN' }`; otherwise update player's `socketId` to new socket, mark `connected: true`, rejoin Socket.io room, emit `SESSION_JOINED` to reconnected player and `PLAYER_REJOINED { displayName, score }` to all in room
  - Do NOT restore any in-progress round guess; the player receives 0 points for the current round
  - Write integration tests: reconnect with matching name restores score; reconnect with taken name rejected; reconnect after session ends rejected
  - **Requirements:** 12.3, 12.4, 12.5

- [ ] 14. Scaffold React frontend with routing and global state
  - Initialize Vite + React 18 + TypeScript project in `client/`; install and configure Tailwind CSS
  - Set up React Router v6 with all routes: `/`, `/callback`, `/host/playlists`, `/host/configure`, `/host/lobby`, `/join`, `/game`, `/results`
  - Create `client/src/context/AppContext.tsx` with `AppState` interface and `useReducer`-based store; expose via `useAppContext` hook
  - Create `client/src/socket/socketClient.ts` that instantiates a Socket.io client connecting to `VITE_API_BASE_URL`; export a singleton and a `useSocket` hook that subscribes to events and updates `AppContext`
  - Add a route guard that redirects unauthenticated users away from host-only routes to `/`
  - **Requirements:** 13.1, 13.3

- [ ] 15. Build landing page, Spotify auth flow, and callback page
  - Build `LandingPage` (`/`): show "Login with Spotify" button (redirects to `GET /auth/login`) when no token in context; show "Join a game" link to `/join`; show error message when `?error=auth_failed` is in the URL
  - Build `SpotifyCallback` (`/callback`): on mount, extract `authToken` from query string, `POST /auth/token` to claim access token, store `{ accessToken, expiresAt }` in `AppContext`, redirect to `/host/playlists`; on error, clear state and redirect to `/?error=auth_failed`
  - Implement token expiry check in `AppContext`: before any authenticated API call, if `Date.now() >= tokenExpiresAt` clear state and redirect to `/`
  - **Requirements:** 1.1, 1.3, 1.4, 1.6

- [ ] 16. Build playlist selection and quiz configuration pages
  - Build `PlaylistSelectPage` (`/host/playlists`): on mount fetch `GET /api/playlists`, display each playlist with name and track count; show error + retry button on API failure; on selection store in `AppContext` and navigate to `/host/configure`
  - Build `ConfigurePage` (`/host/configure`): show form with number-of-rounds input (bounds: 1 to playlist track count), time-limit input (5–60 seconds), and mode toggle (Free Text / MCQ); pre-fill with defaults (10 rounds or track count if <10, 30s, Free Text); validate on submit and show inline errors for out-of-range values; on valid submit `POST /api/sessions`, store `roomCode` in `AppContext`, navigate to `/host/lobby`
  - **Requirements:** 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6

- [ ] 17. Build lobby page for host and join page for players
  - Build `LobbyPage` (`/host/lobby`): display room code prominently; show real-time player list updated on `LOBBY_UPDATED` events; show "Start Game" button; on click emit `START_GAME`; show inline error "At least one player must join before starting." if `ERROR { code: 'INSUFFICIENT_PLAYERS' }` received
  - Build `JoinPage` (`/join`): show room code input (6 alphanumeric chars) and display name input (1–20 chars); validate both fields with inline errors; on valid submit emit `JOIN_SESSION`; on `SESSION_JOINED` navigate to `/game`; show appropriate error messages for `ROOM_NOT_FOUND`, `ROOM_FULL`, `GAME_IN_PROGRESS`, `GAME_ENDED`, `NAME_TAKEN`
  - Both pages listen for `SESSION_ENDED` and redirect to `/` with an informational message
  - **Requirements:** 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6

- [ ] 18. Build game page with audio player, timer, and guess UI
  - Build `GamePage` (`/game`): subscribe to `ROUND_STARTED`, `TIMER_TICK`, `ROUND_ENDED`, `FINAL_RESULTS`, `SESSION_ENDED` events and update local state accordingly
  - Build `AudioPlayer`: hidden `<audio>` element; set `src` to `previewUrl` on `ROUND_STARTED` and call `.play()`; stop and clear `src` on `ROUND_ENDED`
  - Build `CountdownTimer`: renders `remainingTime` from `TIMER_TICK` events; visually highlights when ≤5 seconds remain
  - Build `GuessForm` (Free Text mode): title and artist text inputs; submit button; disable both inputs after submission or when `ROUND_ENDED` received; show "Time has expired" error on `ERROR { code: 'ROUND_EXPIRED' }`; show "Only one guess allowed" on `ERROR { code: 'GUESS_ALREADY_SUBMITTED' }`; on submit emit `SUBMIT_GUESS`
  - Build `MCQOptions` (MCQ mode): render 4 option buttons; disable all after selection; on click emit `SELECT_OPTION`; selection is visually locked immediately on click
  - **Requirements:** 6.2, 6.3, 6.4, 6.5, 7.1, 7.2, 7.3, 7.6, 7.7, 8.1, 8.2, 8.3, 8.4, 8.5

- [ ] 19. Build round results page
  - After `ROUND_ENDED` is received on `GamePage`, render an inline results panel showing: correct song title and artist; each player's display name and points earned this round; full leaderboard sorted by cumulative score descending, ties broken alphabetically
  - Show "Next Round" button to host only; on click emit `NEXT_ROUND`
  - Show "View Final Results" button to host instead of "Next Round" when this was the last round; on click emit `VIEW_FINAL_RESULTS`
  - Players see the results panel but no advance button
  - **Requirements:** 10.1, 10.2, 10.3, 10.4, 10.5

- [ ] 20. Build final results page
  - On `FINAL_RESULTS` event, show full leaderboard ranked by total score descending; highlight all players sharing the highest score with a visual winner indicator; display each player's rank and total score
  - Show "Play Again" button to host only; on click emit `LEAVE_SESSION`, clear `AppContext` session state, navigate to `/host/playlists`
  - Show "Leave" button to players only; on click emit `LEAVE_SESSION`, clear `AppContext` session state, navigate to `/`
  - On "Play Again" the server emits `SESSION_ENDED` to remaining players who navigate to `/`
  - **Requirements:** 11.1, 11.2, 11.3, 11.4, 11.5, 11.6

- [ ] 21. Write property-based and integration tests
  - Set up Vitest in `server/`; install fast-check for property-based testing
  - Write PBT for `scorer.ts`: generate arbitrary `remainingTime ∈ [0, 60]` and `timeLimit ∈ [5, 60]`, assert score ∈ [0, 1000]; assert partial ≤ full; assert 0 when no match
  - Write PBT for `mcqGenerator.ts`: generate arbitrary track pools of size 4–50, assert 4 options returned, exactly 1 correct, all distinct
  - Write integration tests using Supertest for all REST endpoints: auth flow (mocked Spotify), playlist fetch, session creation with valid/invalid configs
  - Write Socket.io integration tests using `socket.io-client` in test: full lobby join → start → round → guess → results flow; reconnection scenario; player cap; double-guess rejection
  - **Requirements:** 9.1, 9.2, 8.1, 8.2, 8.3, 7.4, 7.5

- [ ] 22. Configure deployment artifacts
  - Add `vercel.json` to `client/` with a catch-all rewrite rule routing all paths to `index.html` for client-side routing; frontend deploys to Vercel
  - Add `Dockerfile` to `server/` using `node:20-alpine`, copying only production build output and running `node dist/index.js`; backend deploys to Fly.io
  - Add `fly.toml` to `server/` configuring the app name, region (`iad` or closest), internal port (3001), HTTP service with `force_https = true`, and a health check on `/health`
  - Add a `GET /health` endpoint to the Express server that returns `200 OK` for Fly.io health checks
  - Add `docker-compose.yml` at the repo root for local development with both services and a shared `.env` file
  - Document all required environment variables for both frontend and backend in `README.md` with deployment steps: `fly launch`, `fly secrets set`, `vercel --prod`, and instructions for registering a Spotify app and whitelisting the Fly.io redirect URI
  - **Requirements:** 13.1, 13.2, 13.3, 13.4

## Notes

- Tasks 1 and 22 can run in parallel in wave 1 since deployment config is independent of implementation.
- The backend game logic (Tasks 9–13) and frontend pages (Tasks 15–20) are built in parallel across waves 6–11.
- Property-based tests (Task 21) are written after the scorer and MCQ generator are complete but before the frontend game page, so test failures can be caught before the UI integration.
- All Spotify API credentials must be registered at [developer.spotify.com](https://developer.spotify.com) before running the app. The redirect URI in the Spotify app settings must exactly match `SPOTIFY_REDIRECT_URI`.
- Audio preview availability varies by Spotify market and track. Playlists with many tracks lacking previews will end sessions early; this is expected behavior per Requirement 6.6.
