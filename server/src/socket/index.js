import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import { safeUser } from '../utils/auth.js';
import { rooms, socketIndex, roomSummary, publicRoomState, emitRoom, scheduleBotTurn, ensureRoom, createRoom, joinRoom, addBot, startRoom, leaveRoom, findMatchmaking, persistGame } from './rooms.js';
import { rollDice, hasAnyMove, applyMove, nextTurnIndex, movableTokens } from '../game/ludo.js';

function getUserFromToken(token) {
  if (!token) return null;
  try { return jwt.verify(token, process.env.JWT_SECRET || 'dev_secret'); } catch { return null; }
}

async function resolvePlayer(socket, { token, guestName, avatar }) {
  const payload = getUserFromToken(token);
  if (payload?.id) {
    const u = await User.findById(payload.id).lean();
    if (u) return { id: 'u_' + u._id.toString(), userId: u._id.toString(), username: u.username, avatar: u.avatar || avatar || '🙂', isComputer:false };
  }
  const name = String(guestName || 'Guest').trim().slice(0,18) || ('Guest' + Math.floor(Math.random()*1000));
  return { id: 'g_' + socket.id, userId: null, username: name, avatar: avatar || '🙂', isComputer:false };
}

export function registerSocketHandlers(io) {
  io.on('connection', (socket) => {
    socket.data.player = null;

    socket.on('auth:hello', async (data, cb) => {
      try {
        const player = await resolvePlayer(socket, data || {});
        socket.data.player = player;
        cb?.({ ok: true, player: safePlayer(player) });
      } catch (e) { cb?.({ ok:false, error: e.message }); }
    });

    socket.on('room:create', async (data, cb) => {
      try {
        const player = socket.data.player || await resolvePlayer(socket, data || {});
        socket.data.player = player;
        const maxPlayers = [2,3,4].includes(Number(data?.maxPlayers)) ? Number(data.maxPlayers) : 4;
        const mode = data?.mode || 'classic';
        const isPrivate = !!data?.isPrivate;
        const room = createRoom({ host: player, maxPlayers, mode, isPrivate });
        socket.join(room.code);
        socketIndex.set(socket.id, { playerId: player.id, roomCode: room.code });
        cb?.({ ok:true, room: publicRoomState(room) });
        emitRoom(io, room);
      } catch (e) { cb?.({ ok:false, error: e.message }); }
    });

    socket.on('room:join', async (data, cb) => {
      try {
        const player = socket.data.player || await resolvePlayer(socket, data || {});
        socket.data.player = player;
        const code = String(data?.code || '').toUpperCase().trim();
        const room = ensureRoom(code);
        if (!room) return cb?.({ ok:false, error: 'Room not found' });
        // reconnect case
        const existing = room.state.players.find(p => p.id === player.id);
        if (existing) {
          existing.connected = true;
          socket.join(room.code);
          socketIndex.set(socket.id, { playerId: player.id, roomCode: room.code });
          cb?.({ ok:true, room: publicRoomState(room), reconnected:true });
          emitRoom(io, room);
          return;
        }
        joinRoom(room, player);
        socket.join(room.code);
        socketIndex.set(socket.id, { playerId: player.id, roomCode: room.code });
        cb?.({ ok:true, room: publicRoomState(room) });
        emitRoom(io, room);
      } catch (e) { cb?.({ ok:false, error: e.message }); }
    });

    socket.on('room:quick', async (data, cb) => {
      try {
        const player = socket.data.player || await resolvePlayer(socket, data || {});
        socket.data.player = player;
        const maxPlayers = [2,3,4].includes(Number(data?.maxPlayers)) ? Number(data.maxPlayers) : 4;
        let room = findMatchmaking(maxPlayers, player);
        if (!room) {
          room = createRoom({ host: player, maxPlayers, mode: data?.mode || 'classic', isPrivate:false });
          socket.join(room.code);
          socketIndex.set(socket.id, { playerId: player.id, roomCode: room.code });
          cb?.({ ok:true, room: publicRoomState(room), queued:true });
          emitRoom(io, room);
          return;
        }
        joinRoom(room, player);
        socket.join(room.code);
        socketIndex.set(socket.id, { playerId: player.id, roomCode: room.code });
        // auto start when full
        if (room.state.players.length === room.maxPlayers) {
          startRoom(room);
          emitRoom(io, room);
          scheduleBotTurn(io, room);
        } else {
          emitRoom(io, room);
        }
        cb?.({ ok:true, room: publicRoomState(room), queued:false });
      } catch (e) { cb?.({ ok:false, error: e.message }); }
    });

    socket.on('room:addBot', (data, cb) => {
      try {
        const info = socketIndex.get(socket.id);
        const room = ensureRoom(info?.roomCode);
        if (!room) return cb?.({ ok:false, error:'Room not found' });
        if (room.hostId !== socket.data.player?.id) return cb?.({ ok:false, error:'Only host can add bot' });
        addBot(room);
        emitRoom(io, room);
        cb?.({ ok:true, room: publicRoomState(room) });
      } catch (e) { cb?.({ ok:false, error:e.message }); }
    });

    socket.on('room:start', (data, cb) => {
      try {
        const info = socketIndex.get(socket.id);
        const room = ensureRoom(info?.roomCode);
        if (!room) return cb?.({ ok:false, error:'Room not found' });
        if (room.hostId !== socket.data.player?.id) return cb?.({ ok:false, error:'Only host can start' });
        startRoom(room);
        emitRoom(io, room);
        scheduleBotTurn(io, room);
        cb?.({ ok:true });
      } catch (e) { cb?.({ ok:false, error:e.message }); }
    });

    socket.on('game:roll', (data, cb) => {
      try {
        const info = socketIndex.get(socket.id);
        const room = ensureRoom(info?.roomCode);
        if (!room) return cb?.({ ok:false, error:'Room not found' });
        const s = room.state;
        if (s.status !== 'playing') return cb?.({ ok:false, error:'Game not started' });
        const pi = s.turnIndex;
        const p = s.players[pi];
        if (!p || p.id !== socket.data.player?.id) return cb?.({ ok:false, error:'Not your turn' });
        if (s.diceRolled) return cb?.({ ok:false, error:'Dice already rolled' });
        const dice = rollDice();
        s.dice = dice;
        s.diceRolled = true;
        s.lastAction = { type:'roll', playerIndex: pi, dice };
        if (dice === 6) s.consecutiveSixes = (s.consecutiveSixes || 0) + 1;
        else s.consecutiveSixes = 0;
        io.to(room.code).emit('game:dice', { playerIndex: pi, dice });

        if (s.consecutiveSixes >= 3) {
          s.consecutiveSixes = 0;
          s.diceRolled = false;
          s.dice = null;
          s.lastAction = { type:'three_sixes', playerIndex: pi };
          s.turnIndex = nextTurnIndex(s, pi);
          emitRoom(io, room);
          scheduleBotTurn(io, room);
          return cb?.({ ok:true, dice, skipped:true, reason:'three_sixes' });
        }

        const moves = movableTokens(s, pi, dice);
        if (moves.length === 0) {
          s.diceRolled = false;
          s.dice = null;
          s.lastAction = { type:'no_moves', playerIndex: pi, dice };
          if (dice !== 6) { s.turnIndex = nextTurnIndex(s, pi); s.consecutiveSixes = 0; }
          else { s.turnIndex = nextTurnIndex(s, pi); s.consecutiveSixes = 0; } // six but no moves (rare) pass turn
          emitRoom(io, room);
          scheduleBotTurn(io, room);
          return cb?.({ ok:true, dice, noMoves:true });
        }

        // auto-move if only one option
        let autoMoved = false;
        if (moves.length === 1) {
          const result = applyMove(s, pi, moves[0], dice);
          if (!result.error) {
            room.state = result.state;
            room.state.diceRolled = false;
            const rolledSix = dice === 6;
            const extra = result.extraTurn || rolledSix;
            if (!extra) { room.state.turnIndex = nextTurnIndex(room.state, pi); room.state.consecutiveSixes = 0; }
            else if (!rolledSix) { room.state.consecutiveSixes = 0; }
            room.state.dice = null;
            autoMoved = true;
            emitRoom(io, room);
            if (room.state.status === 'finished') { persistGame(room); io.to(room.code).emit('game:over', { winnerRanks: room.state.winnerRanks, players: room.state.players }); }
            else scheduleBotTurn(io, room);
            return cb?.({ ok:true, dice, autoMoved:true, tokenIndex:moves[0], events: result.events });
          }
        }

        emitRoom(io, room);
        cb?.({ ok:true, dice, moves });
      } catch (e) { cb?.({ ok:false, error:e.message }); }
    });

    socket.on('game:move', (data, cb) => {
      try {
        const info = socketIndex.get(socket.id);
        const room = ensureRoom(info?.roomCode);
        if (!room) return cb?.({ ok:false, error:'Room not found' });
        const s = room.state;
        if (s.status !== 'playing') return cb?.({ ok:false, error:'Game not started' });
        const pi = s.turnIndex;
        const p = s.players[pi];
        if (!p || p.id !== socket.data.player?.id) return cb?.({ ok:false, error:'Not your turn' });
        if (!s.diceRolled || s.dice == null) return cb?.({ ok:false, error:'Roll dice first' });
        const tokenIndex = Number(data?.tokenIndex);
        if (![0,1,2,3].includes(tokenIndex)) return cb?.({ ok:false, error:'Invalid token' });
        const dice = s.dice;
        const result = applyMove(s, pi, tokenIndex, dice);
        if (result.error) return cb?.({ ok:false, error: result.error });
        room.state = result.state;
        room.state.diceRolled = false;
        const rolledSix = dice === 6;
        const extra = result.extraTurn || rolledSix;
        if (!extra) { room.state.turnIndex = nextTurnIndex(room.state, pi); room.state.consecutiveSixes = 0; }
        else if (!rolledSix) { room.state.consecutiveSixes = 0; }
        room.state.dice = null;
        emitRoom(io, room);
        if (room.state.status === 'finished') { persistGame(room); io.to(room.code).emit('game:over', { winnerRanks: room.state.winnerRanks, players: room.state.players }); }
        else scheduleBotTurn(io, room);
        cb?.({ ok:true, events: result.events });
      } catch (e) { cb?.({ ok:false, error:e.message }); }
    });

    socket.on('chat:message', (data, cb) => {
      const info = socketIndex.get(socket.id);
      const room = ensureRoom(info?.roomCode);
      if (!room || !socket.data.player) return cb?.({ ok:false, error:'Not in room' });
      const text = String(data?.text || '').trim().slice(0, 200);
      if (!text) return cb?.({ ok:false, error:'Empty' });
      const msg = { id: Date.now()+Math.random(), playerId: socket.data.player.id, username: socket.data.player.username, avatar: socket.data.player.avatar, text, at: Date.now() };
      io.to(room.code).emit('chat:message', msg);
      cb?.({ ok:true });
    });

    socket.on('chat:emoji', (data, cb) => {
      const info = socketIndex.get(socket.id);
      const room = ensureRoom(info?.roomCode);
      if (!room || !socket.data.player) return cb?.({ ok:false, error:'Not in room' });
      const emoji = String(data?.emoji || '😀').slice(0, 4);
      io.to(room.code).emit('chat:emoji', { playerId: socket.data.player.id, username: socket.data.player.username, emoji, at: Date.now() });
      cb?.({ ok:true });
    });

    socket.on('room:leave', (data, cb) => {
      const info = socketIndex.get(socket.id);
      const room = ensureRoom(info?.roomCode);
      if (room && socket.data.player) {
        leaveRoom(io, room, socket.data.player.id);
        socket.leave(room.code);
      }
      socketIndex.delete(socket.id);
      cb?.({ ok:true });
    });

    socket.on('disconnect', () => {
      const info = socketIndex.get(socket.id);
      const room = ensureRoom(info?.roomCode);
      if (room && socket.data.player) {
        const p = room.state.players.find(x=>x.id===socket.data.player.id);
        if (p) p.connected = false;
        emitRoom(io, room);
        // keep them in room for reconnection
      }
      socketIndex.delete(socket.id);
    });
  });
}

function safePlayer(p) { return { id: p.id, username: p.username, avatar: p.avatar, userId: p.userId }; }
