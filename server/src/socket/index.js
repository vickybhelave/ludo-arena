import { nanoid } from 'nanoid';
import { verify } from '../utils/auth.js';
import { findUserById } from '../utils/store.js';
import {
  rooms, playerRoom, socketIndex, publicRoomState, emitRoom,
  scheduleBotTurn, ensureRoom, createRoom, joinRoom, addBot, fillWithBots,
  startRoom, leaveRoom, disconnectPlayer, findMatchmaking, stepTurn, completeMove,
} from './rooms.js';

function safePlayer(p) {
  return { id: p.id, username: p.username, avatar: p.avatar, userId: p.userId };
}

async function resolvePlayer(socket, data = {}) {
  const payload = verify(data.token);
  if (payload?.id) {
    const u = await findUserById(payload.id);
    if (u) {
      return {
        id: `u_${u.id}`,
        userId: u.id,
        username: u.username,
        avatar: u.avatar || data.avatar || '🙂',
        isComputer: false,
      };
    }
  }
  const stableId = String(data.clientPlayerId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)
    || nanoid(12);
  const name = String(data.guestName || 'Guest').trim().slice(0, 18) || `Guest${Math.floor(Math.random() * 1000)}`;
  return {
    id: `g_${stableId}`,
    userId: null,
    username: name,
    avatar: data.avatar || '🙂',
    isComputer: false,
  };
}

function bindSocket(io, socket, player, room) {
  // If the same identity moves to another room, detach cleanly from the old one.
  const prevCode = playerRoom.get(player.id);
  if (prevCode && prevCode !== room.code) {
    socket.leave(prevCode);
    const prevRoom = ensureRoom(prevCode);
    const prevSeat = prevRoom?.state.players.find(p => p.id === player.id);
    if (prevSeat && !prevSeat.isComputer) {
      disconnectPlayer(prevRoom, player.id);
      emitRoom(io, prevRoom);
      if (prevRoom.state.status === 'playing') scheduleBotTurn(io, prevRoom);
    }
  }
  socket.data.player = player;
  socket.join(room.code);
  socketIndex.set(socket.id, { playerId: player.id, roomCode: room.code });
  playerRoom.set(player.id, room.code);
  const seated = room.state.players.find(p => p.id === player.id);
  if (seated) { seated.connected = true; seated._dcSince = null; }
  // update identity if profile changed
  if (seated) { seated.username = player.username; seated.avatar = player.avatar; }
}

function emitChatHistory(socket, room) {
  if (room?.chat?.length) socket.emit('chat:history', room.chat);
}

export function registerSocketHandlers(io) {
  io.on('connection', socket => {
    socket.data.player = null;

    socket.on('auth:hello', async (data, cb) => {
      try {
        const player = await resolvePlayer(socket, data || {});
        socket.data.player = player;
        // Automatic state resync & rejoin after a reload / dropped connection
        const code = playerRoom.get(player.id);
        const room = code ? ensureRoom(code) : null;
        let rejoined = null;
        if (room && room.state.players.some(p => p.id === player.id)) {
          bindSocket(io, socket, player, room);
          emitRoom(io, room);
          emitChatHistory(socket, room);
          rejoined = publicRoomState(room);
        }
        cb?.({ ok: true, player: safePlayer(player), room: rejoined, reconnected: !!rejoined });
      } catch (e) { cb?.({ ok: false, error: e.message }); }
    });

    socket.on('room:create', async (data, cb) => {
      try {
        const player = socket.data.player || await resolvePlayer(socket, data || {});
        const room = createRoom({
          host: player,
          maxPlayers: data?.maxPlayers,
          mode: data?.mode || 'classic',
          isPrivate: !!data?.isPrivate,
        });
        room.chat = [];
        bindSocket(io, socket, player, room);
        cb?.({ ok: true, room: publicRoomState(room) });
        emitRoom(io, room);
      } catch (e) { cb?.({ ok: false, error: e.message }); }
    });

    socket.on('room:join', async (data, cb) => {
      try {
        const player = socket.data.player || await resolvePlayer(socket, data || {});
        const code = String(data?.code || '').toUpperCase().trim();
        const room = ensureRoom(code);
        if (!room) return cb?.({ ok: false, error: 'Room not found' });
        const res = joinRoom(room, player);
        bindSocket(io, socket, player, res.room);
        cb?.({ ok: true, room: publicRoomState(res.room), reconnected: res.reconnected });
        emitRoom(io, res.room);
        emitChatHistory(socket, res.room);
        scheduleBotTurn(io, res.room);
      } catch (e) { cb?.({ ok: false, error: e.message }); }
    });

    socket.on('room:quick', async (data, cb) => {
      try {
        const player = socket.data.player || await resolvePlayer(socket, data || {});
        const maxPlayers = [2, 3, 4].includes(Number(data?.maxPlayers)) ? Number(data.maxPlayers) : 4;
        const mode = data?.mode || 'classic';
        let room = findMatchmaking(maxPlayers, mode, player.id);
        let queued = false;
        if (!room) {
          room = createRoom({ host: player, maxPlayers, mode, isPrivate: false });
          room.chat = [];
          queued = true;
        } else {
          joinRoom(room, player);
        }
        bindSocket(io, socket, player, room);
        if (room.state.players.length === room.maxPlayers) {
          startRoom(room);
          emitRoom(io, room);
          scheduleBotTurn(io, room);
        } else {
          emitRoom(io, room);
        }
        cb?.({ ok: true, room: publicRoomState(room), queued });
      } catch (e) { cb?.({ ok: false, error: e.message }); }
    });

    function currentRoom() {
      const info = socketIndex.get(socket.id);
      return info ? ensureRoom(info.roomCode) : null;
    }

    function requireHost(cb) {
      const room = currentRoom();
      if (!room) { cb?.({ ok: false, error: 'Room not found' }); return null; }
      if (room.hostId !== socket.data.player?.id) { cb?.({ ok: false, error: 'Only the host can do this' }); return null; }
      return room;
    }

    socket.on('room:addBot', (_data, cb) => {
      try {
        const room = requireHost(cb);
        if (!room) return;
        addBot(room);
        emitRoom(io, room);
        cb?.({ ok: true, room: publicRoomState(room) });
      } catch (e) { cb?.({ ok: false, error: e.message }); }
    });

    socket.on('room:fillBots', (_data, cb) => {
      try {
        const room = requireHost(cb);
        if (!room) return;
        fillWithBots(room);
        emitRoom(io, room);
        cb?.({ ok: true, room: publicRoomState(room) });
      } catch (e) { cb?.({ ok: false, error: e.message }); }
    });

    socket.on('room:start', (_data, cb) => {
      try {
        const room = requireHost(cb);
        if (!room) return;
        startRoom(room);
        emitRoom(io, room);
        scheduleBotTurn(io, room, 500);
        cb?.({ ok: true, room: publicRoomState(room) });
      } catch (e) { cb?.({ ok: false, error: e.message }); }
    });

    socket.on('room:resync', (_data, cb) => {
      const room = currentRoom();
      if (!room) return cb?.({ ok: false, error: 'Room not found' });
      cb?.({ ok: true, room: publicRoomState(room) });
      emitRoom(io, room);
      emitChatHistory(socket, room);
      scheduleBotTurn(io, room);
    });

    socket.on('game:roll', (_data, cb) => {
      try {
        const room = currentRoom();
        if (!room) return cb?.({ ok: false, error: 'Room not found' });
        const s = room.state;
        if (s.status !== 'playing') return cb?.({ ok: false, error: 'Game not started' });
        if (s.players[s.turnIndex]?.id !== socket.data.player?.id) return cb?.({ ok: false, error: 'Not your turn' });
        const res = stepTurn(io, room, s.turnIndex);
        cb?.(res.error ? { ok: false, error: res.error } : { ok: true, dice: res.dice, moves: res.moves, skipped: res.skipped, noMoves: res.noMoves });
      } catch (e) { cb?.({ ok: false, error: e.message }); }
    });

    socket.on('game:move', (data, cb) => {
      try {
        const room = currentRoom();
        if (!room) return cb?.({ ok: false, error: 'Room not found' });
        const s = room.state;
        if (s.status !== 'playing') return cb?.({ ok: false, error: 'Game not started' });
        if (s.players[s.turnIndex]?.id !== socket.data.player?.id) return cb?.({ ok: false, error: 'Not your turn' });
        const tokenIndex = Number(data?.tokenIndex);
        if (![0, 1, 2, 3].includes(tokenIndex)) return cb?.({ ok: false, error: 'Invalid token' });
        const res = completeMove(io, room, s.turnIndex, tokenIndex);
        cb?.(res.error ? { ok: false, error: res.error } : { ok: true, events: res.events, captured: res.captured });
      } catch (e) { cb?.({ ok: false, error: e.message }); }
    });

    socket.on('chat:message', (data, cb) => {
      const room = currentRoom();
      if (!room || !socket.data.player) return cb?.({ ok: false, error: 'Not in a room' });
      const text = String(data?.text || '').trim().slice(0, 200);
      if (!text) return cb?.({ ok: false, error: 'Empty message' });
      const msg = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        playerId: socket.data.player.id,
        username: socket.data.player.username,
        avatar: socket.data.player.avatar,
        text,
        at: Date.now(),
      };
      room.chat = [...(room.chat || []), msg].slice(-50);
      io.to(room.code).emit('chat:message', msg);
      cb?.({ ok: true });
    });

    socket.on('chat:emoji', (data, cb) => {
      const room = currentRoom();
      if (!room || !socket.data.player) return cb?.({ ok: false, error: 'Not in a room' });
      const emoji = String(data?.emoji || '😀').slice(0, 8);
      const reaction = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        playerId: socket.data.player.id,
        username: socket.data.player.username,
        emoji,
        at: Date.now(),
      };
      io.to(room.code).emit('chat:emoji', reaction);
      cb?.({ ok: true });
    });

    socket.on('room:leave', (_data, cb) => {
      const room = currentRoom();
      if (room && socket.data.player) {
        leaveRoom(io, room, socket.data.player.id);
        socket.leave(room.code);
      }
      socketIndex.delete(socket.id);
      cb?.({ ok: true });
    });

    socket.on('disconnect', () => {
      const info = socketIndex.get(socket.id);
      const room = info ? ensureRoom(info.roomCode) : null;
      if (room && socket.data.player) disconnectPlayer(room, socket.data.player.id);
      socketIndex.delete(socket.id);
    });
  });
}
