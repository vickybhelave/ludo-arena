import { nanoid } from 'nanoid';
import {
  colorsForCount, makeInitialState, applyRoll, commitMove,
  pickBotMove, nextTurnIndex, MODES,
} from '../game/ludo.js';
import { createGame, findUserById, updateUser } from '../utils/store.js';

export const rooms = new Map();       // code -> room
export const playerRoom = new Map();  // stable playerId -> code
export const socketIndex = new Map(); // socketId -> { playerId, roomCode }

const botTimers = new Map(); // code -> timeout
const DISCONNECT_SKIP_MS = 25000;
const DISCONNECT_EVICT_MS = 90000;

function clearBotTimer(code) {
  const t = botTimers.get(code);
  if (t) { clearTimeout(t); botTimers.delete(code); }
}

export function publicRoomState(room) {
  return {
    ...room.state,
    code: room.code,
    maxPlayers: room.maxPlayers,
    isPrivate: room.isPrivate,
    hostId: room.hostId,
  };
}

export function roomSummary(room) {
  return {
    code: room.code,
    mode: room.mode,
    status: room.state.status,
    maxPlayers: room.maxPlayers,
    hostId: room.hostId,
    players: room.state.players.map(p => ({
      id: p.id, username: p.username, avatar: p.avatar, color: p.color,
      isComputer: p.isComputer, connected: p.connected !== false, rank: p.rank, finishedCount: p.finishedCount,
    })),
  };
}

export function emitRoom(io, room) {
  io.to(room.code).emit('room:state', publicRoomState(room));
}

function finish(io, room) {
  clearBotTimer(room.code);
  persistGame(room);
  io.to(room.code).emit('game:over', {
    winnerRanks: room.state.winnerRanks,
    players: room.state.players,
    winner: room.state.players.find(p => p.rank === 1) || null,
  });
  room.finishedAt = Date.now();
  setTimeout(() => {
    if (rooms.get(room.code) === room) rooms.delete(room.code);
  }, 10 * 60 * 1000).unref?.();
}

async function persistGame(room) {
  try {
    const s = room.state;
    const winner = s.players.find(p => p.rank === 1);
    await createGame({
      roomCode: room.code,
      mode: room.mode,
      players: s.players.map(p => ({
        userId: p.userId || null,
        username: p.username,
        avatar: p.avatar,
        color: p.color,
        isComputer: !!p.isComputer,
        result: p.rank === 1 ? 'win' : (p.rank ? `rank-${p.rank}` : 'lose'),
        rank: p.rank || null,
      })),
      winnerId: winner?.userId || null,
      winnerName: winner?.username || null,
      status: 'finished',
      moves: s.moveLog.length,
      endedAt: new Date(),
    });
    for (const p of s.players) {
      if (!p.userId) continue;
      const u = await findUserById(p.userId);
      if (!u) continue;
      const captures = s.moveLog.reduce((n, m) => n + (m.events || []).filter(e => e.type === 'capture' && e.by === s.players.indexOf(p)).length, 0);
      const win = p.rank === 1;
      const coins = (win ? 100 : 20) + captures * 10;
      await updateUser(u.id, {
        gamesPlayed: (u.gamesPlayed || 0) + 1,
        wins: (u.wins || 0) + (win ? 1 : 0),
        losses: (u.losses || 0) + (win ? 0 : 1),
        coins: (u.coins || 0) + coins,
        tokensCaptured: (u.tokensCaptured || 0) + captures,
      });
    }
  } catch (err) {
    console.error('persistGame:', err.message);
  }
}

export function scheduleBotTurn(io, room, delay = 800) {
  clearBotTimer(room.code);
  const s = room.state;
  if (!s || s.status !== 'playing') return;
  const p = s.players[s.turnIndex];
  if (!p || !p.isComputer || p.rank != null) return;
  const t = setTimeout(() => {
    botTimers.delete(room.code);
    try { stepTurn(io, room, s.turnIndex, { isBot: true, rng: Math.random }); }
    catch (err) { console.error('bot turn:', err.message); }
  }, delay);
  botTimers.set(room.code, t);
}

// Unified turn execution for a human or bot: roll, then (if bot or forced) move.
export function stepTurn(io, room, playerIndex, { isBot = false, rng = Math.random, preRolled = false } = {}) {
  const s = room.state;
  if (!s || s.status !== 'playing' || s.turnIndex !== playerIndex) return { error: 'Not your turn' };
  if (s.diceRolled && !preRolled) return { error: 'Dice already rolled' };

  const r = preRolled ? null : applyRoll(s, playerIndex, rng);
  if (r?.error) return r;
  room.state = r ? r.state : s;
  const dice = r ? r.dice : room.state.dice;
  const moves = r ? r.moves : null;
  io.to(room.code).emit('game:dice', { playerIndex, dice, bot: isBot });
  if (r?.skipped) {
    io.to(room.code).emit('game:event', { type: 'three_sixes', playerIndex });
  } else if (r?.noMoves) {
    io.to(room.code).emit('game:event', { type: 'no_moves', playerIndex, dice });
  }
  emitRoom(io, room);
  if (r?.skipped || r?.noMoves) {
    scheduleBotTurn(io, room);
    return { ok: true, dice, skipped: !!r.skipped, noMoves: !!r.noMoves };
  }
  if (!isBot) {
    return { ok: true, dice, moves: moves || [] };
  }

  // Bot chooses a token after a short visual delay
  const delay = 650;
  const t = setTimeout(() => {
    botTimers.delete(room.code);
    if (!room.state || !room.state.diceRolled || room.state.turnIndex !== playerIndex) return;
    const tokenIndex = pickBotMove(room.state, playerIndex, dice);
    if (tokenIndex == null) {
      room.state.diceRolled = false;
      room.state.dice = null;
      room.state.turnIndex = nextTurnIndex(room.state, playerIndex);
      emitRoom(io, room);
      scheduleBotTurn(io, room);
      return;
    }
    completeMove(io, room, playerIndex, tokenIndex, { isBot: true });
  }, delay);
  botTimers.set(room.code, t);
  return { ok: true, dice, moves: moves || [], botMoving: true };
}

export function completeMove(io, room, playerIndex, tokenIndex, { isBot = false } = {}) {
  const s = room.state;
  if (!s || s.status !== 'playing' || s.turnIndex !== playerIndex) return { error: 'Not your turn' };
  const result = commitMove(s, playerIndex, tokenIndex);
  if (result.error) return result;
  room.state = result.state;
  io.to(room.code).emit('game:move', { playerIndex, tokenIndex, events: result.events, dice: s.dice, bot: isBot });
  emitRoom(io, room);
  if (room.state.status === 'finished') {
    finish(io, room);
  } else {
    scheduleBotTurn(io, room);
  }
  return { ok: true, events: result.events, captured: result.captured, extraTurn: result.extraTurn };
}

export function ensureRoom(code) {
  return rooms.get(String(code || '').toUpperCase());
}

export function createRoom({ host, maxPlayers = 4, mode = 'classic', isPrivate = false }) {
  if (!MODES[mode]) throw new Error('Invalid game mode');
  if (![2, 3, 4].includes(Number(maxPlayers))) throw new Error('Players must be 2, 3 or 4');
  const code = nanoid(6).toUpperCase().replace(/[^A-Z0-9]/g, 'A');
  const room = { code, mode, maxPlayers: Number(maxPlayers), isPrivate, hostId: host.id, state: null, createdAt: Date.now() };
  const colors = colorsForCount(room.maxPlayers);
  room.state = makeInitialState({ mode, status: 'waiting', players: [{ ...host, color: colors[0] }] });
  rooms.set(code, room);
  playerRoom.set(host.id, code);
  return room;
}

export function joinRoom(room, player) {
  if (room.state.status !== 'waiting') throw new Error('Game already started');
  const existing = room.state.players.find(p => p.id === player.id);
  if (existing) {
    existing.connected = true;
    existing._dcSince = null;
    existing.username = player.username;
    existing.avatar = player.avatar;
    playerRoom.set(player.id, room.code);
    return { room, reconnected: true, player: existing };
  }
  if (room.state.players.length >= room.maxPlayers) throw new Error('Room is full');
  const colors = colorsForCount(room.maxPlayers);
  const seat = room.state.players.length;
  const seated = {
    ...player,
    seat,
    color: colors[seat],
    connected: true,
    tokens: [-1, -1, -1, -1],
    finishedCount: 0,
    rank: null,
  };
  room.state.players.push(seated);
  playerRoom.set(player.id, room.code);
  return { room, reconnected: false, player: seated };
}

export function addBot(room) {
  if (room.state.status !== 'waiting') throw new Error('Game already started');
  if (room.state.players.length >= room.maxPlayers) throw new Error('Room is full');
  const colors = colorsForCount(room.maxPlayers);
  const seat = room.state.players.length;
  const bot = {
    id: `bot_${nanoid(6)}`,
    username: `Computer ${seat}`,
    avatar: '🤖',
    isComputer: true,
    userId: null,
    color: colors[seat],
    connected: true,
    seat,
    tokens: [-1, -1, -1, -1],
    finishedCount: 0,
    rank: null,
  };
  room.state.players.push(bot);
  return bot;
}

export function fillWithBots(room) {
  while (room.state.players.length < room.maxPlayers) addBot(room);
}

export function startRoom(room) {
  if (room.state.status !== 'waiting') throw new Error('Game already started');
  if (room.state.players.length < 2) throw new Error('Need at least 2 players');
  const colors = colorsForCount(room.maxPlayers);
  const players = room.state.players.map((p, i) => ({
    ...p,
    seat: i,
    color: colors[i],
    connected: p.isComputer ? true : p.connected !== false,
  }));
  room.state = makeInitialState({ mode: room.mode, status: 'playing', players });
  room.state.startedAt = Date.now();
  clearBotTimer(room.code);
}

export function disconnectPlayer(room, playerId) {
  const p = room.state.players.find(x => x.id === playerId);
  if (!p || p.isComputer) return;
  p.connected = false;
  p._dcSince = Date.now();
}

export function leaveRoom(io, room, playerId) {
  clearBotTimer(room.code);
  const p = room.state.players.find(x => x.id === playerId);
  if (!p) return;
  if (room.state.status === 'waiting') {
    room.state.players = room.state.players.filter(x => x.id !== playerId);
    if (room.state.players.length === 0) {
      rooms.delete(room.code);
      return;
    }
    if (room.hostId === playerId) room.hostId = room.state.players[0].id;
    const colors = colorsForCount(room.maxPlayers);
    room.state.players.forEach((pl, i) => { pl.color = colors[i]; pl.seat = i; });
  } else {
    // Replace a human who explicitly leaves mid-game with a bot so the match can continue.
    if (p.rank == null) {
      p.isComputer = true;
      p.connected = true;
      p.username = `${p.username} (bot)`;
      p.avatar = '🤖';
      p.userId = null;
      p._dcSince = null;
    } else {
      p.connected = false;
    }
  }
  playerRoom.delete(playerId);
  emitRoom(io, room);
  scheduleBotTurn(io, room);
}

export function findMatchmaking(maxPlayers, mode, excludeId) {
  for (const room of rooms.values()) {
    if (!room.isPrivate && room.mode === mode && room.maxPlayers === maxPlayers
      && room.state.status === 'waiting'
      && room.state.players.length < room.maxPlayers
      && !room.state.players.some(p => p.id === excludeId)) {
      return room;
    }
  }
  return null;
}

export function tickWatchdog(io) {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.finishedAt && now - room.finishedAt > 10 * 60 * 1000) { rooms.delete(room.code); continue; }
    if (room.state.status === 'waiting' && now - room.createdAt > 30 * 60 * 1000) { rooms.delete(room.code); continue; }
    if (room.state.status !== 'playing') continue;
    const s = room.state;
    const current = s.players[s.turnIndex];
    if (!current) continue;
    if (current.connected === false && !current.isComputer) {
      const since = current._dcSince || now;
      current._dcSince = since;
      if (now - since > DISCONNECT_SKIP_MS) {
        s.dice = null;
        s.diceRolled = false;
        s.consecutiveSixes = 0;
        s.lastAction = { type: 'disconnect_skip', playerIndex: s.turnIndex };
        s.turnIndex = nextTurnIndex(s, s.turnIndex);
        current._dcSince = now;
        emitRoom(io, room);
        scheduleBotTurn(io, room);
      }
    } else {
      current._dcSince = null;
    }
    // evict long-disconnected players (replace with bot) to keep games alive
    let evicted = false;
    for (const p of s.players) {
      if (!p.isComputer && p.connected === false && p._dcSince && now - p._dcSince > DISCONNECT_EVICT_MS && p.rank == null) {
        p.isComputer = true;
        p.connected = true;
        p.username = `${p.username} (bot)`;
        p.avatar = '🤖';
        p.userId = null;
        p._dcSince = null;
        evicted = true;
      }
    }
    if (evicted) { emitRoom(io, room); scheduleBotTurn(io, room); }
  }
}
