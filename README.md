# Ludo Arena

An original full-stack Ludo game built with **React (Vite)**, **Node.js/Express**, **Socket.IO**, and **MongoDB** (with automatic in-memory fallback when MongoDB is unavailable).

## Features
- 2, 3, or 4 players with classic board layout and color mapping
- Online multiplayer with real-time Socket.IO synchronization and authoritative server rules
- Private rooms with shareable code / invite link, quick matchmaking, and computer opponents
- Local play on one device (2–4 players, against computer or pass-and-play)
- Game modes: **Classic**, **Fast** (one token pre-deployed), **Master** (own-token stacks are capture-proof)
- Complete rules: enter on 6, safe stars/start cells, captures, extra turns on 6/capture/home/entry, three consecutive sixes forfeits turn, exact roll to reach home, full finish ranking
- Dice roll & token movement animations, synthesized Web Audio sound effects, sound toggle
- Chat and emoji reactions in online rooms
- Accounts, avatars, profiles, stats, game history, coins & daily bonus, leaderboard
- Reconnection support: stable guest identity / JWT auth, automatic seat recovery and full state resync
- Disconnect watchdog: temporarily skips offline players and replaces long-disconnected players with bots
- Responsive mobile-first UI

## Project structure
```
shared/ludo.js              Canonical rules engine (used by both server and client)
server/src/                 Express API, Socket.IO handlers, rooms, mongoose models, memory fallback
client/src/                 React UI, animated board, dice, sound, API/socket helpers
server/test/                Rules engine unit tests + multiplayer/API integration tests
```

## Run locally
```bash
# Server (port 4000)
cd server
cp .env.example .env        # optional: set MONGO_URI and JWT_SECRET
npm install
npm run dev

# Client (port 5173), in another terminal
cd client
npm install
npm run dev
```
Open http://localhost:5173. If MongoDB is not running, the server logs a warning and uses in-memory storage for the session; with `MONGO_URI` set and reachable, users and game history persist in MongoDB.

## Tests
```bash
npm test                    # from repo root (runs all server tests)
# or:
cd server && npm test
```
Tests cover all Ludo rules (18 cases), plus 9 live multiplayer/API integration cases (auth, rooms, matchmaking, chat, bots, reconnection, watchdog, persistence).

## License
MIT
