# Requirements Document

## Introduction

A web application that transforms Spotify playlists into multiplayer music quizzes. A host selects a Spotify playlist, configures the quiz settings, and invites friends to join via a shareable link or room code. The app plays audio clips from songs in the playlist; players must guess the song title and artist within a time limit. Guessing can be configured as free-text entry or multiple-choice (MCQ). Points are awarded for correct answers and displayed on a live leaderboard.

## Glossary

- **Host**: The user who creates and controls the quiz session.
- **Player**: A participant who joins and plays in a quiz session.
- **Session**: A single quiz game instance, identified by a unique room code.
- **Room_Code**: A short 6-character alphanumeric code that Players use to join a Session.
- **Playlist**: A Spotify playlist selected by the Host as the source of quiz songs.
- **Round**: One song played during a Session, during which all Players submit a guess.
- **Clip**: The audio excerpt of a song played to Players during a Round.
- **Guess**: A Player's submitted answer for a Round, consisting of a song title and/or artist.
- **Free_Text_Mode**: A guessing mode where Players type their answers.
- **MCQ_Mode**: A guessing mode where Players select from four answer options.
- **Leaderboard**: A ranked display of Player scores within a Session.
- **Spotify_API**: The external Spotify Web API used to retrieve playlist and track data.
- **Audio_Preview**: The 30-second preview URL provided by the Spotify API for a track.
- **Score**: The cumulative points a Player has earned across all Rounds in a Session.

---

## Requirements

### Requirement 1: Spotify Authentication

**User Story:** As a Host, I want to log in with my Spotify account, so that the app can access my playlists.

#### Acceptance Criteria

1. IF no active authenticated Session exists, THE App SHALL provide a "Login with Spotify" button on the landing page.
2. WHEN a user clicks "Login with Spotify", THE App SHALL redirect the user to Spotify's OAuth 2.0 authorization page with the `playlist-read-private` and `playlist-read-collaborative` scopes.
3. WHEN Spotify redirects back with a valid authorization code, THE App SHALL exchange it for an access token and store it for the Session.
4. IF Spotify returns an authorization error or the redirect contains no valid authorization code, THEN THE App SHALL clear any partially established Session state, display an error message indicating login failure, and return the user to the landing page.
5. WHILE a valid access token is held, THE App SHALL include it in all Spotify_API requests.
6. WHEN a stored access token expires, THE App SHALL automatically attempt to refresh it; IF the refresh fails, THEN THE App SHALL clear the Session state and redirect the user to the landing page.

---

### Requirement 2: Playlist Selection

**User Story:** As a Host, I want to browse and select one of my Spotify playlists, so that the quiz uses songs I have chosen.

#### Acceptance Criteria

1. WHEN the Host navigates to the playlist selection screen, THE App SHALL fetch and display the Host's Spotify playlists, showing each playlist's name and track count.
2. THE App SHALL only display playlists that contain at least 4 tracks.
3. WHEN a Host selects a playlist, THE App SHALL store the playlist as the source for the Session.
4. IF the Spotify_API returns an error during playlist retrieval, THEN THE App SHALL display an error message indicating that playlist retrieval failed and show a retry button that re-attempts the fetch.

---

### Requirement 3: Quiz Configuration

**User Story:** As a Host, I want to configure quiz settings before starting, so that the game matches the experience I want.

#### Acceptance Criteria

1. THE App SHALL allow the Host to set the number of Rounds to a value between 1 and the total number of tracks in the selected Playlist (inclusive).
2. THE App SHALL allow the Host to set the time limit per Round to a value between 5 and 60 seconds (inclusive).
3. THE App SHALL allow the Host to select the guessing mode as either Free_Text_Mode or MCQ_Mode.
4. IF the selected Playlist contains 10 or more tracks, THE App SHALL apply default settings of 10 Rounds, 30 seconds per Round, and Free_Text_Mode when the Host does not change them; IF the selected Playlist contains fewer than 10 tracks, THEN THE App SHALL default the number of Rounds to the total track count.
5. IF the Host submits a configuration with the number of Rounds outside the allowed range or time limit outside the 5–60 second range, THEN THE App SHALL display a validation error and prevent session creation.
6. WHEN the Host submits a valid configuration, THE App SHALL generate a unique 6-character alphanumeric Room_Code and create the Session.

---

### Requirement 4: Session Joining

**User Story:** As a Player, I want to join a quiz session using a room code, so that I can play with friends without needing a Spotify account.

#### Acceptance Criteria

1. THE App SHALL provide a join page where a user can enter a Room_Code (exactly 6 alphanumeric characters) and a display name (1–20 characters).
2. WHEN a user submits a valid 6-character alphanumeric Room_Code matching an active Session in waiting state, and a display name between 1 and 20 characters, THE App SHALL add the user to the Session as a Player.
3. IF a user submits a Room_Code that does not match any active Session, THEN THE App SHALL display the message "Room not found. Please check the code and try again."
4. IF a user submits an empty display name or a display name exceeding 20 characters, THEN THE App SHALL display a validation error describing the 1–20 character rule and prevent joining.
5. THE App SHALL allow up to 20 Players to join a single Session.
6. IF a 21st Player attempts to join a Session that already has 20 Players, THEN THE App SHALL display the message "This room is full."
7. WHEN a new Player joins, THE App SHALL update the lobby player list for all current participants within 2 seconds.
8. IF a user attempts to join a Session that is in progress or has ended, THEN THE App SHALL display an error message indicating that the session has already started or ended, and prevent joining.

---

### Requirement 5: Lobby and Game Start

**User Story:** As a Host, I want to see who has joined and start the game when ready, so that all Players begin simultaneously.

#### Acceptance Criteria

1. WHEN a Session is created, THE App SHALL display a lobby screen to the Host showing the Room_Code and the list of joined Players.
2. WHEN a Player joins the Session, THE App SHALL update the lobby player list for all current participants within 500ms.
3. WHEN a Player leaves the Session lobby, THE App SHALL update the lobby player list for all current participants within 500ms.
4. IF the Host clicks "Start Game" and at least 1 Player has joined, WHEN the Host clicks "Start Game", THE App SHALL transition all participants from the lobby screen to Round 1 within 500ms.
5. IF the Host clicks "Start Game" with 0 Players joined, THEN THE App SHALL display the message "At least one player must join before starting."
6. IF a Player attempts to join a Session that has already started, THEN THE App SHALL prevent the join and display an error message indicating the game is in progress.

---

### Requirement 6: Round Playback

**User Story:** As a Player, I want to hear a song clip and see a countdown timer, so that I know how much time I have to guess.

#### Acceptance Criteria

1. WHEN a Round begins, THE App SHALL select a song from the Playlist that has not been played in the current Session.
2. WHEN a Round begins, THE App SHALL play the Audio_Preview of the selected song from its start position to all Players.
3. WHEN a Round begins, THE App SHALL display a countdown timer initialized to the configured time limit.
4. WHILE a Round is in progress, THE Countdown_Timer SHALL decrement by 1 second each second.
5. WHEN the countdown reaches 0, THE App SHALL stop accepting Guesses for that Round and stop audio playback.
6. IF a track in the Playlist has no Audio_Preview available, THEN THE App SHALL skip that track and select the next eligible track; IF no eligible tracks remain, THEN THE App SHALL end the Session and notify all participants that the game ended due to insufficient previews.

---

### Requirement 7: Free-Text Guessing

**User Story:** As a Player in Free_Text_Mode, I want to type my guess for the song title and artist, so that I can score points.

#### Acceptance Criteria

1. WHERE Free_Text_Mode is configured, THE App SHALL display a text input field for the song title and a separate text input field for the artist name.
2. WHERE Free_Text_Mode is configured, WHEN a Player submits a Guess with at least one non-empty field and the countdown has not reached 0, THE App SHALL accept and store that Guess.
3. WHERE Free_Text_Mode is configured, IF a Player attempts to submit a Guess after the countdown has reached 0, THEN THE App SHALL reject the submission and display an error indicating that time has expired.
4. WHERE Free_Text_Mode is configured, WHEN a Player submits a Guess, THE Scorer SHALL award full points (per the Requirement 9 formula with base_points = 1000) when the submitted title matches the correct title and the submitted artist matches the correct artist, using case-insensitive and leading/trailing-whitespace-insensitive comparison.
5. WHERE Free_Text_Mode is configured, WHEN a Player submits a Guess, THE Scorer SHALL award half points (per the Requirement 9 formula with base_points = 500) when only the song title matches or only the artist name matches.
6. WHERE Free_Text_Mode is configured, IF a Player attempts to submit a second Guess in the same Round, THEN THE App SHALL reject the submission and display an error indicating that only one guess is allowed per round.
7. WHERE Free_Text_Mode is configured, WHEN a Player submits a Guess or the countdown reaches 0, THE App SHALL disable both input fields for that Player for the remainder of the Round.

---

### Requirement 8: Multiple-Choice Guessing

**User Story:** As a Player in MCQ_Mode, I want to select from four answer options, so that I can guess even if I can't recall the exact title.

#### Acceptance Criteria

1. WHERE MCQ_Mode is configured, WHEN a Round begins, THE App SHALL display exactly 4 distinct answer options, each showing both a unique song title and artist name.
2. WHERE MCQ_Mode is configured, THE App SHALL ensure exactly 1 of the 4 options is the correct answer for the current Round.
3. WHERE MCQ_Mode is configured, THE App SHALL generate the 3 incorrect options from other tracks in the Playlist, ensuring each incorrect option is distinct from the correct answer and from every other incorrect option.
4. WHERE MCQ_Mode is configured, WHEN a Player selects an option, THE Scorer SHALL award full points (per the Requirement 9 formula with base_points = 1000) if the selected option is the correct answer, or 0 points if it is incorrect.
5. WHERE MCQ_Mode is configured, WHEN a Player selects an option, that selection is final and cannot be changed; THE App SHALL allow each Player to select only one option per Round.
6. WHERE MCQ_Mode is configured, IF the Playlist contains fewer than 4 tracks with Audio_Preview available, THEN THE App SHALL generate remaining incorrect options using track titles and artists from the Playlist without Audio_Preview, while still ensuring all 4 options are distinct.

---

### Requirement 9: Scoring

**User Story:** As a Player, I want to earn more points for guessing faster, so that speed is rewarded.

#### Acceptance Criteria

1. THE Scorer SHALL calculate a Player's points for a Round using the formula: `floor(base_points × (remaining_time / total_time))`, where `base_points` is 1000 for a full correct answer, `remaining_time` is the number of seconds left on the countdown when the Guess was submitted, and `total_time` is the configured time limit for the Round.
2. WHERE Free_Text_Mode is configured, THE Scorer SHALL calculate partial-match points as: `floor(500 × (remaining_time / total_time))`.
3. WHEN a Player does not submit a Guess before the countdown reaches 0, THE Scorer SHALL award 0 points for that Round.
4. THE Scorer SHALL add the Round points to the Player's cumulative Score after each Round.

---

### Requirement 10: Round Results

**User Story:** As a Player, I want to see the correct answer and scores after each round, so that I know how I'm doing.

#### Acceptance Criteria

1. WHEN the countdown reaches 0 or all Players have submitted a Guess, THE App SHALL reveal the correct song title and artist to all Players.
2. WHEN the Round results screen is displayed, THE App SHALL show the points each Player earned in that Round alongside the Round results.
3. WHEN the Round results screen is displayed, THE App SHALL display the current Leaderboard ranked by cumulative Score in descending order; Players with equal cumulative Scores SHALL be ranked alphabetically by display name.
4. WHEN the Host clicks "Next Round", THE App SHALL begin the next Round for all participants.
5. WHEN the final Round's results are displayed, THE App SHALL show a "View Final Results" button to the Host instead of "Next Round".

---

### Requirement 11: Final Results

**User Story:** As a Player, I want to see the final leaderboard at the end of the quiz, so that I know who won.

#### Acceptance Criteria

1. WHEN all Rounds have been completed, THE App SHALL display the final Leaderboard showing all Players ranked by total Score in descending order.
2. THE App SHALL highlight all Players who share the highest Score as winners.
3. THE App SHALL display each Player's total Score and rank on the final Leaderboard.
4. WHILE the final results screen is displayed, THE App SHALL show a "Play Again" button to the Host only; WHEN the Host clicks "Play Again", THE App SHALL return the Host to the playlist selection screen and clear the Session state.
5. WHILE the final results screen is displayed, THE App SHALL show a "Leave" button to Players; WHEN a Player clicks "Leave", THE App SHALL remove that Player from the Session and return them to the landing page.
6. WHEN the Host clicks "Play Again", THE App SHALL return all remaining connected Players to the landing page.

---

### Requirement 12: Real-Time Synchronization

**User Story:** As a Player, I want all game events to stay in sync across all devices, so that everyone sees the same state at the same time.

#### Acceptance Criteria

1. THE App SHALL use WebSockets or an equivalent real-time protocol to synchronize game state across all connected clients.
2. WHEN the Host advances the game (starts a Round, moves to results, starts next Round), THE App SHALL propagate the new state to all Players within 500ms, measured under a network baseline of round-trip latency ≤ 200ms and 0% packet loss.
3. IF a Player's connection drops during an active Session, THEN THE App SHALL allow the Player to rejoin using the same Room_Code and display name while the Session is still active, restoring their cumulative Score (but not any in-progress Round Guess).
4. IF a Player attempts to rejoin with a display name that is already in use by a different active Player in the Session, THEN THE App SHALL reject the rejoin and display an error message indicating the name conflict.
5. IF a Player's connection drops and does not reconnect before a Round ends, THEN THE Scorer SHALL award 0 points to that Player for that Round.

---

### Requirement 13: Deployability

**User Story:** As a Host, I want to deploy the app to a public URL, so that friends can join from anywhere without installing anything.

#### Acceptance Criteria

1. THE App SHALL be deployable as a web application accessible via the current and previous major release of Chrome, Firefox, Safari, and Edge without plugins or native app installation.
2. THE App SHALL provide a configuration mechanism for setting the Spotify OAuth client ID, redirect URI, and backend API base URL via environment variables.
3. THE App SHALL serve the frontend as pre-built static assets requiring no server-side rendering, compatible with standard static hosting platforms (e.g., Vercel, Netlify, or an S3-compatible host).
4. THE App SHALL provide a backend service deployable as a Node.js-compatible server or container, with the listening port configurable via an environment variable.
