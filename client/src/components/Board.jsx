import React from 'react';
import { SAFE_COORDS, cellClass, tokenCoord } from '../game/board.js';

function DicePips({ value }) {
  const pips = {
    1: [4],
    2: [0, 8],
    3: [0, 4, 8],
    4: [0, 2, 6, 8],
    5: [0, 2, 4, 6, 8],
    6: [0, 2, 3, 5, 6, 8],
  }[value] || [];
  return <div className="pip-grid">{Array.from({ length: 9 }, (_, i) =>
    <span key={i} className={'pip' + (pips.includes(i) ? ' on' : '')} />)}</div>;
}

export function Dice({ value, rolling, onClick, disabled }) {
  return (
    <button className={'dice-button' + (rolling ? ' rolling' : '') + (disabled ? ' disabled' : '')}
      onClick={onClick} disabled={disabled} aria-label={value ? `Dice shows ${value}` : 'Roll dice'}>
      {value ? <DicePips value={value} /> : <span className="dice-question">🎲</span>}
    </button>
  );
}

export default function Board({ state, legalMoves, onMove, turnIndex, lastEvents }) {
  const cells = [];
  for (let r = 0; r < 15; r++) {
    for (let c = 0; c < 15; c++) {
      const key = `${r},${c}`;
      const star = SAFE_COORDS.has(key);
      cells.push(
        <div key={key} className={cellClass(r, c)} style={{ gridRow: r + 1, gridColumn: c + 1 }}>
          {star && <span className="star" aria-hidden="true">★</span>}
        </div>
      );
    }
  }

  // Build token list with stacking offsets for shared cells
  const tokens = [];
  const groups = new Map();
  state.players.forEach((player, pi) => {
    player.tokens.forEach((pos, ti) => {
      const coord = tokenCoord(player, ti);
      const key = `${coord.r},${coord.c}`;
      const list = groups.get(key) || [];
      list.push({ player, pi, ti, coord, pos });
      groups.set(key, list);
    });
  });
  for (const list of groups.values()) {
    list.forEach((item, idx) => {
      const n = list.length;
      const ox = n === 1 ? 0 : ((idx % 2) * 2 - 1) * 0.14;
      const oy = n <= 2 ? 0 : (Math.floor(idx / 2) * 2 - 1) * 0.12;
      tokens.push({ ...item, ox, oy, stackIndex: idx });
    });
  }

  return (
    <div className="board-wrap">
      <div className="board">
        <div className="board-inner">
          <div className="grid">{cells}</div>
          <div className="center-goal" aria-hidden="true">
            <div className="tri red" />
            <div className="tri green" />
            <div className="tri yellow" />
            <div className="tri blue" />
            <span className="goal-label">HOME</span>
          </div>
          <div className="token-layer">
            {tokens.map(({ player, pi, ti, coord, ox, oy, stackIndex }) => {
              const isTurn = pi === turnIndex;
              const isLegal = isTurn && legalMoves.includes(ti) && state.status === 'playing';
              const justMoved = (lastEvents || []).some(e => e.playerIndex === pi && e.tokenIndex === ti);
              const cellPct = 100 / 15;
              const style = {
                left: `calc(${(coord.c + 0.5 + ox) * cellPct}%)`,
                top: `calc(${(coord.r + 0.5 + oy) * cellPct}%)`,
                zIndex: isLegal ? 20 : 10 + stackIndex,
              };
              return (
                <button
                  key={`${player.id}-${ti}`}
                  type="button"
                  className={`token ${player.color}${isLegal ? ' legal' : ''}${coord.center ? ' center-token' : ''}${justMoved ? ' just-moved' : ''}`}
                  style={style}
                  onClick={() => isLegal && onMove(ti)}
                  disabled={!isLegal}
                  aria-label={`${player.username} token ${ti + 1}${isLegal ? ', select to move' : ''}`}
                  title={player.username}
                >
                  <span className="token-inner" />
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
