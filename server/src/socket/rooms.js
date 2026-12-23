import { nanoid } from 'nanoid';
import { makeInitialState, rollDice, movableTokens, applyMove, hasAnyMove, nextTurnIndex, colorsForCount } from '../game/ludo.js';
import GameModel from '../models/Game.js';
import User from '../models/User.js';

const rooms = new Map(); // code -> room
const playerRoom = new Map(); // playerId -> code
const socketIndex = new Map(); // socketId -> {playerId, roomCode}

function makePlayer({ id, username, avatar, isComputer=false, userId=null }) {
  return { id, username, avatar, isComputer, userId };
}

function roomSummary(room) {
  return {
    code: room.code,
    mode: room.mode,
    status: room.state.status,
    maxPlayers: room.maxPlayers,
    hostId: room.hostId,
    players: room.state.players.map(p => ({ id: p.id, username: p.username, avatar: p.avatar, color: p.color, isComputer: p.isComputer, connected: p.connected !== false, rank: p.rank, finishedCount: p.finishedCount })),
  };
}

function publicRoomState(room) {
  return {
    ...room.state,
    code: room.code,
    maxPlayers: room.maxPlayers,
    hostId: room.hostId,
  };
}

function emitRoom(io, room) {
  io.to(room.code).emit('room:state', publicRoomState(room));
}

function pickBotMove(state, playerIndex, dice) {
  const moves = movableTokens(state, playerIndex, dice);
  if (!moves.length) return null;
  const p = state.players[playerIndex];
  // prefer: finish, capture, leave base, advance furthest
  let best = moves[0], bestScore = -999;
  for (const t of moves) {
    const pos = p.tokens[t];
    let score = pos;
    if (pos === -1) score = 50; // enter
    const next = pos === -1 ? 0 : pos + dice;
    if (next === 57) score = 1000;
    // capture heuristic
    if (next >=0 && next <= 50) {
      const g = ( ( {red:0,green:13,yellow:26,blue:39}[p.color] + next ) % 52 );
      const safe = new Set([0,8,13,21,26,34,39,47]).has(g);
      if (!safe) {
        for (let pi=0; pi<state.players.length; pi++) {
          if (pi===playerIndex) continue;
          for (const op of state.players[pi].tokens) {
            if (op>=0 && op<=50) {
              const og = (({red:0,green:13,yellow:26,blue:39}[state.players[pi].color] + op) % 52);
              if (og===g) score += 200;
            }
          }
        }
      }
    }
    if (score > bestScore) { bestScore = score; best = t; }
  }
  return best;
}

async function persistGame(room) {
  try {
    const winner = room.state.players.find(p => p.rank === 1);
    const doc = await GameModel.create({
      roomCode: room.code,
      mode: room.mode,
      players: room.state.players.map(p => ({
        userId: p.userId || null,
        username: p.username,
        avatar: p.avatar,
        color: p.color,
        isComputer: !!p.isComputer,
        result: p.rank === 1 ? 'win' : (p.rank ? ank- : 'lose'),
        rank: p.rank || null,
      })),
      winnerId: winner?.userId || null,
      winnerName: winner?.username || null,
      status: 'finished',
      moves: room.state.moveLog.length,
      endedAt: new Date(),
    });
    // update user stats
    for (const p of room.state.players) {
      if (!p.userId) continue;
      const u = await User.findById(p.userId);
      if (!u) continue;
      u.gamesPlayed += 1;
      if (p.rank === 1) { u.wins += 1; u.coins += 100; }
      else { u.losses += 1; u.coins += 20; }
      // captured count approximation from move log
      const caps = room.state.moveLog.filter(m => m.events?.some(e => e.type==='capture' && e.by === room.state.players.indexOf(p))).length;
      u.tokensCaptured += caps;
      await u.save();
    }
    return doc;
  } catch (e) {
    console.error('persistGame error', e.message);
  }
}

function scheduleBotTurn(io, room) {
  const s = room.state;
  if (s.status !== 'playing') return;
  const p = s.players[s.turnIndex];
  if (!p || !p.isComputer || p.rank != null) return;
  setTimeout(() => {
    try { botStep(io, room); } catch(e) { console.error('botStep', e); }
  }, 900);
}

function botStep(io, room) {
  const s = room.state;
  if (s.status !== 'playing') return;
  const pi = s.turnIndex;
  const p = s.players[pi];
  if (!p || !p.isComputer || p.rank != null) return;

  if (!s.diceRolled) {
    const dice = rollDice();
    s.dice = dice;
    s.diceRolled = true;
    s.lastAction = { type:'roll', playerIndex: pi, dice };
    // three sixes rule
    if (dice === 6) s.consecutiveSixes = (s.consecutiveSixes || 0) + 1;
    else s.consecutiveSixes = 0;
    emitRoom(io, room);
    io.to(room.code).emit('game:dice', { playerIndex: pi, dice });

    if (s.consecutiveSixes >= 3) {
      s.consecutiveSixes = 0;
      s.diceRolled = false;
      s.dice = null;
      s.lastAction = { type:'three_sixes', playerIndex: pi };
      s.turnIndex = nextTurnIndex(s, pi);
      emitRoom(io, room);
      scheduleBotTurn(io, room);
      return;
    }

    if (!hasAnyMove(s, pi, dice)) {
      setTimeout(() => {
        s.diceRolled = false;
        s.dice = null;
        if (dice !== 6) s.turnIndex = nextTurnIndex(s, pi);
        else s.consecutiveSixes = 0; // six but no move (shouldn't happen normally) -> pass turn
        if (dice === 6) s.turnIndex = nextTurnIndex(s, pi);
        emitRoom(io, room);
        scheduleBotTurn(io, room);
      }, 700);
      return;
    }

    setTimeout(() => {
      const tokenIndex = pickBotMove(s, pi, dice);
      if (tokenIndex == null) { s.diceRolled=false; s.turnIndex=nextTurnIndex(s,pi); emitRoom(io,room); scheduleBotTurn(io,room); return; }
      const result = applyMove(s, pi, tokenIndex, dice);
      if (result.error) { s.diceRolled=false; s.turnIndex=nextTurnIndex(s,pi); emitRoom(io,room); scheduleBotTurn(io,room); return; }
      room.state = result.state;
      room.state.diceRolled = false;
      const rolledSix = dice === 6;
      const extra = result.extraTurn || rolledSix;
      if (!extra) {
        room.state.turnIndex = nextTurnIndex(room.state, pi);
        room.state.consecutiveSixes = 0;
      } else {
        // keep turn; consecutiveSixes already tracked
        if (!rolledSix) room.state.consecutiveSixes = 0;
      }
      room.state.dice = null;
      emitRoom(io, room);
      if (room.state.status === 'finished') { persistGame(room); io.to(room.code).emit('game:over', { winnerRanks: room.state.winnerRanks, players: room.state.players }); return; }
      scheduleBotTurn(io, room);
    }, 700);
  }
}

function ensureRoom(code) { return rooms.get(String(code||'').toUpperCase()); }

function createRoom({ host, maxPlayers=4, mode='classic', isPrivate=false }) {
  const code = nanoid(6).toUpperCase();
  const room = {
    code,
    mode,
    maxPlayers,
    isPrivate,
    hostId: host.id,
    state: null,
    createdAt: Date.now(),
  };
  const colors = colorsForCount(maxPlayers);
  room.state = makeInitialState({ mode, players: [{...host, color: colors[0], connected: true}] });
  room.state.status = 'waiting';
  rooms.set(code, room);
  playerRoom.set(host.id, code);
  return room;
}

function joinRoom(room, player) {
  if (room.state.players.length >= room.maxPlayers) throw new Error('Room is full');
  if (room.state.status !== 'waiting') throw new Error('Game already started');
  if (room.state.players.find(p => p.id === player.id)) return room;
  const colors = colorsForCount(room.maxPlayers);
  player.color = colors[room.state.players.length];
  player.connected = true;
  room.state.players.push({ ...player, seat: room.state.players.length, tokens:[-1,-1,-1,-1], finishedCount:0, rank:null });
  playerRoom.set(player.id, room.code);
  return room;
}

function addBot(room) {
  if (room.state.players.length >= room.maxPlayers) throw new Error('Room is full');
  const colors = colorsForCount(room.maxPlayers);
  const idx = room.state.players.length;
  const bot = { id: 'bot_'+nanoid(6), username: Bot , avatar: '🤖', isComputer: true, userId: null, color: colors[idx], connected: true, seat: idx, tokens:[-1,-1,-1,-1], finishedCount:0, rank:null };
  room.state.players.push(bot);
  return bot;
}

function startRoom(room) {
  if (room.state.players.length < 2) throw new Error('Need at least 2 players');
  // fill colors properly
  const colors = colorsForCount(room.maxPlayers);
  room.state.players.forEach((p,i)=>{ p.color = colors[i]; p.seat=i; p.tokens=[-1,-1,-1,-1]; p.finishedCount=0; p.rank=null; });
  room.state.status = 'playing';
  room.state.turnIndex = 0;
  room.state.dice = null;
  room.state.diceRolled = false;
  room.state.consecutiveSixes = 0;
  room.state.winnerRanks = [];
  room.state.moveLog = [];
  room.state.startedAt = Date.now();
}

function leaveRoom(io, room, playerId) {
  const p = room.state.players.find(x=>x.id===playerId);
  if (!p) return;
  if (room.state.status === 'waiting') {
    room.state.players = room.state.players.filter(x=>x.id!==playerId);
    if (room.state.players.length === 0) { rooms.delete(room.code); return; }
    if (room.hostId === playerId) room.hostId = room.state.players[0].id;
    // reassign colors
    const colors = colorsForCount(room.maxPlayers);
    room.state.players.forEach((pl,i)=>{ pl.color=colors[i]; pl.seat=i; });
  } else {
    p.connected = false;
    // if it's their turn, skip after timeout handled by reconnect/timeout; keep simple: auto skip
  }
  playerRoom.delete(playerId);
  emitRoom(io, room);
}

function findMatchmaking(maxPlayers, player) {
  for (const room of rooms.values()) {
    if (!room.isPrivate && room.mode==='classic' && room.maxPlayers===maxPlayers && room.state.status==='waiting' && room.state.players.length < room.maxPlayers) {
      return room;
    }
  }
  return null;
}

export { rooms, playerRoom, socketIndex, roomSummary, publicRoomState, emitRoom, scheduleBotTurn, ensureRoom, createRoom, joinRoom, addBot, startRoom, leaveRoom, findMatchmaking, persistGame };
