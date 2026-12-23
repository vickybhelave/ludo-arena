import assert from 'node:assert/strict';
import { io as ioClient } from 'socket.io-client';
import { createAppServer } from '../src/index.js';
import { rooms, tickWatchdog } from '../src/socket/rooms.js';
import { movableTokens } from '../src/game/ludo.js';

const { server, io } = createAppServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const PORT = server.address().port;
const URL = `http://127.0.0.1:${PORT}`;
const API = URL;

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok', name);
}

function client(extra = {}) {
  const socket = ioClient(URL, { transports: ['websocket'], reconnection: false });
  return socket;
}

function ack(socket, event, data = {}) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timeout waiting for ack ${event}`)), 4000);
    socket.emit(event, data, r => { clearTimeout(t); resolve(r); });
  });
}

function waitFor(socket, event, pred = () => true, ms = 4000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { socket.off(event, handler); reject(new Error(`Timeout waiting for ${event}`)); }, ms);
    const handler = (...args) => {
      if (pred(...args)) { clearTimeout(t); socket.off(event, handler); resolve(args[0]); }
    };
    socket.on(event, handler);
  });
}

async function api(path, opts = {}, token = '') {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, { ...opts, headers });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

const sockets = [];
function track(s) { sockets.push(s); return s; }

console.log('Multiplayer & API integration tests');

try {
  await test('health endpoint reports memory store when Mongo is absent', async () => {
    const r = await api('/api/health');
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.ok(['memory', 'mongodb'].includes(r.data.store));
  });

  let tokenA, tokenB, userA, alicePlayerId, bobPlayerId;
  await test('register, duplicate rejection, login, profile, daily bonus', async () => {
    const r1 = await api('/api/auth/register', { method: 'POST', body: JSON.stringify({ username: 'alice', password: 'secret', avatar: '🦁' }) });
    assert.equal(r1.status, 200);
    tokenA = r1.data.token; userA = r1.data.user;
    assert.equal(userA.coins, 1000);
    assert.equal(userA.dailyBonusAvailable, true);
    const dup = await api('/api/auth/register', { method: 'POST', body: JSON.stringify({ username: 'alice', password: 'secret' }) });
    assert.equal(dup.status, 409);
    const bad = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'alice', password: 'wrong' }) });
    assert.equal(bad.status, 401);
    const login = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'alice', password: 'secret' }) });
    assert.equal(login.status, 200);
    const r2 = await api('/api/auth/register', { method: 'POST', body: JSON.stringify({ username: 'bob', password: 'secret' }) });
    tokenB = r2.data.token;
    const me = await api('/api/auth/me', {}, tokenA);
    assert.equal(me.data.user.username, 'alice');
    const bonus = await api('/api/user/daily-bonus', { method: 'POST' }, tokenA);
    assert.equal(bonus.status, 200);
    assert.ok(bonus.data.bonus >= 100 && bonus.data.bonus < 200);
    assert.equal(bonus.data.user.coins, 1000 + bonus.data.bonus);
    const again = await api('/api/user/daily-bonus', { method: 'POST' }, tokenA);
    assert.equal(again.status, 400);
    const av = await api('/api/user/profile', { method: 'POST', body: JSON.stringify({ avatar: '👑' }) }, tokenA);
    assert.equal(av.data.user.avatar, '👑');
    const lb = await api('/api/user/leaderboard');
    assert.ok(lb.data.leaderboard.length >= 2);
  });

  await test('private room creation, join, host authorization, chat & emoji', async () => {
    const a = track(client());
    const b = track(client());
    await Promise.all([waitFor(a, 'connect'), waitFor(b, 'connect')]);
    const ha = await ack(a, 'auth:hello', { token: tokenA, clientPlayerId: 'clientA' });
    const hb = await ack(b, 'auth:hello', { token: tokenB, clientPlayerId: 'clientB' });
    assert.equal(ha.ok, true);
    assert.equal(hb.ok, true);
    alicePlayerId = ha.player.id;
    bobPlayerId = hb.player.id;
    const created = await ack(a, 'room:create', { maxPlayers: 2, mode: 'classic', isPrivate: true });
    assert.equal(created.ok, true);
    const code = created.room.code;
    const join = await ack(b, 'room:join', { code: code.toLowerCase() });
    assert.equal(join.ok, true);
    assert.equal(join.room.players.length, 2);
    assert.equal(created.room.isPrivate, true);
    const badStart = await ack(b, 'room:start');
    assert.equal(badStart.ok, false);
    assert.match(badStart.error, /host/i);
    const badJoin = await ack(track(client()), 'room:join', { code: 'ZZZZZZ' });
    assert.equal(badJoin.ok, false);

    const chatPromise = waitFor(b, 'chat:message', m => m.text === 'glhf');
    await ack(a, 'chat:message', { text: 'glhf' });
    assert.equal((await chatPromise).username, 'alice');
    const emojiPromise = waitFor(a, 'chat:emoji', e => e.emoji === '🎉');
    await ack(b, 'chat:emoji', { emoji: '🎉' });
    assert.equal((await emojiPromise).username, 'bob');
  });

  await test('turn enforcement, roll & move sync, reconnection with state resync', async () => {
    const a = track(client());
    const b = track(client());
    await Promise.all([waitFor(a, 'connect'), waitFor(b, 'connect')]);
    await ack(a, 'auth:hello', { token: tokenA, clientPlayerId: 'clientA' });
    await ack(b, 'auth:hello', { token: tokenB, clientPlayerId: 'clientB' });
    const created = await ack(a, 'room:create', { maxPlayers: 2, mode: 'classic', isPrivate: true });
    const code = created.room.code;
    await ack(b, 'room:join', { code });
    assert.equal((await ack(a, 'room:start')).ok, true);

    // Bob cannot roll on Alice's turn
    assert.equal((await ack(b, 'game:roll')).ok, false);
    assert.equal((await ack(a, 'game:move', { tokenIndex: 0 })).ok, false);

    // Roll/move with whichever player's turn it is until a move is confirmed
    let moved = false;
    for (let i = 0; i < 12 && !moved; i++) {
      const state = (await ack(a, 'room:resync')).room;
      const actor = state.players[state.turnIndex].id === alicePlayerId ? a : b;
      const roll = await ack(actor, 'game:roll');
      assert.equal(roll.ok, true);
      if (roll.moves?.length) {
        const invalid = await ack(actor, 'game:move', { tokenIndex: 9 });
        assert.equal(invalid.ok, false);
        const movePromise = waitFor(actor === a ? b : a, 'game:move');
        const mv = await ack(actor, 'game:move', { tokenIndex: roll.moves[0] });
        assert.equal(mv.ok, true);
        await movePromise;
        moved = true;
      }
    }
    assert.equal(moved, true, 'a legal move was completed and broadcast');

    // Reconnect Alice with a brand-new socket but same clientPlayerId
    const before = (await ack(a, 'room:resync')).room;
    const a2 = track(client());
    await waitFor(a2, 'connect');
    const reconnected = await ack(a2, 'auth:hello', { token: tokenA, clientPlayerId: 'clientA' });
    assert.equal(reconnected.reconnected, true);
    assert.equal(reconnected.room.code, code);
    assert.deepEqual(reconnected.room.players.map(p => p.tokens), before.players.map(p => p.tokens));
    assert.equal(reconnected.room.turnIndex, before.turnIndex);
    a.disconnect();
  });

  await test('quick matchmaking pairs players and auto-starts a 2P game', async () => {
    const c = track(client());
    const d = track(client());
    await Promise.all([waitFor(c, 'connect'), waitFor(d, 'connect')]);
    await ack(c, 'auth:hello', { token: tokenA, clientPlayerId: 'clientC' });
    await ack(d, 'auth:hello', { token: tokenB, clientPlayerId: 'clientD' });
    const q1 = await ack(c, 'room:quick', { maxPlayers: 2, mode: 'fast' });
    assert.equal(q1.ok, true);
    assert.equal(q1.queued, true);
    const q2 = await ack(d, 'room:quick', { maxPlayers: 2, mode: 'fast' });
    assert.equal(q2.ok, true);
    assert.equal(q2.room.code, q1.room.code);
    assert.equal(q2.room.status, 'playing');
    assert.equal(q2.room.mode, 'fast');
    assert.equal(q2.room.players[0].tokens[0], 0); // fast mode deployment
  });

  await test('private rooms are excluded from quick matchmaking', async () => {
    const p = track(client());
    const q = track(client());
    await Promise.all([waitFor(p, 'connect'), waitFor(q, 'connect')]);
    await ack(p, 'auth:hello', { token: tokenA, clientPlayerId: 'clientP' });
    await ack(q, 'auth:hello', { token: tokenB, clientPlayerId: 'clientQ' });
    const priv = await ack(p, 'room:create', { maxPlayers: 2, mode: 'master', isPrivate: true });
    const quick = await ack(q, 'room:quick', { maxPlayers: 2, mode: 'master' });
    assert.equal(quick.room.code !== priv.room.code, true);
    assert.equal(quick.queued, true);
  });

  await test('computer bot takes its turn automatically', async () => {
    const a = track(client());
    await waitFor(a, 'connect');
    await ack(a, 'auth:hello', { token: tokenA, clientPlayerId: 'clientBotHost' });
    const created = await ack(a, 'room:create', { maxPlayers: 2, mode: 'classic', isPrivate: true });
    assert.equal((await ack(a, 'room:addBot')).ok, true);
    assert.equal((await ack(a, 'room:start')).ok, true);
    const code = created.room.code;
    // Player rolls; whether extra turn or not, once it becomes the bot's turn it should roll automatically
    for (let i = 0; i < 8; i++) {
      const s = (await ack(a, 'room:resync')).room;
      if (s.players[s.turnIndex].isComputer) break;
      const roll = await ack(a, 'game:roll');
      if (roll.moves?.length) {
        await ack(a, 'game:move', { tokenIndex: roll.moves[0] });
      }
    }
    const diceFromBot = waitFor(a, 'game:dice', d => d.bot === true, 5000);
    const ev = await diceFromBot;
    assert.ok(ev.dice >= 1 && ev.dice <= 6);
  });

  await test('disconnect watchdog skips disconnected current player', async () => {
    const a = track(client());
    const b = track(client());
    await Promise.all([waitFor(a, 'connect'), waitFor(b, 'connect')]);
    await ack(a, 'auth:hello', { token: tokenA, clientPlayerId: 'clientWdA' });
    await ack(b, 'auth:hello', { token: tokenB, clientPlayerId: 'clientWdB' });
    const created = await ack(a, 'room:create', { maxPlayers: 2, mode: 'classic', isPrivate: true });
    await ack(b, 'room:join', { code: created.room.code });
    await ack(a, 'room:start');
    a.disconnect();
    await new Promise(r => setTimeout(r, 120));
    const room = rooms.get(created.room.code);
    assert.equal(room.state.players[0].connected, false);
    assert.equal(room.state.turnIndex, 0);
    room.state.players[0]._dcSince = Date.now() - 40000;
    const statePromise = waitFor(b, 'room:state', s => s.turnIndex === 1);
    tickWatchdog(io);
    await statePromise;
    assert.equal(room.state.turnIndex, 1);
    assert.equal(room.state.players[1].connected, true);
  });

  await test('game finish persists history and updates stats/coins', async () => {
    const a = track(client());
    const b = track(client());
    await Promise.all([waitFor(a, 'connect'), waitFor(b, 'connect')]);
    await ack(a, 'auth:hello', { token: tokenA, clientPlayerId: 'clientFinA' });
    await ack(b, 'auth:hello', { token: tokenB, clientPlayerId: 'clientFinB' });
    const created = await ack(a, 'room:create', { maxPlayers: 2, mode: 'classic', isPrivate: true });
    await ack(b, 'room:join', { code: created.room.code });
    await ack(a, 'room:start');
    const room = rooms.get(created.room.code);
    // Fast-forward Alice to 3 finished tokens + 1 at 56
    room.state.players[0].tokens = [57, 57, 57, 56];
    room.state.players[0].finishedCount = 3;
    room.state.turnIndex = 0;
    room.state.dice = 1;
    room.state.diceRolled = true;
    const overPromise = waitFor(a, 'game:over');
    const mv = await ack(a, 'game:move', { tokenIndex: 3 });
    assert.equal(mv.ok, true);
    const over = await overPromise;
    assert.equal(over.winner.username, 'alice');
    const hist = await api('/api/user/history', {}, tokenA);
    assert.equal(hist.status, 200);
    assert.ok(hist.data.games.some(g => g.roomCode === created.room.code));
    const me = await api('/api/auth/me', {}, tokenA);
    assert.equal(me.data.user.wins, 1);
    assert.ok(me.data.user.coins > 1000);
  });
} finally {
  sockets.forEach(s => s.disconnect());
  for (const r of rooms.values()) {
    // clear any pending bot timers by ending rooms
    r.state.status = 'finished';
  }
  rooms.clear();
  io.close();
  await new Promise(resolve => server.close(resolve));
}

console.log(`ALL ${passed} MULTIPLAYER TESTS PASSED`);
