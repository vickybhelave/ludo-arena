import assert from 'node:assert/strict';
import {
  makeInitialState, colorsForCount, globalPos, isSafeGlobal, rollDice,
  canMoveToken, movableTokens, hasAnyMove, applyRoll, applyMove, commitMove,
  nextTurnIndex, pickBotMove, MODES,
} from '../src/game/ludo.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('  ok', name);
}

function players(count = 2, mode = 'classic') {
  const names = ['Alice', 'Bob', 'Carol', 'Dave'];
  return colorsForCount(count).map((color, i) => ({
    id: `p${i + 1}`, username: names[i], avatar: '🙂', isComputer: false,
    userId: null, color, tokens: undefined,
  })).map((p, i) => ({ ...p, tokens: MODES[mode].deployStart ? Array.from({ length: 4 }, (_, t) => t < MODES[mode].deployStart ? 0 : -1) : [-1, -1, -1, -1] }));
}

function state(count = 2, mode = 'classic', status = 'playing') {
  return makeInitialState({ mode, status, players: players(count, mode) });
}

console.log('Rules engine tests');

test('color layout for 2/3/4 players', () => {
  assert.deepEqual(colorsForCount(2), ['red', 'yellow']);
  assert.deepEqual(colorsForCount(3), ['red', 'green', 'yellow']);
  assert.deepEqual(colorsForCount(4), ['red', 'green', 'yellow', 'blue']);
});

test('dice always 1..6', () => {
  for (let i = 0; i < 200; i++) assert.ok(rollDice() >= 1 && rollDice() <= 6);
  assert.equal(rollDice(() => 0), 1);
  assert.equal(rollDice(() => 0.9999), 6);
});

test('safe globals include starts and stars', () => {
  [0, 8, 13, 21, 26, 34, 39, 47].forEach(g => assert.equal(isSafeGlobal(g), true));
  assert.equal(isSafeGlobal(3), false);
  assert.equal(globalPos('red', 0), 0);
  assert.equal(globalPos('green', 0), 13);
  assert.equal(globalPos('yellow', 0), 26);
  assert.equal(globalPos('blue', 0), 39);
});

test('enter requires 6 and grants extra turn', () => {
  const s = state();
  assert.equal(hasAnyMove(s, 0, 5), false);
  assert.equal(hasAnyMove(s, 0, 6), true);
  const r = commitMove({ ...applyRoll(s, 0, () => 4 / 6).state }, 0, 0).error;
  assert.ok(r); // rolled 5, no legal token
  const rolled = applyRoll(s, 0, () => 5 / 6);
  assert.equal(rolled.dice, 6);
  const moved = commitMove(rolled.state, 0, 0);
  assert.equal(moved.state.players[0].tokens[0], 0);
  assert.equal(moved.state.turnIndex, 0, '6 grants another turn');
  assert.equal(moved.state.diceRolled, false);
});

test('three consecutive sixes forfeits turn', () => {
  let s = state();
  let r = applyRoll(s, 0, () => 5 / 6); // first 6
  s = commitMove(r.state, 0, 0).state;  // enter token, extra turn keeps streak
  assert.equal(s.consecutiveSixes, 1);
  assert.equal(s.turnIndex, 0);
  r = applyRoll(s, 0, () => 5 / 6); // second 6
  s = commitMove(r.state, 0, 0).state; // advance, extra turn keeps streak
  assert.equal(s.consecutiveSixes, 2);
  r = applyRoll(s, 0, () => 5 / 6); // third 6 -> forfeit
  assert.equal(r.skipped, true);
  assert.equal(r.reason, 'three_sixes');
  assert.equal(r.state.turnIndex, 1);
  assert.equal(r.state.consecutiveSixes, 0);
  assert.equal(r.state.diceRolled, false);
  assert.equal(r.state.dice, null);
});

test('non-six roll resets consecutive sixes', () => {
  let s = applyRoll(state(), 0, () => 5 / 6).state;
  s = commitMove(s, 0, 0).state;
  assert.equal(s.consecutiveSixes, 1);
  const r = applyRoll(s, 0, () => 0); // rolls 1
  assert.equal(r.state.consecutiveSixes, 0);
});

test('no legal move passes turn', () => {
  const s = state();
  const r = applyRoll(s, 0, () => 2 / 6); // 3
  assert.equal(r.noMoves, true);
  assert.equal(r.state.turnIndex, 1);
});

test('exact roll needed to reach home (57)', () => {
  const s = state();
  s.players[0].tokens[0] = 56;
  assert.equal(canMoveToken(s, 0, 0, 1), true);
  assert.equal(canMoveToken(s, 0, 0, 2), false);
  assert.deepEqual(movableTokens(s, 0, 2), []);
  const r = applyMove(s, 0, 0, 1);
  assert.equal(r.state.players[0].tokens[0], 57);
  assert.equal(r.state.players[0].finishedCount, 1);
  assert.equal(r.finishedToken, true);
  assert.equal(r.extraTurn, true);
});

test('capture sends opponent home and grants extra turn', () => {
  const s = state();
  s.players[0].tokens[0] = 1;  // red global 1
  s.players[1].tokens[0] = 29; // yellow global (26+29)%52 = 3
  const r = applyMove(s, 0, 0, 2);
  assert.equal(r.captured, true);
  assert.equal(r.state.players[1].tokens[0], -1);
  assert.equal(r.extraTurn, true);
});

test('safe squares prevent capture', () => {
  const s = state();
  s.players[0].tokens[0] = 6;
  s.players[1].tokens[0] = 34; // yellow global 8 (safe)
  const r = applyMove(s, 0, 0, 2);
  assert.equal(r.captured, false);
  assert.equal(r.state.players[1].tokens[0], 34);
});

test('own start cell safe for occupant', () => {
  const s = state();
  s.players[0].tokens[0] = 0; // red start global 0 safe
  s.players[1].tokens[1] = 26; // yellow start global 0
  assert.equal(isSafeGlobal(globalPos('red', 0)), true);
});

test('master mode own-token stack prevents capture', () => {
  const s = state(4, 'master');
  s.players[0].tokens[0] = 1;
  s.players[2].tokens[0] = 31; // yellow (index 2 in 4P) global (26+31)%52 = 5
  // red moves 1 + 4 = 5 (global 5, not safe, no own stack there) -> captures yellow
  const unprotected = applyMove(s, 0, 0, 4);
  assert.equal(unprotected.captured, true);
  // now place own red token on global 5
  const s2 = structuredClone(s);
  s2.players[2].tokens[0] = -1;
  s2.players[0].tokens[1] = 5;
  const protectedMove = applyMove(s2, 0, 0, 4);
  assert.equal(protectedMove.captured, false, 'own stack protects in master mode');
});

test('fast mode deploys one token at start', () => {
  const s = state(2, 'fast');
  assert.equal(s.players[0].tokens[0], 0);
  assert.equal(s.players[0].tokens[1], -1);
  assert.equal(hasAnyMove(s, 0, 1), true);
});

test('finishing all 4 tokens ranks players and ends game', () => {
  const s = state();
  s.players[0].tokens = [57, 57, 57, 56];
  s.players[0].finishedCount = 3;
  const r = applyMove(s, 0, 3, 1);
  assert.equal(r.state.players[0].rank, 1);
  assert.equal(r.state.players[1].rank, 2);
  assert.deepEqual(r.state.winnerRanks, ['p1', 'p2']);
  assert.equal(r.state.status, 'finished');
  assert.equal(r.won, true);
});

test('nextTurnIndex skips finished players', () => {
  const s = state(4);
  s.players[1].rank = 1;
  s.players[2].rank = 2;
  assert.equal(nextTurnIndex(s, 0), 3);
  assert.equal(nextTurnIndex(s, 3), 0);
});

test('commitMove resets consecutiveSixes on non-six', () => {
  let s = commitMove(applyRoll(state(), 0, () => 5 / 6).state, 0, 0).state; // 6 enter, streak 1
  s = commitMove(applyRoll(s, 0, () => 5 / 6).state, 0, 0).state;            // 6 move, streak 2
  assert.equal(s.consecutiveSixes, 2);
  const r = applyRoll(s, 0, () => 2 / 6); // 3 -> streak resets, token 0 -> 3
  assert.equal(r.state.consecutiveSixes, 0);
  const m = commitMove(r.state, 0, 0);
  assert.equal(m.state.players[0].tokens[0], 9);
  assert.equal(m.state.turnIndex, 1);
  assert.equal(m.state.consecutiveSixes, 0);
});

test('bot heuristic prefers capture and home', () => {
  const s = state();
  s.players[0].tokens = [1, 50, -1, -1];
  s.players[1].tokens = [31, -1, -1, -1]; // yellow global 5
  assert.equal(pickBotMove(s, 0, 4), 0, 'capture token');
  const s2 = state();
  s2.players[0].tokens = [56, 10, -1, -1];
  assert.equal(pickBotMove(s2, 0, 1), 0, 'finish token');
});

test('immutability: applyMove does not mutate input state', () => {
  const s = state();
  s.players[0].tokens[0] = 2;
  const before = JSON.stringify(s);
  applyMove(s, 0, 0, 3);
  assert.equal(JSON.stringify(s), before);
});

console.log(`ALL ${passed} ENGINE TESTS PASSED`);
