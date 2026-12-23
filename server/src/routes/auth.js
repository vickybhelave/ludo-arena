import express from 'express';
import bcrypt from 'bcryptjs';
import { createUser, findUserById, findUserByUsername } from '../utils/store.js';
import { sign, makeUserPayload, authMiddleware } from '../utils/auth.js';

const router = express.Router();
export const AVATARS = ['🙂', '😎', '🔥', '🦁', '🐯', '🐼', '🚀', '👑', '🎮', '🌟', '🦊', '🐸'];

router.post('/register', async (req, res) => {
  try {
    const { username, password, avatar } = req.body || {};
    const name = String(username || '').trim();
    if (name.length < 3 || name.length > 20) return res.status(400).json({ error: 'Username must be 3-20 characters' });
    if (String(password || '').length < 4) return res.status(400).json({ error: 'Password must be at least 4 characters' });
    if (await findUserByUsername(name)) return res.status(409).json({ error: 'Username already taken' });
    const passwordHash = await bcrypt.hash(String(password), 10);
    const user = await createUser({
      username: name,
      passwordHash,
      avatar: AVATARS.includes(avatar) ? avatar : AVATARS[Math.floor(Math.random() * AVATARS.length)],
    });
    res.json({ token: sign(user), user: makeUserPayload(user) });
  } catch (err) {
    console.error('register', err);
    res.status(500).json({ error: 'Registration failed' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    const user = await findUserByUsername(username);
    if (!user || !(await bcrypt.compare(String(password || ''), user.passwordHash))) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    res.json({ token: sign(user), user: makeUserPayload(user) });
  } catch (err) {
    console.error('login', err);
    res.status(500).json({ error: 'Login failed' });
  }
});

router.get('/me', authMiddleware, async (req, res) => {
  const user = await findUserById(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json({ user: makeUserPayload(user) });
});

router.get('/avatars', (_req, res) => res.json({ avatars: AVATARS }));

export default router;
