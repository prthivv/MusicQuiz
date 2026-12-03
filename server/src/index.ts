import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { config } from './config';
import { authRouter, playlistsRouter, sessionsRouter, publicPlaylistsRouter } from './routes/index';
import { setupSocketHandlers } from './socket/index';
import { startCleanupInterval } from './socket/sessionManager';

const app = express();
const httpServer = createServer(app);

const allowedOrigins =
  process.env.NODE_ENV !== 'production'
    ? [config.server.frontendUrl, 'http://localhost:5173', 'http://127.0.0.1:5173']
    : [config.server.frontendUrl];

const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

app.set('io', io);

// Middleware
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: '2mb' }));

// Health check (required for Fly.io)
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Routes
app.use('/auth', authRouter);
app.use('/api/playlists', playlistsRouter);
app.use('/api/sessions', sessionsRouter);
app.use('/api/public/playlist', publicPlaylistsRouter);

// Socket.io
setupSocketHandlers(io);
startCleanupInterval(io);

// Global error handler
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err.stack);
  res.status(500).json({ error: 'internal_server_error' });
});

const port = config.server.port;
httpServer.listen(port, () => {
  console.log(`Music Quiz server listening on port ${port}`);
});
