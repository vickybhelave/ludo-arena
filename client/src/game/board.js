import { START_OFFSETS } from './logic.js';

// Clockwise 52-cell ring starting at red's start square (global 0).
export const MAIN_PATH = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
  [0, 7], [0, 8],
  [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
  [7, 14], [8, 14],
  [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8],
  [14, 7], [14, 6],
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  [7, 0], [6, 0],
];

export const BASE_COORDS = {
  red: [[1, 1], [1, 4], [4, 1], [4, 4]],
  green: [[1, 10], [1, 13], [4, 10], [4, 13]],
  yellow: [[10, 10], [10, 13], [13, 10], [13, 13]],
  blue: [[10, 1], [10, 4], [13, 1], [13, 4]],
};

export const HOME_PATH = {
  red: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6]],
  green: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7], [6, 7]],
  yellow: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9], [7, 8]],
  blue: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7], [8, 7]],
};

export const CENTER_SLOTS = {
  red: [6.65, 6.65],
  green: [6.65, 7.35],
  yellow: [7.35, 7.35],
  blue: [7.35, 6.65],
};

export const SAFE_COORDS = new Set(['6,1', '2,6', '1,8', '6,12', '8,13', '12,8', '13,6', '8,2']);
export const START_COORDS = {
  red: '6,1', green: '1,8', yellow: '8,13', blue: '13,6',
};

export const COLOR_HEX = { red: '#e74c3c', green: '#2ecc71', yellow: '#f1c40f', blue: '#3498db' };

// Returns {r, c} (possibly fractional for center) for a token.
export function tokenCoord(player, tokenIndex) {
  const pos = player.tokens[tokenIndex];
  if (pos === -1) {
    const [r, c] = BASE_COORDS[player.color][tokenIndex];
    return { r, c };
  }
  if (pos === 57) {
    const [r, c] = CENTER_SLOTS[player.color];
    return { r, c, center: true };
  }
  if (pos >= 51) {
    const [r, c] = HOME_PATH[player.color][pos - 51];
    return { r, c };
  }
  const g = (START_OFFSETS[player.color] + pos) % 52;
  const [r, c] = MAIN_PATH[g];
  return { r, c };
}

export function cellClass(r, c) {
  let cls = 'cell';
  if (r <= 5 && c <= 5) cls += ' base red-base';
  else if (r <= 5 && c >= 9) cls += ' base green-base';
  else if (r >= 9 && c >= 9) cls += ' base yellow-base';
  else if (r >= 9 && c <= 5) cls += ' base blue-base';
  if (r >= 6 && r <= 8 && c >= 6 && c <= 8) cls += ' center';
  if (r === 7 && c >= 1 && c <= 5) cls += ' home-path red-path';
  if (c === 7 && r >= 1 && r <= 5) cls += ' home-path green-path';
  if (r === 7 && c >= 9 && c <= 13) cls += ' home-path yellow-path';
  if (c === 7 && r >= 9 && r <= 13) cls += ' home-path blue-path';
  if (START_COORDS.red === `${r},${c}`) cls += ' start red-start';
  if (START_COORDS.green === `${r},${c}`) cls += ' start green-start';
  if (START_COORDS.yellow === `${r},${c}`) cls += ' start yellow-start';
  if (START_COORDS.blue === `${r},${c}`) cls += ' start blue-start';
  if (SAFE_COORDS.has(`${r},${c}`)) cls += ' safe';
  return cls;
}
