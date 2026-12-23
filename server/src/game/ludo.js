export const COLORS = ['red', 'green', 'yellow', 'blue'];
export const START_OFFSETS = { red: 0, green: 13, yellow: 26, blue: 39 };
// global safe squares on the 52-cell ring
export const SAFE_GLOBALS = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

export function makeInitialState({ mode = 'classic', players }) {
  // players: [{id, username, avatar, isComputer, color, userId}]
  return {
    id: null,
    mode,
    status: 'waiting', // waiting|playing|finished
    players: players.map((p, i) => ({
      ...p,
      seat: i,
      tokens: [-1, -1, -1, -1], // -1 base, 0-50 main, 51-56 home column, 57 finished
      finishedCount: 0,
      rank: null,
    })),
    turnIndex: 0,
    dice: null,
    diceRolled: false,
    consecutiveSixes: 0,
    winnerRanks: [], // playerIds in finish order
    lastAction: null,
    moveLog: [],
    createdAt: Date.now(),
  };
}

export function globalPos(color, rel) {
  if (rel < 0 || rel > 50) return null; // base or home column/finished
  return (START_OFFSETS[color] + rel) % 52;
}

export function isSafeGlobal(g) { return SAFE_GLOBALS.has(g); }

export function canMoveToken(state, playerIndex, tokenIndex, dice) {
  const p = state.players[playerIndex];
  const pos = p.tokens[tokenIndex];
  if (pos === 57) return false;
  if (pos === -1) return dice === 6; // must roll 6 to enter
  const next = pos + dice;
  return next <= 57; // exact required to finish (57)
}

export function movableTokens(state, playerIndex, dice) {
  const res = [];
  for (let t = 0; t < 4; t++) if (canMoveToken(state, playerIndex, t, dice)) res.push(t);
  return res;
}

export function rollDice(rng = Math.random) {
  return Math.floor(rng() * 6) + 1;
}

function opponentsOnGlobal(state, playerIndex, g) {
  const hits = [];
  state.players.forEach((p, pi) => {
    if (pi === playerIndex) return;
    p.tokens.forEach((pos, ti) => {
      if (pos >= 0 && pos <= 50 && globalPos(p.color, pos) === g) {
        hits.push({ playerIndex: pi, tokenIndex: ti });
      }
    });
  });
  return hits;
}

export function applyMove(state, playerIndex, tokenIndex, dice) {
  // returns {state, events, extraTurn, captured, finishedToken, won}
  const s = structuredClone(state);
  const p = s.players[playerIndex];
  const pos = p.tokens[tokenIndex];
  if (!canMoveToken(s, playerIndex, tokenIndex, dice)) {
    return { error: 'Illegal move' };
  }
  const events = [];
  let extraTurn = false;
  let captured = false;
  let finishedToken = false;

  if (pos === -1) {
    p.tokens[tokenIndex] = 0; // enter board
    events.push({ type: 'enter', playerIndex, tokenIndex });
    extraTurn = true; // rolling 6 gave entry; rule: 6 gives another turn (handled by caller too) but entry itself is from 6
  } else {
    const next = pos + dice;
    p.tokens[tokenIndex] = next;
    events.push({ type: 'move', playerIndex, tokenIndex, from: pos, to: next });
    if (next === 57) {
      p.finishedCount++;
      finishedToken = true;
      extraTurn = true; // bonus turn for finishing a token
      events.push({ type: 'home', playerIndex, tokenIndex });
      if (p.finishedCount === 4 && p.rank == null) {
        p.rank = s.winnerRanks.length + 1;
        s.winnerRanks.push(p.id);
        events.push({ type: 'player_finished', playerIndex, rank: p.rank });
      }
    } else if (next <= 50) {
      const g = globalPos(p.color, next);
      // capture if not safe and opponents present
      if (!isSafeGlobal(g)) {
        // don't capture tokens that are on their own start colored cell? global safe covers starts.
        // but also two tokens of same player form a block in some variants; we keep classic simple: no blocks.
        const victims = opponentsOnGlobal(s, playerIndex, g);
        // In classic Ludo, landing on a square with opponent tokens sends them home (if not safe).
        // If multiple opponents (rare variants) we capture all; standard only 1 possible.
        victims.forEach(v => {
          s.players[v.playerIndex].tokens[v.tokenIndex] = -1;
          events.push({ type: 'capture', by: playerIndex, victim: v.playerIndex, tokenIndex: v.tokenIndex });
          captured = true;
          extraTurn = true;
        });
      }
    }
  }

  // check game end: when all but one finished (or in 2-player when one finishes)
  const active = s.players.filter(pl => pl.rank == null);
  if (active.length <= 1) {
    // assign last rank
    if (active.length === 1) {
      active[0].rank = s.winnerRanks.length + 1;
      s.winnerRanks.push(active[0].id);
    }
    s.status = 'finished';
  }

  s.lastAction = { type: 'move', playerIndex, tokenIndex, dice, events };
  s.moveLog.push({ playerIndex, tokenIndex, dice, events, at: Date.now() });
  return { state: s, events, extraTurn, captured, finishedToken, won: s.status === 'finished' };
}

export function nextTurnIndex(state, currentIndex) {
  const n = state.players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (currentIndex + step) % n;
    if (state.players[idx].rank == null) return idx;
  }
  return currentIndex;
}

export function hasAnyMove(state, playerIndex, dice) {
  return movableTokens(state, playerIndex, dice).length > 0;
}

// For 2-player opposite layout: use red & yellow. For 3-player: red, green, yellow.
export function colorsForCount(count) {
  if (count === 2) return ['red', 'yellow'];
  if (count === 3) return ['red', 'green', 'yellow'];
  return ['red', 'green', 'yellow', 'blue'];
}

export function publicState(state) {
  // hide nothing (board is public) but keep it clean
  return state;
}
