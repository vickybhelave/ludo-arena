import { makeInitialState, applyMove, hasAnyMove, rollDice } from '../src/game/ludo.js';
function assert(name, cond) { if (!cond) { console.error('FAIL', name); process.exit(1); } else console.log('ok', name); }
const state = makeInitialState({ mode:'classic', players:[
  {id:'p1', username:'A', avatar:'🙂', isComputer:false, color:'red', userId:null},
  {id:'p2', username:'B', avatar:'🤖', isComputer:true, color:'yellow', userId:null},
]});
assert('initial turn 0', state.turnIndex===0);
assert('all base', state.players[0].tokens.every(t=>t===-1));
assert('no move on 3', hasAnyMove(state,0,3)===false);
assert('can move on 6', hasAnyMove(state,0,6)===true);
let r = applyMove(state,0,0,6);
assert('enter ok', !r.error);
assert('entered at 0', r.state.players[0].tokens[0]===0);
assert('extra turn on 6/enter', r.extraTurn===true);
let s2 = r.state; s2.turnIndex=0; s2.diceRolled=true;
r = applyMove(s2,0,0,4);
assert('moved to 4', r.state.players[0].tokens[0]===4);
let s3 = makeInitialState({ mode:'classic', players:[
  {id:'p1', username:'A', avatar:'🙂', isComputer:false, color:'red', userId:null},
  {id:'p2', username:'B', avatar:'🤖', isComputer:true, color:'yellow', userId:null},
]});
s3.players[0].tokens[0]=1; s3.players[1].tokens[0]=29; // yellow global 3
r = applyMove(s3,0,0,2); // red 1->3 captures yellow at global 3
assert('captured', r.captured===true);
assert('victim home', r.state.players[1].tokens[0]===-1);
assert('extra turn capture', r.extraTurn===true);
let s4 = makeInitialState({ mode:'classic', players:[
  {id:'p1', username:'A', avatar:'🙂', isComputer:false, color:'red', userId:null},
  {id:'p2', username:'B', avatar:'🤖', isComputer:true, color:'yellow', userId:null},
]});
s4.players[0].tokens[0]=6; s4.players[1].tokens[0]=34; // global 8 safe
r = applyMove(s4,0,0,2);
assert('no capture on safe', r.captured===false);
assert('victim still there', r.state.players[1].tokens[0]===34);
let s5 = makeInitialState({ mode:'classic', players:[
  {id:'p1', username:'A', avatar:'🙂', isComputer:false, color:'red', userId:null},
  {id:'p2', username:'B', avatar:'🤖', isComputer:true, color:'yellow', userId:null},
]});
s5.players[0].tokens[0]=56;
assert('can finish with 1', hasAnyMove(s5,0,1)===true);
assert('cannot overfinish with 2', hasAnyMove(s5,0,2)===false);
r = applyMove(s5,0,0,1);
assert('finished token', r.state.players[0].tokens[0]===57);
assert('finished count', r.state.players[0].finishedCount===1);
let s6 = makeInitialState({ mode:'classic', players:[
  {id:'p1', username:'A', avatar:'🙂', isComputer:false, color:'red', userId:null},
  {id:'p2', username:'B', avatar:'🤖', isComputer:true, color:'yellow', userId:null},
]});
s6.players[0].tokens=[57,57,57,56];
s6.players[0].finishedCount=3;
r = applyMove(s6,0,3,1);
assert('player finished', r.state.players[0].rank===1);
assert('game finished', r.state.status==='finished');
console.log('ALL TESTS PASSED');
