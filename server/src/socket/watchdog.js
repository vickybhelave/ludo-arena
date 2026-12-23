import { rooms, ensureRoom, emitRoom, scheduleBotTurn } from './rooms.js';
import { nextTurnIndex } from '../game/ludo.js';

// simple turn timeout / disconnected skip
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    const s = room.state;
    if (!s || s.status !== 'playing') continue;
    const p = s.players[s.turnIndex];
    if (!p) continue;
    // if current player disconnected for > 30s, skip turn
    if (p.connected === false) {
      if (!p._dcSince) p._dcSince = now;
      if (now - p._dcSince > 30000) {
        s.dice = null; s.diceRolled = false; s.consecutiveSixes = 0;
        s.turnIndex = nextTurnIndex(s, s.turnIndex);
        p._dcSince = now;
        // if all disconnected, do nothing
        const anyConnected = s.players.some(x => x.connected !== false && x.rank == null);
        if (anyConnected) { /* emit via global - handled by callers; best effort */ }
      }
    } else {
      p._dcSince = null;
    }
  }
}, 5000);
