import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, Server as HttpServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import { io as ioc, Socket as ClientSocket } from 'socket.io-client';
import { AddressInfo } from 'net';

// Ensure required env vars exist before importing config/sessionManager
process.env.SPOTIFY_CLIENT_ID = process.env.SPOTIFY_CLIENT_ID || 'test_client_id';
process.env.SPOTIFY_CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET || 'test_client_secret';
process.env.SPOTIFY_REDIRECT_URI = process.env.SPOTIFY_REDIRECT_URI || 'http://localhost:3001/auth/callback';
process.env.FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';

import { setupSocketHandlers } from '../index';
import { sessionStore } from '../sessionManager';
import { CLIENT_EVENTS, SERVER_EVENTS, Track } from '../../types';

const sampleTracks: Track[] = [
  { id: 't1', title: 'Track One', artist: 'Artist One', previewUrl: 'https://example.com/1.mp3' },
  { id: 't2', title: 'Track Two', artist: 'Artist Two', previewUrl: 'https://example.com/2.mp3' },
  { id: 't3', title: 'Track Three', artist: 'Artist Three', previewUrl: 'https://example.com/3.mp3' },
  { id: 't4', title: 'Track Four', artist: 'Artist Four', previewUrl: null },
];

function waitForEvent<T = any>(socket: ClientSocket, event: string, timeoutMs = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), timeoutMs);
    socket.once(event, (data: T) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

describe('Socket.io lobby, gameplay, and reconnection flow', () => {
  let httpServer: HttpServer;
  let io: SocketIOServer;
  let port: number;
  const openClients: ClientSocket[] = [];

  function connectClient(): ClientSocket {
    const client = ioc(`http://localhost:${port}`, { forceNew: true });
    openClients.push(client);
    return client;
  }

  beforeAll(async () => {
    httpServer = createServer();
    io = new SocketIOServer(httpServer);
    setupSocketHandlers(io);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => {
        port = (httpServer.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    for (const c of openClients) {
      c.disconnect();
    }
    await new Promise<void>((resolve) => {
      io.close(() => resolve());
    });
  });

  it('allows host to receive LOBBY_UPDATED, start game, receive ROUND_STARTED, score guesses, and end session', async () => {
    const hostToken = 'host-secret-123';
    const session = sessionStore.create(
      '',
      hostToken,
      { totalRounds: 1, timeLimit: 10, mode: 'free_text' },
      { id: 'pl1', name: 'Test Playlist', trackCount: 4, imageUrl: null },
      sampleTracks,
      '',
      '',
      0
    );

    const host = connectClient();
    await waitForEvent(host, 'connect');

    const hostLobbyPromise = waitForEvent<{ players: any[] }>(host, SERVER_EVENTS.LOBBY_UPDATED);
    host.emit(CLIENT_EVENTS.HOST_JOIN, { roomCode: session.roomCode, hostToken });
    const initialLobby = await hostLobbyPromise;
    expect(initialLobby.players).toEqual([]);

    const player = connectClient();
    await waitForEvent(player, 'connect');

    const hostSeesPlayerPromise = waitForEvent<{ players: any[] }>(host, SERVER_EVENTS.LOBBY_UPDATED);
    const playerJoinedPromise = waitForEvent<{ roomCode: string; displayName: string }>(
      player,
      SERVER_EVENTS.SESSION_JOINED
    );
    player.emit(CLIENT_EVENTS.JOIN_SESSION, { roomCode: session.roomCode, displayName: 'Alice' });

    const [hostLobbyUpdate, joinedPayload] = await Promise.all([hostSeesPlayerPromise, playerJoinedPromise]);
    expect(joinedPayload.displayName).toBe('Alice');
    expect(hostLobbyUpdate.players).toHaveLength(1);
    expect(hostLobbyUpdate.players[0].displayName).toBe('Alice');

    // Start game: both host and player must receive GAME_STARTED and ROUND_STARTED
    const hostRoundStarted = waitForEvent<{ roundNumber: number; previewUrl: string }>(
      host,
      SERVER_EVENTS.ROUND_STARTED
    );
    const playerRoundStarted = waitForEvent<{ roundNumber: number; previewUrl: string }>(
      player,
      SERVER_EVENTS.ROUND_STARTED
    );
    host.emit(CLIENT_EVENTS.START_GAME, { roomCode: session.roomCode, hostToken });

    const [hRound, pRound] = await Promise.all([hostRoundStarted, playerRoundStarted]);
    expect(hRound.roundNumber).toBe(1);
    expect(pRound.roundNumber).toBe(1);
    expect(pRound.previewUrl).toBeTruthy();

    // Find the active track to submit an exact guess
    const currentTrack = session.currentRound!.track;
    const roundEndedPromise = waitForEvent<{
      correctAnswer: { title: string; artist: string };
      roundScores: Record<string, number>;
      roundTimes: Record<string, number | null>;
    }>(host, SERVER_EVENTS.ROUND_ENDED);

    player.emit(CLIENT_EVENTS.SUBMIT_GUESS, {
      roomCode: session.roomCode,
      title: currentTrack.title,
      artist: currentTrack.artist,
    });

    const roundResults = await roundEndedPromise;
    expect(roundResults.correctAnswer.title).toBe(currentTrack.title);
    expect(roundResults.roundScores['Alice']).toBeGreaterThan(0);
    expect(roundResults.roundTimes['Alice']).toBeGreaterThan(0);

    // Host views final results
    const finalPromise = waitForEvent<{ winners: string[] }>(player, SERVER_EVENTS.FINAL_RESULTS);
    host.emit(CLIENT_EVENTS.VIEW_FINAL_RESULTS, { roomCode: session.roomCode });
    const finalResults = await finalPromise;
    expect(finalResults.winners).toEqual(['Alice']);

    // Host ends session -> player receives SESSION_ENDED
    const endedPromise = waitForEvent<{ reason: string }>(player, SERVER_EVENTS.SESSION_ENDED);
    host.emit(CLIENT_EVENTS.END_SESSION, { roomCode: session.roomCode, hostToken });
    const endedPayload = await endedPromise;
    expect(endedPayload.reason).toBe('host_ended');
    expect(sessionStore.get(session.roomCode)).toBeUndefined();
  });

  it('preserves guessed state and points when a player disconnects and rejoins mid-round', async () => {
    const hostToken = 'host-secret-rejoin';
    const session = sessionStore.create(
      '',
      hostToken,
      { totalRounds: 1, timeLimit: 15, mode: 'mcq' },
      { id: 'pl2', name: 'Rejoin Playlist', trackCount: 4, imageUrl: null },
      sampleTracks,
      '',
      '',
      0
    );

    const host = connectClient();
    const p1 = connectClient();
    const p2 = connectClient();
    await Promise.all([waitForEvent(host, 'connect'), waitForEvent(p1, 'connect'), waitForEvent(p2, 'connect')]);

    host.emit(CLIENT_EVENTS.HOST_JOIN, { roomCode: session.roomCode, hostToken });
    await waitForEvent(host, SERVER_EVENTS.LOBBY_UPDATED);

    p1.emit(CLIENT_EVENTS.JOIN_SESSION, { roomCode: session.roomCode, displayName: 'Bob' });
    await waitForEvent(p1, SERVER_EVENTS.SESSION_JOINED);

    p2.emit(CLIENT_EVENTS.JOIN_SESSION, { roomCode: session.roomCode, displayName: 'Carol' });
    await waitForEvent(p2, SERVER_EVENTS.SESSION_JOINED);

    const p1RoundPromise = waitForEvent<{ options: Array<{ id: string }> }>(p1, SERVER_EVENTS.ROUND_STARTED);
    host.emit(CLIENT_EVENTS.START_GAME, { roomCode: session.roomCode, hostToken });
    const roundData = await p1RoundPromise;

    const correctOptionId = session.currentRound!.track.id;
    expect(roundData.options.some((o) => o.id === correctOptionId)).toBe(true);

    // Bob submits correct option, then disconnects
    const guessAck = waitForEvent(p1, SERVER_EVENTS.GUESS_ACCEPTED);
    p1.emit(CLIENT_EVENTS.SELECT_OPTION, { roomCode: session.roomCode, optionId: correctOptionId });
    await guessAck;
    p1.disconnect();

    // Small wait for disconnect processing
    await new Promise((r) => setTimeout(r, 50));

    // Bob reconnects on a new socket via REJOIN_SESSION
    const p1Rejoined = connectClient();
    await waitForEvent(p1Rejoined, 'connect');

    const rejoinJoined = waitForEvent<{ displayName: string }>(p1Rejoined, SERVER_EVENTS.SESSION_JOINED);
    const rejoinRound = waitForEvent<{ roundNumber: number }>(p1Rejoined, SERVER_EVENTS.ROUND_STARTED);
    const rejoinGuessAccepted = waitForEvent(p1Rejoined, SERVER_EVENTS.GUESS_ACCEPTED);

    p1Rejoined.emit(CLIENT_EVENTS.REJOIN_SESSION, { roomCode: session.roomCode, displayName: 'Bob' });
    const [rjSession, rjRound] = await Promise.all([rejoinJoined, rejoinRound, rejoinGuessAccepted]);
    expect(rjSession.displayName).toBe('Bob');
    expect(rjRound.roundNumber).toBe(1);

    // Carol submits -> round ends and Bob still gets his points
    const roundEnded = waitForEvent<{ roundScores: Record<string, number> }>(p1Rejoined, SERVER_EVENTS.ROUND_ENDED);
    p2.emit(CLIENT_EVENTS.SELECT_OPTION, { roomCode: session.roomCode, optionId: correctOptionId });
    const results = await roundEnded;
    expect(results.roundScores['Bob']).toBeGreaterThan(0);

    sessionStore.delete(session.roomCode);
  });

  it('removes disconnected players from lobby during waiting state', async () => {
    const hostToken = 'host-secret-lobby-dc';
    const session = sessionStore.create(
      '',
      hostToken,
      { totalRounds: 1, timeLimit: 10, mode: 'free_text' },
      { id: 'pl3', name: 'Lobby DC', trackCount: 4, imageUrl: null },
      sampleTracks,
      '',
      '',
      0
    );

    const host = connectClient();
    const p1 = connectClient();
    await Promise.all([waitForEvent(host, 'connect'), waitForEvent(p1, 'connect')]);

    host.emit(CLIENT_EVENTS.HOST_JOIN, { roomCode: session.roomCode, hostToken });
    await waitForEvent(host, SERVER_EVENTS.LOBBY_UPDATED);

    const hostJoined = waitForEvent<{ players: any[] }>(host, SERVER_EVENTS.LOBBY_UPDATED);
    p1.emit(CLIENT_EVENTS.JOIN_SESSION, { roomCode: session.roomCode, displayName: 'Dave' });
    const afterJoin = await hostJoined;
    expect(afterJoin.players).toHaveLength(1);

    const hostAfterDc = waitForEvent<{ players: any[] }>(host, SERVER_EVENTS.LOBBY_UPDATED);
    p1.disconnect();
    const afterDc = await hostAfterDc;
    expect(afterDc.players).toHaveLength(0);

    sessionStore.delete(session.roomCode);
  });

  it('allows host to join as player, returns isCorrect on MCQ guess, and keeps players on RESET_FOR_NEXT_GAME', async () => {
    const hostToken = 'host-play-and-reset';
    const session = sessionStore.create(
      '',
      hostToken,
      { totalRounds: 1, timeLimit: 15, mode: 'mcq' },
      { id: 'pl4', name: 'Host Play Playlist', trackCount: 4, imageUrl: null },
      sampleTracks,
      '',
      '',
      0
    );

    const host = connectClient();
    const player = connectClient();
    await Promise.all([waitForEvent(host, 'connect'), waitForEvent(player, 'connect')]);

    host.emit(CLIENT_EVENTS.HOST_JOIN, { roomCode: session.roomCode, hostToken });
    await waitForEvent(host, SERVER_EVENTS.LOBBY_UPDATED);

    // Host also joins as a player
    const hostJoinedAsPlayer = waitForEvent<{ displayName: string }>(host, SERVER_EVENTS.SESSION_JOINED);
    host.emit(CLIENT_EVENTS.JOIN_SESSION, { roomCode: session.roomCode, displayName: 'HostPlayer' });
    const hJoin = await hostJoinedAsPlayer;
    expect(hJoin.displayName).toBe('HostPlayer');

    player.emit(CLIENT_EVENTS.JOIN_SESSION, { roomCode: session.roomCode, displayName: 'Eve' });
    await waitForEvent(player, SERVER_EVENTS.SESSION_JOINED);

    const hostRound = waitForEvent<{ options: Array<{ id: string }> }>(host, SERVER_EVENTS.ROUND_STARTED);
    host.emit(CLIENT_EVENTS.START_GAME, { roomCode: session.roomCode, hostToken });
    const roundPayload = await hostRound;

    const correctId = session.currentRound!.track.id;
    const wrongId = roundPayload.options.find((o) => o.id !== correctId)!.id;

    // Player picks wrong option -> receives isCorrect: false and pointsAwarded: 0
    const wrongAck = waitForEvent<{ isCorrect: boolean; pointsAwarded: number }>(player, SERVER_EVENTS.GUESS_ACCEPTED);
    player.emit(CLIENT_EVENTS.SELECT_OPTION, { roomCode: session.roomCode, optionId: wrongId });
    const wrongData = await wrongAck;
    expect(wrongData.isCorrect).toBe(false);
    expect(wrongData.pointsAwarded).toBe(0);

    // Host-player picks correct option -> receives isCorrect: true, positive pointsAwarded, and round ends
    const rightAck = waitForEvent<{ isCorrect: boolean; pointsAwarded: number }>(host, SERVER_EVENTS.GUESS_ACCEPTED);
    const roundEnded = waitForEvent<{ roundScores: Record<string, number> }>(host, SERVER_EVENTS.ROUND_ENDED);
    host.emit(CLIENT_EVENTS.SELECT_OPTION, { roomCode: session.roomCode, optionId: correctId });
    const rightData = await rightAck;
    expect(rightData.isCorrect).toBe(true);
    expect(rightData.pointsAwarded).toBeGreaterThan(0);
    const endData = await roundEnded;
    expect(endData.roundScores['HostPlayer']).toBeGreaterThan(0);
    expect(endData.roundScores['Eve']).toBe(0);

    // Host resets for next game -> both players AND playlists remain in room with score 0
    const playerReset = waitForEvent<{
      roomCode: string;
      players: Array<{ displayName: string; score: number }>;
      playlists: Array<{ id: string; name: string }>;
    }>(player, SERVER_EVENTS.GAME_RESET);
    host.emit(CLIENT_EVENTS.RESET_FOR_NEXT_GAME, { roomCode: session.roomCode, hostToken });
    const resetData = await playerReset;
    expect(resetData.roomCode).toBe(session.roomCode);
    expect(resetData.players.map((p) => p.displayName).sort()).toEqual(['Eve', 'HostPlayer']);
    expect(resetData.players.every((p) => p.score === 0)).toBe(true);
    expect(resetData.playlists).toHaveLength(1);
    expect(resetData.playlists[0].name).toBe('Host Play Playlist');

    sessionStore.delete(session.roomCode);
  });

  it('locks free-text title and artist independently with immediate feedback', async () => {
    const hostToken = 'host-free-text-partial';
    const session = sessionStore.create(
      '',
      hostToken,
      { totalRounds: 1, timeLimit: 20, mode: 'free_text' },
      { id: 'pl5', name: 'Free Text Split', trackCount: 4, imageUrl: null },
      sampleTracks,
      '',
      '',
      0
    );

    const host = connectClient();
    const player = connectClient();
    await Promise.all([waitForEvent(host, 'connect'), waitForEvent(player, 'connect')]);

    host.emit(CLIENT_EVENTS.HOST_JOIN, { roomCode: session.roomCode, hostToken });
    await waitForEvent(host, SERVER_EVENTS.LOBBY_UPDATED);

    player.emit(CLIENT_EVENTS.JOIN_SESSION, { roomCode: session.roomCode, displayName: 'Frank' });
    await waitForEvent(player, SERVER_EVENTS.SESSION_JOINED);

    const pRound = waitForEvent(player, SERVER_EVENTS.ROUND_STARTED);
    host.emit(CLIENT_EVENTS.START_GAME, { roomCode: session.roomCode, hostToken });
    await pRound;

    const currentTrack = session.currentRound!.track;

    // 1) Guess title only (correct) -> titleLocked: true, artistLocked: false, round still open
    const titleAck = waitForEvent<{
      titleCorrect: boolean;
      artistCorrect: boolean | null;
      titleLocked: boolean;
      artistLocked: boolean;
      pointsAwarded: number;
    }>(player, SERVER_EVENTS.GUESS_ACCEPTED);

    player.emit(CLIENT_EVENTS.SUBMIT_GUESS, {
      roomCode: session.roomCode,
      title: currentTrack.title,
      artist: '',
    });

    const tAck = await titleAck;
    expect(tAck.titleCorrect).toBe(true);
    expect(tAck.titleLocked).toBe(true);
    expect(tAck.artistLocked).toBe(false);
    expect(tAck.pointsAwarded).toBeGreaterThan(0);
    expect(session.currentRound!.ended).toBe(false);

    // 2) Guess artist later (wrong) -> artistLocked: true, round ends now and Frank keeps title points
    const artistAck = waitForEvent<{
      titleCorrect: boolean;
      artistCorrect: boolean;
      titleLocked: boolean;
      artistLocked: boolean;
      pointsAwarded: number;
    }>(player, SERVER_EVENTS.GUESS_ACCEPTED);
    const roundEnded = waitForEvent<{ roundScores: Record<string, number> }>(host, SERVER_EVENTS.ROUND_ENDED);

    player.emit(CLIENT_EVENTS.SUBMIT_GUESS, {
      roomCode: session.roomCode,
      title: '',
      artist: 'Wrong Artist',
    });

    const [aAck, ended] = await Promise.all([artistAck, roundEnded]);
    expect(aAck.titleCorrect).toBe(true);
    expect(aAck.artistCorrect).toBe(false);
    expect(aAck.titleLocked).toBe(true);
    expect(aAck.artistLocked).toBe(true);
    expect(ended.roundScores['Frank']).toBe(tAck.pointsAwarded);

    sessionStore.delete(session.roomCode);
  });
});
