import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, getToken, setToken, getGuest, setGuest, makeClientId } from './api';
import { socket } from './socket';
import { playSound, isMuted, setMuted } from './sound';
import {
  MODES, colorsForCount, makeInitialState, applyRoll, commitMove,
  movableTokens, pickBotMove,
} from './game/logic.js';
import { COLOR_HEX } from './game/board.js';
import Board, { Dice } from './components/Board.jsx';

const AVATARS = ['🙂', '😎', '🔥', '🦁', '🐯', '🐼', '🚀', '👑', '🎮', '🌟', '🦊', '🐸'];
const EMOJIS = ['😀', '😂', '😮', '😡', '👏', '🎉', '🔥', '💀'];

function useNotice() {
  const [notice, setNotice] = useState(null);
  const timer = useRef(null);
  const show = useCallback((text, warn = false) => {
    if (!text) return;
    setNotice({ text, warn });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(null), 4000);
  }, []);
  return [notice, show];
}

export default function App() {
  const [view, setView] = useState('home');
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState('login');
  const [form, setForm] = useState({ username: '', password: '', avatar: '🙂' });
  const [guest, setGuestState] = useState(getGuest);
  const [myPlayerId, setMyPlayerId] = useState(null);
  const [room, setRoom] = useState(null);
  const [chat, setChat] = useState([]);
  const [chatText, setChatText] = useState('');
  const [leaderboard, setLeaderboard] = useState([]);
  const [history, setHistory] = useState([]);
  const [maxPlayers, setMaxPlayers] = useState(4);
  const [mode, setMode] = useState('classic');
  const [localCount, setLocalCount] = useState(2);
  const [vsComputer, setVsComputer] = useState(false);
  const [local, setLocal] = useState(null);
  const [rolling, setRolling] = useState(false);
  const [lastDice, setLastDice] = useState(null);
  const [lastEvents, setLastEvents] = useState([]);
  const [muted, setMutedState] = useState(isMuted());
  const [connected, setConnected] = useState(false);
  const [notice, showNotice] = useNotice();
  const localRef = useRef(null);
  const localTimers = useRef([]);
  const playerIdRef = useRef(null);

  const clearLocalTimers = () => { localTimers.current.forEach(clearTimeout); localTimers.current = []; };
  const localLater = (fn, ms) => { const t = setTimeout(fn, ms); localTimers.current.push(t); return t; };
  const setLocalGame = (s) => { localRef.current = s; setLocal(s); };

  const hello = useCallback(() => new Promise(resolve => {
    socket.emit('auth:hello', {
      token: getToken(),
      guestName: guest.username,
      avatar: guest.avatar,
      clientPlayerId: makeClientId(),
    }, r => {
      if (r?.ok && r.player?.id) {
        playerIdRef.current = r.player.id;
        setMyPlayerId(r.player.id);
        if (r.room) {
          setRoom(r.room);
          setView(r.room.status === 'waiting' ? 'lobby' : 'game');
        }
      }
      resolve(r);
    });
  }), [guest.username, guest.avatar]);

  const refreshUser = useCallback(async () => {
    try {
      if (getToken()) {
        const d = await api('/api/auth/me');
        setUser(d.user);
        const h = await api('/api/user/history');
        setHistory(h.games || []);
      }
      const lb = await api('/api/user/leaderboard');
      setLeaderboard(lb.leaderboard || []);
    } catch { /* server may be offline */ }
  }, []);

  useEffect(() => { refreshUser(); }, [refreshUser]);

  useEffect(() => {
    const onConnect = async () => {
      setConnected(true);
      const res = await hello();
      const urlCode = new URLSearchParams(location.search).get('room');
      if (res?.ok && urlCode && urlCode.toUpperCase() !== res.room?.code) {
        socket.emit('room:join', { code: urlCode }, r => {
          if (r?.ok) { setRoom(r.room); setView(r.room.status === 'waiting' ? 'lobby' : 'game'); }
          else if (!res.reconnected) showNotice(r?.error || 'Could not join room', true);
        });
      }
    };
    const onDisconnect = () => { setConnected(false); showNotice('Connection lost — trying to reconnect…', true); };
    const onState = r => {
      setRoom(r);
      if (r.status === 'playing' || r.status === 'finished') setView('game');
      else if (r.status === 'waiting') setView('lobby');
    };
    const onDice = ({ dice }) => {
      setLastDice(dice);
      playSound('dice');
      setRolling(true);
      setTimeout(() => setRolling(false), 520);
    };
    const onMove = ({ events }) => {
      setLastEvents(events || []);
      if ((events || []).some(e => e.type === 'capture')) playSound('capture');
      else if ((events || []).some(e => e.type === 'home')) playSound('home');
      else playSound('move');
    };
    const onEvent = ev => {
      if (ev.type === 'three_sixes') showNotice('Three sixes in a row — turn forfeited!', true);
      if (ev.type === 'no_moves') showNotice('No legal moves — turn passes.');
    };
    const onChatHistory = rows => setChat(rows || []);
    const onChat = m => setChat(c => [...c.slice(-49), m]);
    const onEmoji = e => showNotice(`${e.username} ${e.emoji}`);
    const onOver = () => { playSound('win'); showNotice('Game over!'); refreshUser(); };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('room:state', onState);
    socket.on('game:dice', onDice);
    socket.on('game:move', onMove);
    socket.on('game:event', onEvent);
    socket.on('chat:history', onChatHistory);
    socket.on('chat:message', onChat);
    socket.on('chat:emoji', onEmoji);
    socket.on('game:over', onOver);
    if (socket.connected) onConnect();
    else socket.connect();
    return () => {
      ['connect', 'disconnect', 'room:state', 'game:dice', 'game:move', 'game:event',
        'chat:history', 'chat:message', 'chat:emoji', 'game:over'].forEach(ev => socket.off(ev));
    };
  }, [hello, refreshUser, showNotice]);

  useEffect(() => () => clearLocalTimers(), []);

  const emit = (event, payload = {}) => new Promise(resolve => socket.emit(event, payload, resolve));

  async function handleCreate(isPrivate) {
    await hello();
    const r = await emit('room:create', { maxPlayers, mode, isPrivate });
    if (!r?.ok) return showNotice(r?.error || 'Could not create room', true);
    setRoom(r.room); setChat([]); setView('lobby');
    if (isPrivate) window.history.replaceState(null, '', `?room=${r.room.code}`);
  }

  async function handleJoin(code) {
    await hello();
    const r = await emit('room:join', { code });
    if (!r?.ok) return showNotice(r?.error || 'Could not join room', true);
    setRoom(r.room); setChat([]); setView(r.room.status === 'waiting' ? 'lobby' : 'game');
    window.history.replaceState(null, '', `?room=${r.room.code}`);
  }

  async function handleQuick() {
    await hello();
    const r = await emit('room:quick', { maxPlayers, mode });
    if (!r?.ok) return showNotice(r?.error || 'Could not find a match', true);
    setRoom(r.room); setChat([]); setView(r.room.status === 'playing' ? 'game' : 'lobby');
    window.history.replaceState(null, '', `?room=${r.room.code}`);
  }

  async function handleStartOnline() {
    const r = await emit('room:start');
    if (!r?.ok) showNotice(r?.error || 'Could not start', true);
    else setView('game');
  }
  async function handleFillBots() {
    const r = await emit('room:fillBots');
    if (!r?.ok) showNotice(r?.error || 'Could not add computer', true);
  }
  async function handleLeaveOnline() {
    await emit('room:leave');
    setRoom(null); setChat([]); setView('home');
    window.history.replaceState(null, '', location.pathname);
  }
  function sendChat() {
    if (!chatText.trim()) return;
    socket.emit('chat:message', { text: chatText }, r => { if (r && !r.ok) showNotice(r.error, true); });
    setChatText('');
  }
  function sendEmoji(emoji) {
    socket.emit('chat:emoji', { emoji }, () => {});
  }

  // ---------- Local / vs-computer game ----------
  function advanceLocal(s, pi) {
    const p = s.players[pi];
    if (p?.isComputer && s.status === 'playing') localLater(() => runLocalTurn(localRef.current, { bot: true }), 800);
  }

  function runLocalTurn(s, { bot = false } = {}) {
    if (!s || s.status !== 'playing') return;
    const pi = s.turnIndex;
    const p = s.players[pi];
    if (!p || (bot !== !!p.isComputer)) return;
    const res = applyRoll(s, pi);
    if (res.error) return;
    playSound('dice');
    setLastDice(res.dice);
    setRolling(true);
    localLater(() => setRolling(false), 520);
    setLocalGame(res.state);
    if (res.skipped) showNotice('Three sixes in a row — turn forfeited!', true);
    if (res.skipped || res.noMoves) {
      localLater(() => advanceLocal(localRef.current, pi), 700);
      return;
    }
    if (!bot) return; // wait for human token selection
    localLater(() => {
      const cur = localRef.current;
      if (!cur || cur.status !== 'playing' || cur.turnIndex !== pi || !cur.diceRolled) return;
      const token = pickBotMove(cur, pi, res.dice);
      if (token == null) return;
      applyLocalMove(token);
    }, 700);
  }

  function applyLocalMove(tokenIndex) {
    const s = localRef.current;
    if (!s || !s.diceRolled) return;
    const pi = s.turnIndex;
    const res = commitMove(s, pi, tokenIndex);
    if (res.error) return showNotice(res.error, true);
    setLocalGame(res.state);
    setLastEvents(res.events);
    if (res.captured) playSound('capture');
    else if (res.finishedToken) playSound('home');
    else playSound('move');
    if (res.state.status === 'finished') { playSound('win'); return; }
    localLater(() => advanceLocal(localRef.current, pi), 700);
  }

  function startLocalGame() {
    clearLocalTimers();
    const colors = colorsForCount(localCount);
    const players = [];
    for (let i = 0; i < localCount; i++) {
      const isComp = vsComputer && i > 0;
      players.push({
        id: `local_${i + 1}`,
        username: isComp ? `Computer ${i}` : `Player ${i + 1}`,
        avatar: isComp ? '🤖' : AVATARS[i % AVATARS.length],
        isComputer: isComp,
        userId: null,
        color: colors[i],
      });
    }
    const s = makeInitialState({ mode: 'classic', status: 'playing', players });
    setLocalGame(s);
    setRoom(null); setChat([]); setLastEvents([]);
    setView('game');
    window.history.replaceState(null, '', location.pathname);
    if (s.players[s.turnIndex].isComputer) localLater(() => runLocalTurn(localRef.current, { bot: true }), 600);
  }

  async function doAuth(e) {
    e.preventDefault();
    try {
      const path = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const d = await api(path, { method: 'POST', body: JSON.stringify(form) });
      setToken(d.token);
      setUser(d.user);
      showNotice(authMode === 'register' ? 'Account created!' : 'Welcome back!');
      await hello();
      refreshUser();
    } catch (err) { showNotice(err.message, true); }
  }
  async function claimBonus() {
    try {
      const d = await api('/api/user/daily-bonus', { method: 'POST' });
      setUser(d.user);
      showNotice(`+${d.bonus} coins claimed!`);
    } catch (err) { showNotice(err.message, true); }
  }
  function toggleMute() { setMutedState(setMuted(!muted)); }

  const activeState = room || local;
  const isOnline = !!room;
  const meId = playerIdRef.current || myPlayerId;
  const myIndex = isOnline ? (room.players || []).findIndex(p => p.id === meId) : -1;
  const currentPlayer = activeState?.players?.[activeState.turnIndex];
  const isMyTurn = activeState && activeState.status === 'playing' && (isOnline
    ? currentPlayer?.id === meId
    : !currentPlayer?.isComputer);
  const canRoll = isMyTurn && !activeState.diceRolled;
  const canMove = isMyTurn && activeState.diceRolled;
  const legalMoves = canMove ? movableTokens(activeState, activeState.turnIndex, activeState.dice) : [];

  function onRoll() {
    if (!canRoll) return;
    if (isOnline) socket.emit('game:roll', {}, r => { if (r && !r.ok) showNotice(r.error, true); });
    else runLocalTurn(localRef.current);
  }
  function onMove(ti) {
    if (!canMove) return;
    if (isOnline) socket.emit('game:move', { tokenIndex: ti }, r => { if (r && !r.ok) showNotice(r.error, true); });
    else applyLocalMove(ti);
  }
  function exitGame() {
    clearLocalTimers();
    if (isOnline) handleLeaveOnline();
    else { setLocal(null); localRef.current = null; setView('home'); }
  }
  function updateGuest(patch) {
    const g = { ...guest, ...patch };
    setGuestState(g);
    setGuest(g);
    if (socket.connected) hello();
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand" onClick={() => { if (!isOnline) setView('home'); }}>
          <span className="brand-icon">🎲</span><span className="brand-name">Ludo Arena</span>
        </div>
        <div className="topbar-right">
          <span className={'conn-dot ' + (connected ? 'on' : 'off')} title={connected ? 'Connected' : 'Offline'} />
          <button className="btn small ghost" onClick={toggleMute} title="Toggle sound">{muted ? '🔇' : '🔊'}</button>
          {user ? (
            <div className="user-pill">
              <span>{user.avatar}</span><span>{user.username}</span>
              <span className="coins">🪙 {user.coins}</span>
              <button className="btn small ghost" onClick={() => { setToken(''); setUser(null); hello(); }}>Logout</button>
            </div>
          ) : (
            <div className="user-pill"><span>{guest.avatar}</span><span>{guest.username}</span><span className="muted">(guest)</span></div>
          )}
        </div>
      </header>

      {notice && <div className={'notice' + (notice.warn ? ' warn' : '')} onClick={() => showNotice(null)}>{notice.text}</div>}

      {view === 'home' && (
        <main className="home">
          <section className="hero">
            <div className="hero-left">
              <p className="eyebrow">Classic board game · modern play</p>
              <h1>Roll. Race. <span className="accent">Rule the board.</span></h1>
              <p className="sub">Play Ludo online with friends, locally on one device, or against the computer. Full classic rules, real-time sync, smooth animations.</p>
              <div className="hero-actions">
                <button className="btn primary" onClick={handleQuick}>⚡ Quick Play</button>
                <button className="btn" onClick={() => handleCreate(true)}>🔒 Private Room</button>
                <button className="btn" onClick={startLocalGame}>🎮 Local / Computer</button>
              </div>
            </div>
            <div className="hero-board"><MiniBoard /></div>
          </section>

          <section className="panels">
            <div className="panel">
              <h3>Play setup</h3>
              <label>Players</label>
              <div className="seg">
                {[2, 3, 4].map(n => <button key={n} className={maxPlayers === n ? 'active' : ''} onClick={() => { setMaxPlayers(n); setLocalCount(n); }}>{n}P</button>)}
              </div>
              <label>Game mode</label>
              <div className="seg">
                {Object.entries(MODES).map(([key, cfg]) => <button key={key} className={mode === key ? 'active' : ''} onClick={() => setMode(key)} title={cfg.description}>{cfg.label}</button>)}
              </div>
              <p className="muted small">{MODES[mode].description}</p>
              <div className="row">
                <button className="btn primary" onClick={() => handleCreate(false)}>Create Room</button>
                <button className="btn" onClick={handleQuick}>Quick Match</button>
              </div>
              <div className="row">
                <input className="input" placeholder="Room code" id="joincode" maxLength={8} />
                <button className="btn" onClick={() => handleJoin(document.getElementById('joincode').value)}>Join</button>
              </div>
              <hr />
              <h4>Offline play</h4>
              <div className="seg">
                {[2, 3, 4].map(n => <button key={n} className={localCount === n ? 'active' : ''} onClick={() => setLocalCount(n)}>{n}P</button>)}
              </div>
              <label className="check"><input type="checkbox" checked={vsComputer} onChange={e => setVsComputer(e.target.checked)} /> Play against computer</label>
              <button className="btn primary" onClick={startLocalGame}>Start Offline Game</button>
            </div>

            <div className="panel">
              <h3>{user ? 'Your profile' : 'Sign in / Register'}</h3>
              {user ? (
                <div className="profile">
                  <div className="profile-avatar">{user.avatar}</div>
                  <div className="profile-name">{user.username}</div>
                  <div className="stats">
                    <div><b>{user.wins}</b><span>Wins</span></div>
                    <div><b>{user.gamesPlayed}</b><span>Games</span></div>
                    <div><b>{user.coins}</b><span>Coins</span></div>
                    <div><b>{user.tokensCaptured}</b><span>Captures</span></div>
                  </div>
                  <div className="row">
                    <button className="btn primary" onClick={claimBonus} disabled={!user.dailyBonusAvailable}>
                      {user.dailyBonusAvailable ? '🎁 Claim Daily Bonus' : 'Bonus claimed (24h)'}
                    </button>
                    <button className="btn ghost" onClick={refreshUser}>Refresh</button>
                  </div>
                  <h4>Game history</h4>
                  <div className="history">
                    {history.length === 0 && <div className="muted small">No finished games yet.</div>}
                    {history.slice(0, 6).map(g => (
                      <div key={g.id} className="hist-row">
                        <span>{new Date(g.createdAt).toLocaleDateString()}</span>
                        <span>{g.mode}</span>
                        <span>{g.winnerName ? `🏆 ${g.winnerName}` : '-'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <form onSubmit={doAuth} className="auth">
                  <div className="seg">
                    <button type="button" className={authMode === 'login' ? 'active' : ''} onClick={() => setAuthMode('login')}>Login</button>
                    <button type="button" className={authMode === 'register' ? 'active' : ''} onClick={() => setAuthMode('register')}>Register</button>
                  </div>
                  <input className="input" placeholder="Username" value={form.username} onChange={e => setForm({ ...form, username: e.target.value })} />
                  <input className="input" placeholder="Password" type="password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} />
                  {authMode === 'register' && (
                    <div className="avatars">{AVATARS.map(a => <button type="button" key={a} className={'av' + (form.avatar === a ? ' active' : '')} onClick={() => setForm({ ...form, avatar: a })}>{a}</button>)}</div>
                  )}
                  <button className="btn primary" type="submit">{authMode === 'login' ? 'Login' : 'Create account'}</button>
                </form>
              )}
              <div className="guest-box">
                <label>Guest name & avatar</label>
                <div className="row">
                  <input className="input" value={guest.username} onChange={e => updateGuest({ username: e.target.value })} />
                  <select className="input guest-avatar" value={guest.avatar} onChange={e => updateGuest({ avatar: e.target.value })}>
                    {AVATARS.map(a => <option key={a} value={a}>{a}</option>)}
                  </select>
                </div>
              </div>
            </div>

            <div className="panel">
              <h3>🏆 Leaderboard</h3>
              <div className="lb">
                {leaderboard.length === 0 && <div className="muted">No players yet. Be the first!</div>}
                {leaderboard.map(p => (
                  <div key={p.id} className="lb-row">
                    <span className="rank">#{p.rank}</span><span className="av">{p.avatar}</span>
                    <span className="name">{p.username}</span><span className="wins">{p.wins} wins</span>
                    <span className="coins">🪙 {p.coins}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </main>
      )}

      {view === 'lobby' && room && (
        <main className="lobby">
          <div className="panel lobby-panel">
            <h2>Game Lobby</h2>
            <div className="room-code">Room code: <b>{room.code}</b>
              <button className="btn small ghost" onClick={() => { navigator.clipboard?.writeText(room.code); showNotice('Code copied!'); }}>Copy</button>
              <button className="btn small ghost" onClick={() => { navigator.clipboard?.writeText(`${location.origin}?room=${room.code}`); showNotice('Invite link copied!'); }}>Copy invite link</button>
            </div>
            <p className="muted">Share the code or invite link with friends. ({room.players.length}/{room.maxPlayers} players) · {MODES[room.mode]?.label || room.mode}</p>
            <div className="player-list">
              {room.players.map(p => (
                <div key={p.id} className="player-card" style={{ borderColor: COLOR_HEX[p.color] }}>
                  <span className="av">{p.avatar}</span><span className="name">{p.username}</span>
                  <span className="dot" style={{ background: COLOR_HEX[p.color] }} />
                  {p.isComputer && <span className="muted small">bot</span>}
                  {room.hostId === p.id && <span className="host">HOST</span>}
                </div>
              ))}
              {Array.from({ length: Math.max(0, room.maxPlayers - room.players.length) }, (_, i) =>
                <div key={'empty' + i} className="player-card empty">Waiting for player…</div>)}
            </div>
            <div className="row">
              {room.hostId === meId && <button className="btn" onClick={() => socket.emit('room:addBot', {}, r => r && !r.ok && showNotice(r.error, true))}>+ Add Computer</button>}
              {room.hostId === meId && <button className="btn" onClick={handleFillBots}>Fill with Computers</button>}
              {room.hostId === meId && <button className="btn primary" onClick={handleStartOnline} disabled={room.players.length < 2}>Start Game</button>}
              <button className="btn ghost" onClick={handleLeaveOnline}>Leave</button>
            </div>
            {room.hostId !== meId && <p className="muted">Waiting for the host to start…</p>}
          </div>
        </main>
      )}

      {view === 'game' && activeState && (
        <main className="game-view">
          <div className="game-left">
            <div className="game-top">
              <button className="btn ghost" onClick={exitGame}>← Back</button>
              <div className="room-badge">{isOnline ? `Room ${room.code}` : 'Offline Game'} · {MODES[activeState.mode]?.label || activeState.mode}</div>
            </div>
            <Board state={activeState} legalMoves={legalMoves} onMove={onMove}
              turnIndex={activeState.turnIndex} lastEvents={lastEvents} />
          </div>

          <div className="game-right">
            <div className="panel turn-panel">
              <h3>Players</h3>
              <div className="turn-list">
                {activeState.players.map((p, i) => (
                  <div key={p.id} className={'turn-row' + (i === activeState.turnIndex && activeState.status === 'playing' ? ' active' : '') + (p.rank ? ' done' : '') + (p.connected === false ? ' offline' : '')}>
                    <span className="dot" style={{ background: COLOR_HEX[p.color] }} />
                    <span className="av">{p.avatar}</span>
                    <span className="name">{p.username}{p.isComputer ? ' (bot)' : ''}</span>
                    <span className="muted">{p.rank ? `#${p.rank}` : `${p.finishedCount}/4 home`}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="panel dice-panel">
              <h3>Dice</h3>
              <Dice value={activeState.dice || lastDice} rolling={rolling} onClick={onRoll} disabled={!canRoll} />
              <div className="muted">{activeState.status === 'finished' ? 'Game over' : `${currentPlayer?.username}'s turn`}</div>
              {canRoll && <button className="btn primary big" onClick={onRoll}>Roll Dice</button>}
              {canMove && <div className="muted">Pick a highlighted token ({activeState.dice})</div>}
              {!canRoll && !canMove && activeState.status === 'playing' && (
                <div className="muted">{isOnline && currentPlayer?.id !== meId ? 'Waiting for opponent…' : (currentPlayer?.isComputer ? 'Computer is thinking…' : 'Rolling…')}</div>
              )}
            </div>

            <div className="panel chat-panel">
              <h3>Chat & Reactions</h3>
              <div className="emoji-row">{EMOJIS.map(e => <button key={e} className="emoji-btn" onClick={() => isOnline ? sendEmoji(e) : showNotice(`${guest.username} ${e}`)}>{e}</button>)}</div>
              <div className="chat-log">
                {chat.length === 0 && <div className="muted small">{isOnline ? 'No messages yet.' : 'Chat is available in online rooms.'}</div>}
                {chat.map(m => <div key={m.id} className="chat-msg"><b>{m.username}:</b> {m.text}</div>)}
              </div>
              {isOnline && <div className="row"><input className="input" value={chatText} onChange={e => setChatText(e.target.value)} onKeyDown={e => e.key === 'Enter' && sendChat()} placeholder="Say something…" maxLength={200} /><button className="btn" onClick={sendChat}>Send</button></div>}
            </div>

            {activeState.status === 'finished' && (
              <div className="panel winner-panel">
                <h3>🏆 Final ranking</h3>
                {activeState.players.filter(p => p.rank).sort((a, b) => a.rank - b.rank).map(p =>
                  <div key={p.id} className="winner-row">#{p.rank} {p.avatar} {p.username}</div>)}
                <button className="btn primary" onClick={exitGame}>Back to home</button>
              </div>
            )}
          </div>
        </main>
      )}

      <footer className="footer">Ludo Arena · Original project · React · Node.js · Socket.IO · MongoDB</footer>
    </div>
  );
}

function MiniBoard() {
  return <div className="mini-board" aria-hidden="true">
    {['red', 'green', 'yellow', 'blue'].map(c => <div key={c} className={'mini-home ' + c} />)}
    <div className="mini-center">LUDO</div>
  </div>;
}
