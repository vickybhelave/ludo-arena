export const COLORS = ['red', 'green', 'yellow', 'blue'];
export const START_OFFSETS = { red: 0, green: 13, yellow: 26, blue: 39 };
export const SAFE_GLOBALS = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

export function colorsForCount(count) {
  if (count === 2) return ['red', 'yellow'];
  if (count === 3) return ['red', 'green', 'yellow'];
  return ['red', 'green', 'yellow', 'blue'];
}

export function makeInitialState({ mode = 'classic', players }) {
  return {
    mode,
    status: 'playing',
    players: players.map((p, i) => ({
      ...p,
      seat: i,
      tokens: [-1, -1, -1, -1],
      finishedCount: 0,
      rank: null,
    })),
    turnIndex: 0,
    dice: null,
    diceRolled: false,
    consecutiveSixes: 0,
    winnerRanks: [],
    lastAction: null,
    moveLog: [],
  };
}

export function globalPos(color, rel) {
  if (rel < 0 || rel > 50) return null;
  return (START_OFFSETS[color] + rel) % 52;
}
export function isSafeGlobal(g) { return SAFE_GLOBALS.has(g); }

export function canMoveToken(state, playerIndex, tokenIndex, dice) {
  const p = state.players[playerIndex];
  const pos = p.tokens[tokenIndex];
  if (pos === 57) return false;
  if (pos === -1) return dice === 6;
  return pos + dice <= 57;
}
export function movableTokens(state, playerIndex, dice) {
  const res = [];
  for (let t = 0; t < 4; t++) if (canMoveToken(state, playerIndex, t, dice)) res.push(t);
  return res;
}
export function rollDice(rng = Math.random) { return Math.floor(rng() * 6) + 1; }

function opponentsOnGlobal(state, playerIndex, g) {
  const hits = [];
  state.players.forEach((p, pi) => {
    if (pi === playerIndex) return;
    p.tokens.forEach((pos, ti) => {
      if (pos >= 0 && pos <= 50 && globalPos(p.color, pos) === g) hits.push({ playerIndex: pi, tokenIndex: ti });
    });
  });
  return hits;
}

export function applyMove(state, playerIndex, tokenIndex, dice) {
  const s = structuredClone(state);
  const p = s.players[playerIndex];
  const pos = p.tokens[tokenIndex];
  if (!canMoveToken(s, playerIndex, tokenIndex, dice)) return { error: 'Illegal move' };
  const events = [];
  let extraTurn = false, captured = false;
  if (pos === -1) {
    p.tokens[tokenIndex] = 0;
    events.push({ type: 'enter', playerIndex, tokenIndex });
    extraTurn = true;
  } else {
    const next = pos + dice;
    p.tokens[tokenIndex] = next;
    events.push({ type: 'move', playerIndex, tokenIndex, from: pos, to: next });
    if (next === 57) {
      p.finishedCount++; extraTurn = true;
      events.push({ type: 'home', playerIndex, tokenIndex });
      if (p.finishedCount === 4 && p.rank == null) { p.rank = s.winnerRanks.length + 1; s.winnerRanks.push(p.id); events.push({ type: 'player_finished', playerIndex, rank: p.rank }); }
    } else if (next <= 50) {
      const g = globalPos(p.color, next);
      if (!isSafeGlobal(g)) {
        const victims = opponentsOnGlobal(s, playerIndex, g);
        victims.forEach(v => { s.players[v.playerIndex].tokens[v.tokenIndex] = -1; events.push({ type: 'capture', by: playerIndex, victim: v.playerIndex, tokenIndex: v.tokenIndex }); captured = true; extraTurn = true; });
      }
    }
  }
  const active = s.players.filter(pl => pl.rank == null);
  if (active.length <= 1) {
    if (active.length === 1) { active[0].rank = s.winnerRanks.length + 1; s.winnerRanks.push(active[0].id); }
    s.status = 'finished';
  }
  s.lastAction = { type: 'move', playerIndex, tokenIndex, dice, events };
  s.moveLog.push({ playerIndex, tokenIndex, dice, events, at: Date.now() });
  return { state: s, events, extraTurn, captured, won: s.status === 'finished' };
}

export function nextTurnIndex(state, currentIndex) {
  const n = state.players.length;
  for (let step = 1; step <= n; step++) { const idx = (currentIndex + step) % n; if (state.players[idx].rank == null) return idx; }
  return currentIndex;
}
export function hasAnyMove(state, playerIndex, dice) { return movableTokens(state, playerIndex, dice).length > 0; }
