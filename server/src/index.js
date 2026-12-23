import 'dotenv/config';
import express from 'express';
import http from 'http';
import cors from 'cors';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/user.js';
import { registerSocketHandlers } from './socket/index.js';
import { startWatchdog } from './socket/watchdog.js';
import { storeMode } from './utils/store.js';

export function createAppServer() {
  const app = express();
  const server = http.createServer(app);
  const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';

  app.use(cors({ origin: CLIENT_ORIGIN, credentials: true }));
  app.use(express.json());

  app.get('/api/health', (_req, res) => res.json({ ok: true, name: 'Ludo Arena Server', store: storeMode() }));
  app.use('/api/auth', authRoutes);
  app.use('/api/user', userRoutes);

  const io = new Server(server, {
    cors: { origin: CLIENT_ORIGIN, methods: ['GET', 'POST'] },
    pingTimeout: 20000,
    pingInterval: 10000,
  });

  registerSocketHandlers(io);
  const watchdog = startWatchdog(io);
  return { app, server, io, watchdog };
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  const { server } = createAppServer();
  const PORT = process.env.PORT || 4000;
  const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/ludo_arena';
  try {
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2500 });
    console.log('MongoDB connected');
  } catch (err) {
    console.warn(`MongoDB unavailable (${err.message}) - using in-memory storage for this session`);
  }
  server.listen(PORT, () => console.log(`Ludo Arena server on http://localhost:${PORT} (${storeMode()} store)`));
}
