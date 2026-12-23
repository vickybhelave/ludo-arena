import express from 'express';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import { sign, makeUserPayload, authMiddleware } from '../utils/auth.js';

const router = express.Router();
const AVATARS = ['🙂','😎','🔥','🦁','🐯','🐼','🚀','👑','🎮','🌟','🦊','🐸'];

router.post('/register', async (req, res) => {
  try {
    const { username, password, avatar } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
    if (String(username).length < 3 || String(username).length > 20) return res.status(400).json({ error: 'Username must be 3-20 chars' });
    if (String(password).length < 4) return res.status(400).json({ error: 'Password must be at least 4 chars' });
    const exists = await User.findOne({ username: String(username).trim() });
    if (exists) return res.status(409).json({ error: 'Username already taken' });
    const passwordHash = await bcrypt.hash(String(password), 10);
    const user = await User.create({
      username: String(username).trim(),
      passwordHash,
      avatar: AVATARS.includes(avatar) ? avatar : AVATARS[Math.floor(Math.random()*AVATARS.length)],
    });
    const token = sign(user);
    res.json({ token, user: await makeUserPayload(user) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Registration failed' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    const user = await User.findOne({ username: String(username || '').trim() });
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });
    const ok = await bcrypt.compare(String(password || ''), user.passwordHash);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' });
    const token = sign(user);
    res.json({ token, user: await makeUserPayload(user) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Login failed' });
  }
});

router.get('/me', authMiddleware, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ user: await makeUserPayload(user) });
  } catch (err) {
    res.status(500).json({ error: 'Failed' });
  }
});

router.get('/avatars', (_req, res) => res.json({ avatars: AVATARS }));

export default router;
