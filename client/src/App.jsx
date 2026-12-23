import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, getToken, setToken, getGuest, setGuest } from './api';
import { socket } from './socket';
import { makeInitialState, colorsForCount, rollDice, movableTokens, applyMove, nextTurnIndex, hasAnyMove } from './game/logic';

/* ---------- helpers ---------- */
const AVATARS = ['🙂','😎','🔥','🦁','🐯','🐼','🚀','👑','🎮','🌟','🦊','🐸'];
const COLOR_HEX = { red:'#e74c3c', green:'#2ecc71', yellow:'#f1c40f', blue:'#3498db' };
const SAFE = new Set([0,8,13,21,26,34,39,47]);
const START_OFFSETS = { red:0, green:13, yellow:26, blue:39 };

function coordForGlobal(g) {
  // 15x15 grid mapping for the 52-cell path (clockwise). returns {r,c}
  // Path order starting at red start (global 0) which is (6,1) on standard board.
  const path = [
    [6,1],[6,2],[6,3],[6,4],[6,5],
    [5,6],[4,6],[3,6],[2,6],[1,6],[0,6],
    [0,7],[0,8],
    [1,8],[2,8],[3,8],[4,8],[5,8],
    [6,9],[6,10],[6,11],[6,12],[6,13],[6,14],
    [7,14],[8,14],
    [8,13],[8,12],[8,11],[8,10],[8,9],
    [9,8],[10,8],[11,8],[12,8],[13,8],[14,8],
    [14,7],[14,6],
    [13,6],[12,6],[11,6],[10,6],[9,6],
    [8,5],[8,4],[8,3],[8,2],[8,1],[8,0],
    [7,0],[6,0]
  ];
  return path[g];
}
function homeEntryCoord(color, step) { // step 0..5
  const maps = {
    red:    [[7,1],[7,2],[7,3],[7,4],[7,5],[7,6]],
    green:  [[1,7],[2,7],[3,7],[4,7],[5,7],[6,7]],
    yellow: [[7,13],[7,12],[7,11],[7,10],[7,9],[7,8]],
    blue:   [[13,7],[12,7],[11,7],[10,7],[9,7],[8,7]],
  };
  return maps[color][step];
}
function baseCoords(color, tokenIndex) {
  const bases = {
    red:    [[1,1],[1,4],[4,1],[4,4]],
    green:  [[1,10],[1,13],[4,10],[4,13]],
    yellow: [[10,10],[10,13],[13,10],[13,13]],
    blue:   [[10,1],[10,4],[13,1],[13,4]],
  };
  return bases[color][tokenIndex];
}
function tokenCoord(player, tokenIndex) {
  const pos = player.tokens[tokenIndex];
  if (pos === -1) return baseCoords(player.color, tokenIndex);
  if (pos === 57) return { r:7, c:7, home:true };
  if (pos >= 51) return homeEntryCoord(player.color, pos-51); // 51..56
  const g = (START_OFFSETS[player.color] + pos) % 52;
  const [r,c] = coordForGlobal(g);
  return [r,c];
}
function rc(v){ return Array.isArray(v)?{r:v[0],c:v[1]}:v; }

function playTone(kind='click') {
  try {
    const ctx = new (window.AudioContext||window.webkitAudioContext)();
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    const now = ctx.currentTime;
    if (kind==='dice'){ o.type='square'; o.frequency.setValueAtTime(220,now); o.frequency.exponentialRampToValueAtTime(80,now+0.15); g.gain.setValueAtTime(0.08,now); g.gain.exponentialRampToValueAtTime(0.001,now+0.18); o.start(now); o.stop(now+0.18); }
    else if (kind==='move'){ o.type='sine'; o.frequency.setValueAtTime(520,now); o.frequency.exponentialRampToValueAtTime(320,now+0.08); g.gain.setValueAtTime(0.07,now); g.gain.exponentialRampToValueAtTime(0.001,now+0.1); o.start(now); o.stop(now+0.1); }
    else if (kind==='capture'){ o.type='sawtooth'; o.frequency.setValueAtTime(180,now); o.frequency.exponentialRampToValueAtTime(60,now+0.25); g.gain.setValueAtTime(0.08,now); g.gain.exponentialRampToValueAtTime(0.001,now+0.28); o.start(now); o.stop(now+0.28); }
    else if (kind==='win'){ o.type='triangle'; o.frequency.setValueAtTime(440,now); o.frequency.setValueAtTime(660,now+0.1); o.frequency.setValueAtTime(880,now+0.2); g.gain.setValueAtTime(0.08,now); g.gain.exponentialRampToValueAtTime(0.001,now+0.4); o.start(now); o.stop(now+0.4); }
    else { o.type='sine'; o.frequency.setValueAtTime(600,now); g.gain.setValueAtTime(0.04,now); g.gain.exponentialRampToValueAtTime(0.001,now+0.05); o.start(now); o.stop(now+0.05); }
  } catch {}
}

function useLocalGame() {
  const [state, setState] = useState(null);
  const start = (players) => setState(makeInitialState({ mode:'local', players }));
  return { state, setState, start };
}

export default function App() {
  const [view, setView] = useState('home'); // home, lobby, game
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState('login');
  const [form, setForm] = useState({ username:'', password:'', avatar:'🙂' });
  const [guest, setGuestState] = useState(getGuest() || { username:'Guest'+Math.floor(Math.random()*999), avatar:'🙂' });
  const [room, setRoom] = useState(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [chat, setChat] = useState([]);
  const [chatText, setChatText] = useState('');
  const [myPlayerId, setMyPlayerId] = useState(localStorage.getItem('ludo_player_id')||null);
  const [leaderboard, setLeaderboard] = useState([]);
  const [history, setHistory] = useState([]);
  const [maxPlayers, setMaxPlayers] = useState(4);
  const [mode, setMode] = useState('classic');
  const [localCount, setLocalCount] = useState(2);
  const [vsComputer, setVsComputer] = useState(false);
  const [local, setLocal] = useState(null);
  const [rolling, setRolling] = useState(false);
  const [lastDice, setLastDice] = useState(null);
  const [notice, setNotice] = useState('');

  const meId = myPlayerId || (user ? 'u_'+user.id : null);

  useEffect(() => { (async () => {
    try { if (getToken()) { const d = await api('/api/auth/me'); setUser(d.user); } } catch { setToken(''); }
    try { const lb = await api('/api/user/leaderboard'); setLeaderboard(lb.leaderboard||[]); } catch {}
  })(); }, []);

  useEffect(() => {
    socket.connect();
    const onState = (r) => { setRoom(r); if (r.status==='playing' || r.status==='finished') setView('game'); };
    const onDice = ({dice}) => { setLastDice(dice); playTone('dice'); setRolling(true); setTimeout(()=>setRolling(false), 500); };
    const onChat = (m) => setChat(c=>[...c.slice(-50), m]);
    const onEmoji = (e) => setNotice(${e.username} ); 
    const onOver = () => { playTone('win'); setNotice('Game Over!'); refreshUser(); };
    socket.on('room:state', onState);
    socket.on('game:dice', onDice);
    socket.on('chat:message', onChat);
    socket.on('chat:emoji', onEmoji);
    socket.on('game:over', onOver);
    return () => { socket.off('room:state', onState); socket.off('game:dice', onDice); socket.off('chat:message', onChat); socket.off('chat:emoji', onEmoji); socket.off('game:over', onOver); };
  }, []);

  async function refreshUser() {
    try { if (getToken()) { const d = await api('/api/auth/me'); setUser(d.user); const h = await api('/api/user/history'); setHistory(h.games||[]); } const lb = await api('/api/user/leaderboard'); setLeaderboard(lb.leaderboard||[]); } catch {}
  }

  async function doAuth(e) {
    e.preventDefault();
    try {
      const path = authMode==='register' ? '/api/auth/register' : '/api/auth/login';
      const d = await api(path, { method:'POST', body: JSON.stringify(form) });
      setToken(d.token); setUser(d.user); setStatusMsg(''); refreshUser();
    } catch(err) { setStatusMsg(err.message); }
  }
  function logout(){ setToken(''); setUser(null); }

  function hello() {
    return new Promise((resolve) => {
      socket.emit('auth:hello', { token: getToken(), guestName: guest.username, avatar: guest.avatar }, (r)=>{
        if (r?.ok && r.player?.id) { setMyPlayerId(r.player.id); localStorage.setItem('ludo_player_id', r.player.id); socket.data = { player: r.player }; }
        resolve(r);
      });
    });
  }

  async function createRoom(isPrivate) {
    await hello();
    socket.emit('room:create', { token:getToken(), guestName:guest.username, avatar:guest.avatar, maxPlayers, mode, isPrivate }, (r) => {
      if (!r?.ok) return setStatusMsg(r?.error||'Failed');
      setRoom(r.room); setChat([]); setView('lobby');
    });
  }
  async function joinRoom(code) {
    await hello();
    socket.emit('room:join', { token:getToken(), guestName:guest.username, avatar:guest.avatar, code }, (r) => {
      if (!r?.ok) return setStatusMsg(r?.error||'Failed');
      setRoom(r.room); setChat([]); setView('lobby');
    });
  }
  async function quickPlay() {
    await hello();
    socket.emit('room:quick', { token:getToken(), guestName:guest.username, avatar:guest.avatar, maxPlayers, mode }, (r) => {
      if (!r?.ok) return setStatusMsg(r?.error||'Failed');
      setRoom(r.room); setChat([]); setView(r.room.status==='playing' ? 'game':'lobby');
    });
  }
  function addBot() { socket.emit('room:addBot', {}, (r)=>{ if(!r?.ok) setStatusMsg(r?.error); }); }
  function startOnline() { socket.emit('room:start', {}, (r)=>{ if(!r?.ok) setStatusMsg(r?.error); else setView('game'); }); }
  function sendChat() { if(!chatText.trim()) return; socket.emit('chat:message', {text:chatText}, ()=>{}); setChatText(''); }
  function sendEmoji(emoji) { socket.emit('chat:emoji', {emoji}, ()=>{}); }

  function startLocal() {
    const n = localCount;
    const colors = colorsForCount(n);
    const players = [];
    for (let i=0;i<n;i++) {
      const isComp = vsComputer && i>0;
      players.push({ id:'p'+(i+1), username: isComp?Computer :Player , avatar: isComp?'🤖':AVATARS[i%AVATARS.length], isComputer:isComp, color: colors[i], userId:null });
    }
    if (vsComputer && n===2) { players[1].username='Computer'; }
    setLocal(makeInitialState({ mode:'local', players }));
    setView('game');
    setRoom(null);
    setChat([]);
  }

  function localRoll() {
    if (!local || local.status!=='playing' || rolling) return;
    const pi = local.turnIndex; const p = local.players[pi];
    if (p.isComputer) return;
    doLocalRoll(local);
  }
  function doLocalRoll(s) {
    const pi = s.turnIndex;
    const dice = rollDice();
    playTone('dice'); setLastDice(dice); setRolling(true); setTimeout(()=>setRolling(false), 400);
    let ns = structuredClone(s);
    ns.dice = dice; ns.diceRolled = true;
    if (dice === 6) ns.consecutiveSixes = (ns.consecutiveSixes||0)+1; else ns.consecutiveSixes = 0;
    if (ns.consecutiveSixes >= 3) {
      ns.consecutiveSixes = 0; ns.diceRolled=false; ns.dice=null; ns.turnIndex = nextTurnIndex(ns, pi);
      setLocal(ns); setTimeout(()=>maybeBot(ns), 700); return;
    }
    const moves = movableTokens(ns, pi, dice);
    if (moves.length === 0) {
      ns.diceRolled=false; ns.dice=null; ns.consecutiveSixes=0; ns.turnIndex = nextTurnIndex(ns, pi);
      setLocal(ns); setTimeout(()=>maybeBot(ns), 700); return;
    }
    if (moves.length === 1) {
      const r = applyMove(ns, pi, moves[0], dice);
      if (!r.error) {
        ns = r.state; ns.diceRolled=false; const rolledSix=dice===6; const extra = r.extraTurn || rolledSix;
        if (!extra) { ns.turnIndex = nextTurnIndex(ns, pi); ns.consecutiveSixes=0; } else if (!rolledSix) ns.consecutiveSixes=0;
        ns.dice=null; setLocal(ns); if (r.captured) playTone('capture'); else playTone('move');
        if (ns.status==='finished') { playTone('win'); return; }
        setTimeout(()=>maybeBot(ns), 700); return;
      }
    }
    setLocal(ns); // wait for human to pick token
  }
  function localMove(tokenIndex) {
    if (!local || !local.diceRolled) return;
    const pi = local.turnIndex; const p = local.players[pi]; if (p.isComputer) return;
    const dice = local.dice;
    const r = applyMove(local, pi, tokenIndex, dice);
    if (r.error) { setNotice(r.error); return; }
    let ns = r.state; ns.diceRolled=false; const rolledSix=dice===6; const extra=r.extraTurn||rolledSix;
    if (!extra) { ns.turnIndex = nextTurnIndex(ns, pi); ns.consecutiveSixes=0; } else if (!rolledSix) ns.consecutiveSixes=0;
    ns.dice=null; setLocal(ns); if (r.captured) playTone('capture'); else playTone('move');
    if (ns.status==='finished') { playTone('win'); return; }
    setTimeout(()=>maybeBot(ns), 700);
  }
  function maybeBot(s) {
    if (!s || s.status!=='playing') return;
    const p = s.players[s.turnIndex];
    if (!p?.isComputer) return;
    // bot roll
    const pi = s.turnIndex;
    const dice = rollDice();
    playTone('dice'); setLastDice(dice); setRolling(true); setTimeout(()=>setRolling(false), 400);
    let ns = structuredClone(s); ns.dice=dice; ns.diceRolled=true;
    if (dice===6) ns.consecutiveSixes=(ns.consecutiveSixes||0)+1; else ns.consecutiveSixes=0;
    if (ns.consecutiveSixes>=3){ ns.consecutiveSixes=0; ns.diceRolled=false; ns.dice=null; ns.turnIndex=nextTurnIndex(ns,pi); setLocal(ns); setTimeout(()=>maybeBot(ns),700); return; }
    const moves = movableTokens(ns, pi, dice);
    if (moves.length===0){ ns.diceRolled=false; ns.dice=null; ns.consecutiveSixes=0; ns.turnIndex=nextTurnIndex(ns,pi); setLocal(ns); setTimeout(()=>maybeBot(ns),700); return; }
    // pick best
    const tok = pickBotMove(ns, pi, dice, moves);
    setTimeout(()=>{
      const r = applyMove(ns, pi, tok, dice);
      if (r.error){ ns.diceRolled=false; ns.dice=null; ns.turnIndex=nextTurnIndex(ns,pi); setLocal(ns); setTimeout(()=>maybeBot(ns),700); return; }
      let ns2=r.state; ns2.diceRolled=false; const rolledSix=dice===6; const extra=r.extraTurn||rolledSix;
      if (!extra){ ns2.turnIndex=nextTurnIndex(ns2,pi); ns2.consecutiveSixes=0; } else if(!rolledSix) ns2.consecutiveSixes=0;
      ns2.dice=null; setLocal(ns2); if(r.captured) playTone('capture'); else playTone('move');
      if (ns2.status==='finished'){ playTone('win'); return; }
      setTimeout(()=>maybeBot(ns2), 700);
    }, 650);
  }
  function pickBotMove(state, playerIndex, dice, moves) {
    const p = state.players[playerIndex];
    let best=moves[0], bestScore=-999;
    for (const t of moves) {
      const pos=p.tokens[t]; let score=pos;
      if (pos===-1) score=50;
      const next = pos===-1?0:pos+dice;
      if (next===57) score=1000;
      if (next>=0 && next<=50) {
        const g=(START_OFFSETS[p.color]+next)%52; const safe=new Set([0,8,13,21,26,34,39,47]).has(g);
        if (!safe) {
          for (let pi=0; pi<state.players.length; pi++){ if(pi===playerIndex) continue; for(const op of state.players[pi].tokens){ if(op>=0&&op<=50){ const og=(START_OFFSETS[state.players[pi].color]+op)%52; if(og===g) score+=200; } } }
        }
      }
      if (score>bestScore){bestScore=score; best=t;}
    }
    return best;
  }

  const activeState = room || local;
  const isOnline = !!room;
  const myPlayerIndex = isOnline ? (room.players||[]).findIndex(p=>p.id===meId) : (local? local.players.findIndex(p=>!p.isComputer): -1);
  const canRoll = activeState && activeState.status==='playing' && !activeState.diceRolled && (isOnline ? activeState.players[activeState.turnIndex]?.id===meId : !activeState.players[activeState.turnIndex]?.isComputer);
  const canMove = activeState && activeState.status==='playing' && activeState.diceRolled && (isOnline ? activeState.players[activeState.turnIndex]?.id===meId : !activeState.players[activeState.turnIndex]?.isComputer);
  const legalMoves = canMove ? movableTokens(activeState, activeState.turnIndex, activeState.dice) : [];

  function onlineRoll() { if(!canRoll) return; socket.emit('game:roll', {}, (r)=>{ if(!r?.ok) setNotice(r?.error||''); }); }
  function onlineMove(tokenIndex) { if(!canMove) return; socket.emit('game:move', {tokenIndex}, (r)=>{ if(!r?.ok) setNotice(r?.error||''); }); }

  function claimBonus() { api('/api/user/daily-bonus', {method:'POST'}).then(d=>{ setUser(d.user); setNotice(+ coins!); }).catch(e=>setNotice(e.message)); }

  return <div className="app">
    <header className="topbar">
      <div className="brand" onClick={()=>setView('home')}><span className="brand-icon">🎲</span><span className="brand-name">Ludo Arena</span></div>
      <div className="topbar-right">
        {user ? <div className="user-pill"><span>{user.avatar}</span><span>{user.username}</span><span className="coins">🪙 {user.coins}</span><button className="btn small ghost" onClick={logout}>Logout</button></div>
        : <div className="user-pill"><span>{guest.avatar}</span><span>{guest.username}</span><span className="muted">(guest)</span></div>}
      </div>
    </header>

    {notice && <div className="notice" onClick={()=>setNotice('')}>{notice}</div>}
    {statusMsg && <div className="notice warn" onClick={()=>setStatusMsg('')}>{statusMsg}</div>}

    {view==='home' && <main className="home">
      <section className="hero">
        <div className="hero-left">
          <p className="eyebrow">Classic board game, modern play</p>
          <h1>Roll. Race. <span className="accent">Rule the board.</span></h1>
          <p className="sub">Play classic Ludo with friends online, locally, or against the computer. Original rules, smooth animations, real-time multiplayer.</p>
          <div className="hero-actions">
            <button className="btn primary" onClick={quickPlay}>⚡ Quick Play</button>
            <button className="btn" onClick={()=>createRoom(true)}>🔒 Private Room</button>
            <button className="btn" onClick={()=>setView('lobby')}>🎮 Local / Setup</button>
          </div>
        </div>
        <div className="hero-board">{MiniBoard()}</div>
      </section>

      <section className="panels">
        <div className="panel">
          <h3>Play setup</h3>
          <label>Players</label>
          <div className="seg">
            {[2,3,4].map(n=><button key={n} className={maxPlayers===n?'active':''} onClick={()=>{setMaxPlayers(n); setLocalCount(n);}}>{n}P</button>)}
          </div>
          <label>Mode</label>
          <div className="seg">
            {['classic'].map(m=><button key={m} className={mode===m?'active':''} onClick={()=>setMode(m)}>{m}</button>)}
          </div>
          <div className="row">
            <button className="btn primary" onClick={()=>{ createRoom(false); }}>Create Online Room</button>
            <button className="btn" onClick={quickPlay}>Quick Match</button>
          </div>
          <div className="row">
            <input className="input" placeholder="Room code" id="joincode" />
            <button className="btn" onClick={()=>joinRoom(document.getElementById('joincode').value)}>Join</button>
          </div>
          <hr/>
          <h4>Local / Computer</h4>
          <div className="seg">
            {[2,3,4].map(n=><button key={n} className={localCount===n?'active':''} onClick={()=>setLocalCount(n)}>{n}P</button>)}
          </div>
          <label className="check"><input type="checkbox" checked={vsComputer} onChange={e=>setVsComputer(e.target.checked)}/> Play vs computer</label>
          <button className="btn primary" onClick={startLocal}>Start Local Game</button>
        </div>

        <div className="panel">
          <h3>{user? 'Your profile':'Sign in / Register'}</h3>
          {user ? <div className="profile">
            <div className="profile-avatar">{user.avatar}</div>
            <div className="profile-name">{user.username}</div>
            <div className="stats">
              <div><b>{user.wins}</b><span>Wins</span></div>
              <div><b>{user.gamesPlayed}</b><span>Games</span></div>
              <div><b>{user.coins}</b><span>Coins</span></div>
              <div><b>{user.tokensCaptured}</b><span>Captures</span></div>
            </div>
            <button className="btn" onClick={claimBonus} disabled={!user.dailyBonusAvailable}>{user.dailyBonusAvailable?'🎁 Claim Daily Bonus':'Bonus claimed (24h)'}</button>
            <button className="btn ghost" onClick={async()=>{ const h=await api('/api/user/history'); setHistory(h.games||[]); }}>Load history</button>
            <div className="history">
              {history.slice(0,5).map(g=><div key={g.id} className="hist-row"><span>{new Date(g.createdAt).toLocaleDateString()}</span><span>{g.mode}</span><span>{g.winnerName?Winner: :'-'}</span></div>)}
            </div>
          </div> : <form onSubmit={doAuth} className="auth">
            <div className="seg"><button type="button" className={authMode==='login'?'active':''} onClick={()=>setAuthMode('login')}>Login</button><button type="button" className={authMode==='register'?'active':''} onClick={()=>setAuthMode('register')}>Register</button></div>
            <input className="input" placeholder="Username" value={form.username} onChange={e=>setForm({...form,username:e.target.value})} />
            <input className="input" placeholder="Password" type="password" value={form.password} onChange={e=>setForm({...form,password:e.target.value})} />
            {authMode==='register' && <div className="avatars">{AVATARS.map(a=><button type="button" key={a} className={form.avatar===a?'av active':'av'} onClick={()=>setForm({...form,avatar:a})}>{a}</button>)}</div>}
            <button className="btn primary" type="submit">{authMode==='login'?'Login':'Create account'}</button>
          </form>}
          <div className="guest-box">
            <label>Guest name</label>
            <div className="row"><input className="input" value={guest.username} onChange={e=>{const g={...guest,username:e.target.value}; setGuestState(g); setGuest(g);}} /><select className="input" value={guest.avatar} onChange={e=>{const g={...guest,avatar:e.target.value}; setGuestState(g); setGuest(g);}}>{AVATARS.map(a=><option key={a} value={a}>{a}</option>)}</select></div>
          </div>
        </div>

        <div className="panel">
          <h3>🏆 Leaderboard</h3>
          <div className="lb">
            {leaderboard.length===0 && <div className="muted">No players yet. Be the first!</div>}
            {leaderboard.map(p=><div key={p.id} className="lb-row"><span className="rank">#{p.rank}</span><span className="av">{p.avatar}</span><span className="name">{p.username}</span><span className="wins">{p.wins} wins</span><span className="coins">🪙 {p.coins}</span></div>)}
          </div>
        </div>
      </section>
    </main>}

    {view==='lobby' && room && <main className="lobby">
      <div className="panel lobby-panel">
        <h2>Game Lobby</h2>
        <div className="room-code">Room code: <b>{room.code}</b> <button className="btn small ghost" onClick={()=>{navigator.clipboard?.writeText(room.code); setNotice('Code copied!');}}>Copy</button></div>
        <p className="muted">Share this code with friends to invite them. ({room.players.length}/{room.maxPlayers} players)</p>
        <div className="player-list">
          {room.players.map(p=><div key={p.id} className="player-card" style={{borderColor:COLOR_HEX[p.color]}}><span className="av">{p.avatar}</span><span className="name">{p.username}</span><span className="dot" style={{background:COLOR_HEX[p.color]}}></span>{p.isComputer&&<span className="muted">bot</span>}{room.hostId===p.id&&<span className="host">HOST</span>}</div>)}
        </div>
        <div className="row">
          {room.hostId===meId && <button className="btn" onClick={addBot}>+ Add Computer</button>}
          {room.hostId===meId && <button className="btn primary" onClick={startOnline} disabled={room.players.length<2}>Start Game</button>}
          <button className="btn ghost" onClick={()=>{ socket.emit('room:leave',{}); setRoom(null); setView('home'); }}>Leave</button>
        </div>
        {room.hostId!==meId && <p className="muted">Waiting for host to start...</p>}
      </div>
    </main>}

    {view==='game' && activeState && <main className="game-view">
      <div className="game-left">
        <div className="game-top">
          <button className="btn ghost" onClick={()=>{ if(isOnline){ socket.emit('room:leave',{}); setRoom(null);} setLocal(null); setView('home'); }}>← Back</button>
          <div className="room-badge">{isOnline?Room :'Local Game'} · {activeState.mode}</div>
        </div>
        <Board state={activeState} legalMoves={legalMoves} onMove={(ti)=> isOnline?onlineMove(ti):localMove(ti)} turnIndex={activeState.turnIndex} />
      </div>
      <div className="game-right">
        <div className="panel turn-panel">
          <h3>Turn</h3>
          <div className="turn-list">
            {activeState.players.map((p,i)=><div key={p.id} className={"turn-row "+(i===activeState.turnIndex && activeState.status==='playing'?'active':'')+(p.rank? ' done':'')}>
              <span className="dot" style={{background:COLOR_HEX[p.color]}}></span>
              <span className="av">{p.avatar}</span>
              <span className="name">{p.username}{p.isComputer?' (bot)':''}</span>
              <span className="muted">{p.rank?#:${p.finishedCount}/4 home}</span>
            </div>)}
          </div>
        </div>

        <div className="panel dice-panel">
          <h3>Dice</h3>
          <div className={"dice "+(rolling?'rolling':'')}>{activeState.dice || lastDice || '🎲'}</div>
          <div className="muted">{activeState.status==='finished' ? 'Game over' : (activeState.players[activeState.turnIndex]?.username + "'s turn")}</div>
          {canRoll && <button className="btn primary big" onClick={isOnline?onlineRoll:localRoll}>Roll Dice</button>}
          {canMove && <div className="muted">Select a highlighted token to move ({activeState.dice})</div>}
          {!canRoll && !canMove && activeState.status==='playing' && <div className="muted">{isOnline && activeState.players[activeState.turnIndex]?.id!==meId ? 'Waiting...' : (activeState.players[activeState.turnIndex]?.isComputer ? 'Computer is thinking...' : '')}</div>}
        </div>

        <div className="panel chat-panel">
          <h3>Chat & Reactions</h3>
          <div className="emoji-row">{['😀','😂','😮','😡','👏','🎉','🔥','💀'].map(e=><button key={e} className="emoji-btn" onClick={()=> isOnline?sendEmoji(e):setNotice(${guest.username} )}>{e}</button>)}</div>
          <div className="chat-log">
            {chat.map(m=><div key={m.id} className="chat-msg"><b>{m.username}:</b> {m.text}</div>)}
            {!isOnline && <div className="muted small">Chat is available in online rooms.</div>}
          </div>
          {isOnline && <div className="row"><input className="input" value={chatText} onChange={e=>setChatText(e.target.value)} onKeyDown={e=>e.key==='Enter'&&sendChat()} placeholder="Say something..." /><button className="btn" onClick={sendChat}>Send</button></div>}
        </div>

        {activeState.status==='finished' && <div className="panel winner-panel">
          <h3>🏆 Winners</h3>
          {activeState.players.filter(p=>p.rank).sort((a,b)=>a.rank-b.rank).map(p=><div key={p.id} className="winner-row">#{p.rank} {p.avatar} {p.username}</div>)}
        </div>}
      </div>
    </main>}

    <footer className="footer">Ludo Arena · Original project · Built with React, Node.js, Socket.IO, MongoDB</footer>
  </div>;
}

function MiniBoard(){
  return <div className="mini-board" aria-hidden="true">
    {['red','green','yellow','blue'].map(c=><div key={c} className={"mini-home "+c}></div>)}
    <div className="mini-center">LUDO</div>
  </div>;
}

function Board({ state, legalMoves, onMove, turnIndex }) {
  // render 15x15 grid
  const cells = [];
  const size = 15;
  // build map of which tokens are on which cell
  const tokenMap = new Map(); // key "r,c" -> [{playerIndex, tokenIndex, color}]
  state.players.forEach((p, pi) => {
    p.tokens.forEach((pos, ti) => {
      const c = rc(tokenCoord(p, ti));
      const key = c.r+','+c.c;
      if (!tokenMap.has(key)) tokenMap.set(key, []);
      tokenMap.get(key).push({ playerIndex: pi, tokenIndex: ti, color: p.color, id: p.id });
    });
  });

  const currentPlayer = state.players[turnIndex];

  for (let r=0;r<size;r++) {
    for (let c=0;c<size;c++) {
      let cls = 'cell';
      // base areas
      if (r<=5 && c<=5) cls += ' base red-base';
      else if (r<=5 && c>=9) cls += ' base green-base';
      else if (r>=9 && c>=9) cls += ' base yellow-base';
      else if (r>=9 && c<=5) cls += ' base blue-base';
      // center
      if (r>=6 && r<=8 && c>=6 && c<=8) cls += ' center';
      // home columns
      if (r===7 && c>=1 && c<=5) cls += ' home-path red-path';
      if (c===7 && r>=1 && r<=5) cls += ' home-path green-path';
      if (r===7 && c>=9 && c<=13) cls += ' home-path yellow-path';
      if (c===7 && r>=9 && r<=13) cls += ' home-path blue-path';
      // start cells
      if (r===6 && c===1) cls += ' start red-start';
      if (r===1 && c===8) cls += ' start green-start';
      if (r===8 && c===13) cls += ' start yellow-start';
      if (r===13 && c===6) cls += ' start blue-start';
      // safe stars (global safe positions)
      // map back: check if this rc is a safe global
      // safe globals: 0,8,13,21,26,34,39,47
      // compute by checking path
      // easier: mark known safe coords
      const safeCoords = new Set(['6,1','2,6','1,8','6,12','8,13','12,8','13,6','8,2']);
      if (safeCoords.has(r+','+c)) cls += ' safe';

      const key = r+','+c;
      const tokens = tokenMap.get(key) || [];
      cells.push(<div key={key} className={cls} style={{gridRow:r+1, gridColumn:c+1}}>
        {tokens.map((t, idx) => {
          const isTurn = t.playerIndex === turnIndex;
          const isLegal = isTurn && legalMoves.includes(t.tokenIndex);
          return <button key={t.playerIndex+'-'+t.tokenIndex} className={"token "+t.color+(isLegal?' legal':'')+(isTurn?' turn':'')} style={{transform:	ranslate(px, px)}} onClick={()=> isLegal && onMove(t.tokenIndex)} title={state.players[t.playerIndex].username} disabled={!isLegal}><span className="token-inner"></span></button>;
        })}
        {safeCoords.has(key) && tokens.length===0 && <span className="star">★</span>}
      </div>);
    }
  }
  return <div className="board-wrap"><div className="board">{cells}<div className="center-goal"><div className="tri red"></div><div className="tri green"></div><div className="tri yellow"></div><div className="tri blue"></div><div className="goal-label">HOME</div></div></div></div>;
}



