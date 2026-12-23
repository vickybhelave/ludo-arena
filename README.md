# Ludo Arena (original Ludo game)

Full-stack Ludo game (React + Node/Express + Socket.IO + MongoDB).

## Features implemented in this codebase
- Classic Ludo for 2/3/4 players
- Local play (same device), vs computer, online private rooms, quick matchmaking
- Real-time sync via Socket.IO
- Core rules: enter on 6, safe squares, captures (non-safe), exact home entry, extra turn on 6/capture/home, three-sixes penalty, win ranking
- Dice/token animations, sounds (WebAudio), chat & emoji reactions
- Profiles/avatars, game history/stats, coins + daily bonus, leaderboard
- Reconnection support (session token + state resync), basic error handling

## Run
### Server
cd server
cp .env.example .env   # set MONGO_URI and JWT_SECRET
npm run dev

### Client
cd client
npm run dev

Open http://localhost:5173. Server defaults to http://localhost:4000.
