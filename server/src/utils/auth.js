import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';

export function sign(user) {
  return jwt.sign({ id: user._id.toString(), username: user.username }, process.env.JWT_SECRET || 'dev_secret', { expiresIn: '30d' });
}

export function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET || 'dev_secret');
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

export async function makeUserPayload(user) {
  return {
    id: user._id.toString(),
    username: user.username,
    avatar: user.avatar,
    coins: user.coins,
    wins: user.wins,
    losses: user.losses,
    gamesPlayed: user.gamesPlayed,
    tokensCaptured: user.tokensCaptured,
    dailyBonusAvailable: !user.dailyBonusAt || (Date.now() - new Date(user.dailyBonusAt).getTime()) > 24*60*60*1000,
  };
}

export function safeUser(user) {
  return { id: user._id.toString(), username: user.username, avatar: user.avatar };
}
