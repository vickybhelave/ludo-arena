import jwt from 'jsonwebtoken';
import { dailyBonusAvailable } from './store.js';

export const JWT_SECRET = process.env.JWT_SECRET || 'ludo_arena_dev_secret_change_me';

export function sign(user) {
  return jwt.sign({ id: user.id || String(user._id), username: user.username }, JWT_SECRET, { expiresIn: '30d' });
}

export function verify(token) {
  if (!token) return null;
  try { return jwt.verify(token, JWT_SECRET); } catch { return null; }
}

export function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const payload = verify(token);
  if (!payload) return res.status(401).json({ error: 'Unauthorized' });
  req.user = payload;
  next();
}

export function makeUserPayload(user) {
  return {
    id: user.id || String(user._id),
    username: user.username,
    avatar: user.avatar,
    coins: user.coins,
    wins: user.wins,
    losses: user.losses,
    gamesPlayed: user.gamesPlayed,
    tokensCaptured: user.tokensCaptured,
    dailyBonusAvailable: dailyBonusAvailable(user),
  };
}

export function safeUser(user) {
  return { id: user.id || String(user._id), username: user.username, avatar: user.avatar };
}
