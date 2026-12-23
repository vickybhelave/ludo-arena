import express from 'express';
import { dailyBonusAvailable, findUserById, historyForUser, leaderboard, updateUser } from '../utils/store.js';
import { authMiddleware, makeUserPayload } from '../utils/auth.js';
import { AVATARS } from './auth.js';

const router = express.Router();
const DAY_MS = 24 * 60 * 60 * 1000;

router.get('/profile', authMiddleware, async (req, res) => {
  const user = await findUserById(req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  res.json({ user: makeUserPayload(user) });
});

router.post('/profile', authMiddleware, async (req, res) => {
  const { avatar } = req.body || {};
  if (avatar && !AVATARS.includes(avatar)) return res.status(400).json({ error: 'Invalid avatar' });
  const user = await updateUser(req.user.id, avatar ? { avatar } : {});
  if (!user) return res.status(404).json({ error: 'Not found' });
  res.json({ user: makeUserPayload(user) });
});

router.post('/daily-bonus', authMiddleware, async (req, res) => {
  const user = await findUserById(req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  if (!dailyBonusAvailable(user)) {
    return res.status(400).json({ error: 'Daily bonus already claimed', nextAt: new Date(new Date(user.dailyBonusAt).getTime() + DAY_MS).toISOString() });
  }
  const bonus = 100 + Math.floor(Math.random() * 100);
  const updated = await updateUser(user.id, { coins: user.coins + bonus, dailyBonusAt: new Date() });
  res.json({ bonus, user: makeUserPayload(updated) });
});

router.get('/history', authMiddleware, async (req, res) => {
  const games = await historyForUser(req.user.id, 30);
  res.json({ games: games.map(g => ({
    id: g.id,
    mode: g.mode,
    roomCode: g.roomCode,
    createdAt: g.createdAt,
    endedAt: g.endedAt,
    winnerName: g.winnerName,
    players: g.players,
    moves: g.moves,
  })) });
});

router.get('/leaderboard', async (_req, res) => {
  const rows = await leaderboard(20);
  res.json({ leaderboard: rows.map((u, i) => ({
    rank: i + 1,
    id: u.id,
    username: u.username,
    avatar: u.avatar,
    wins: u.wins,
    gamesPlayed: u.gamesPlayed,
    coins: u.coins,
  })) });
});

export default router;
