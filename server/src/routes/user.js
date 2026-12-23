import express from 'express';
import User from '../models/User.js';
import Game from '../models/Game.js';
import { authMiddleware, makeUserPayload } from '../utils/auth.js';

const router = express.Router();

router.get('/profile', authMiddleware, async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  res.json({ user: await makeUserPayload(user) });
});

router.post('/profile', authMiddleware, async (req, res) => {
  const { avatar } = req.body || {};
  const user = await User.findById(req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  if (avatar) user.avatar = String(avatar).slice(0, 4);
  await user.save();
  res.json({ user: await makeUserPayload(user) });
});

router.post('/daily-bonus', authMiddleware, async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  const now = Date.now();
  const last = user.dailyBonusAt ? new Date(user.dailyBonusAt).getTime() : 0;
  if (now - last < 24*60*60*1000) {
    return res.status(400).json({ error: 'Daily bonus already claimed', nextAt: new Date(last + 24*60*60*1000).toISOString() });
  }
  const bonus = 100 + Math.floor(Math.random() * 100);
  user.coins += bonus;
  user.dailyBonusAt = new Date(now);
  await user.save();
  res.json({ bonus, user: await makeUserPayload(user) });
});

router.get('/history', authMiddleware, async (req, res) => {
  const games = await Game.find({ 'players.userId': req.user.id }).sort({ createdAt: -1 }).limit(30).lean();
  res.json({ games: games.map(g => ({
    id: g._id.toString(),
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
  const users = await User.find().sort({ wins: -1, coins: -1 }).limit(20).lean();
  res.json({ leaderboard: users.map((u, i) => ({
    rank: i+1,
    id: u._id.toString(),
    username: u.username,
    avatar: u.avatar,
    wins: u.wins,
    gamesPlayed: u.gamesPlayed,
    coins: u.coins,
  })) });
});

export default router;
