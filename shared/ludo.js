// Canonical Ludo rules engine shared by the server and the React client.
// Token positions: -1 = base, 0..50 = main ring (relative to player start),
// 51..56 = home column, 57 = finished (center).

export const COLORS = ['red', 'green', 'yellow', 'blue'];
export const START_OFFSETS = { red: 0, green: 13, yellow: 26, blue: 39 };
export const SAFE_GLOBALS = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

export const MODES = {
  classic: { label: 'Classic', description: 'Traditional rules: 6 to enter, safe stars, captures, exact home.', deployStart: 0, ownStackSafe: false },
  fast: { label: 'Fast', description: 'One token already deployed at the start square for quicker games.', deployStart: 1, ownStackSafe: false },
  master: { label: 'Master', description: 'Classic rules plus own-token stacks are immune to capture.', deployStart: 0, ownStackSafe: true },
};

export function colorsForCount(count) {
  if (count === 2) return ['red', 'yellow'];
  if (count === 3) return ['red', 'green', 'yellow'];
  return COLORS;
}

export function makeInitialState({ mode = 'classic', status = 'waiting', players }) {
  const cfg = MODES[mode] || MODES.classic;
  return {
    mode,
    status,
    players: players.map((p, i) => {
      const tokens = [-1, -1, -1, -1];
      for (let t = 0; t < cfg.deployStart; t++) tokens[t] = 0;
      return {
        ...p,
        seat: i,
        connected: p.connected !== false,
        tokens,
        finishedCount: 0,
        rank: null,
      };
    }),
    turnIndex: 0,
    dice: null,
    diceRolled: false,
    lastRollOwner: null,
    consecutiveSixes: 0,
    winnerRanks: [],
    lastAction: null,
    moveLog: [],
    createdAt: Date.now(),
  };
}

export function globalPos(color, rel) {
  if (rel == null || rel < 0 || rel > 50) return null;
  return (START_OFFSETS[color] + rel) % 52;
}

export function isSafeGlobal(g) {
  return SAFE_GLOBALS.has(g);
}

export function rollDice(rng = Math.random) {
  return Math.floor(rng() * 6) + 1;
}

export function canMoveToken(state, playerIndex, tokenIndex, dice) {
  const p = state.players[playerIndex];
  if (!p) return false;
  const pos = p.tokens[tokenIndex];
  if (pos === 57) return false;
  if (pos === -1) return dice === 6;
  return pos + dice <= 57;
}

export function movableTokens(state, playerIndex, dice) {
  const result = [];
  for (let t = 0; t < 4; t++) if (canMoveToken(state, playerIndex, t, dice)) result.push(t);
  return result;
}

export function hasAnyMove(state, playerIndex, dice) {
  return movableTokens(state, playerIndex, dice).length > 0;
}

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

function ownOnGlobal(player, g) {
  return player.tokens.some(pos => pos >= 0 && pos <= 50 && globalPos(player.color, pos) === g);
}

export function applyMove(state, playerIndex, tokenIndex, dice) {
  // Pure: returns {state, events, extraTurn, captured, finishedToken, won}
  const s = structuredClone(state);
  const p = s.players[playerIndex];
  if (!p || !canMoveToken(s, playerIndex, tokenIndex, dice)) return { error: 'Illegal move' };
  const pos = p.tokens[tokenIndex];
  const events = [];
  let extraTurn = false;
  let captured = false;
  let finishedToken = false;

  if (pos === -1) {
    p.tokens[tokenIndex] = 0;
    events.push({ type: 'enter', playerIndex, tokenIndex, dice });
    extraTurn = true;
  } else {
    const next = pos + dice;
    const g = next <= 50 ? globalPos(p.color, next) : null;
    const cfg = MODES[s.mode] || MODES.classic;
    // Evaluate own-token stack protection BEFORE placing the moving token.
    const stackProtected = g != null && cfg.ownStackSafe && ownOnGlobal(p, g);
    p.tokens[tokenIndex] = next;
    events.push({ type: 'move', playerIndex, tokenIndex, from: pos, to: next, dice });
    if (next === 57) {
      p.finishedCount++;
      finishedToken = true;
      extraTurn = true;
      events.push({ type: 'home', playerIndex, tokenIndex });
      if (p.finishedCount === 4 && p.rank == null) {
        p.rank = s.winnerRanks.length + 1;
        s.winnerRanks.push(p.id);
        events.push({ type: 'player_finished', playerIndex, rank: p.rank });
      }
    } else if (g != null) {
      if (!isSafeGlobal(g) && !stackProtected) {
        const victims = opponentsOnGlobal(s, playerIndex, g);
        victims.forEach(v => {
          s.players[v.playerIndex].tokens[v.tokenIndex] = -1;
          events.push({ type: 'capture', by: playerIndex, victim: v.playerIndex, tokenIndex: v.tokenIndex });
          captured = true;
          extraTurn = true;
        });
      }
    }
  }

  const active = s.players.filter(pl => pl.rank == null);
  if (active.length <= 1) {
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

// Resolve a dice roll (three-sixes penalty & no-move pass). Does not auto-move tokens.
export function applyRoll(state, playerIndex, rng = Math.random) {
  const s = structuredClone(state);
  if (s.status !== 'playing') return { error: 'Game not started' };
  if (s.diceRolled) return { error: 'Dice already rolled' };
  const dice = rollDice(rng);
  s.dice = dice;
  s.diceRolled = true;
  s.lastRollOwner = playerIndex;
  s.consecutiveSixes = dice === 6 ? (s.consecutiveSixes || 0) + 1 : 0;
  s.lastAction = { type: 'roll', playerIndex, dice };

  if (s.consecutiveSixes >= 3) {
    s.consecutiveSixes = 0;
    s.diceRolled = false;
    s.dice = null;
    s.lastAction = { type: 'three_sixes', playerIndex, dice };
    s.turnIndex = nextTurnIndex(s, playerIndex);
    return { state: s, dice, moves: [], skipped: true, reason: 'three_sixes' };
  }

  const moves = movableTokens(s, playerIndex, dice);
  if (moves.length === 0) {
    s.diceRolled = false;
    s.dice = null;
    s.consecutiveSixes = 0;
    s.lastAction = { type: 'no_moves', playerIndex, dice };
    s.turnIndex = nextTurnIndex(s, playerIndex);
    return { state: s, dice, moves: [], noMoves: true };
  }

  return { state: s, dice, moves };
}

// Apply a chosen move and resolve extra turns / consecutive-sixes bookkeeping.
export function commitMove(state, playerIndex, tokenIndex) {
  if (!state.diceRolled || state.dice == null) return { error: 'Roll dice first' };
  const dice = state.dice;
  const result = applyMove(state, playerIndex, tokenIndex, dice);
  if (result.error) return result;
  const s = result.state;
  s.diceRolled = false;
  s.dice = null;
  const rolledSix = dice === 6;
  const extra = result.extraTurn || rolledSix;
  if (!extra || !rolledSix) s.consecutiveSixes = 0;
  if (!extra) s.turnIndex = nextTurnIndex(s, playerIndex);
  return { ...result, state: s };
}

// Simple heuristic AI: finish > capture > enter > advance furthest > avoid danger.
export function pickBotMove(state, playerIndex, dice, moves = movableTokens(state, playerIndex, dice)) {
  if (!moves.length) return null;
  const p = state.players[playerIndex];
  const cfg = MODES[state.mode] || MODES.classic;
  let best = moves[0];
  let bestScore = -Infinity;
  for (const t of moves) {
    const pos = p.tokens[t];
    let score = pos === -1 ? 30 : pos;
    const next = pos === -1 ? 0 : pos + dice;
    if (next === 57) score += 1000;
    if (next <= 50) {
      const g = globalPos(p.color, next);
      if (!isSafeGlobal(g)) {
        const canCapture = !(cfg.ownStackSafe && ownOnGlobal(p, g));
        if (canCapture) {
          const victims = opponentsOnGlobal(state, playerIndex, g);
          score += victims.length * 250;
        }
        // avoid squares where an opponent could capture us on their next turn
        for (let pi = 0; pi < state.players.length; pi++) {
          if (pi === playerIndex) continue;
          const op = state.players[pi];
          for (const opPos of op.tokens) {
            if (opPos < 0 || opPos > 50) continue;
            for (let d = 1; d <= 6; d++) {
              if (globalPos(op.color, opPos + d) === g) { score -= 25; break; }
            }
          }
        }
      }
      if (isSafeGlobal(g)) score += 15;
    }
    if (score > bestScore) { bestScore = score; best = t; }
  }
  return best;
}

export function publicState(state) {
  return state;
}
