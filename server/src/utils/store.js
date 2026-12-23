// Data access with MongoDB (Mongoose) when connected, and an in-memory fallback
// so the game is fully playable even without a local MongoDB instance.
import mongoose from 'mongoose';
import { nanoid } from 'nanoid';
import UserModel from '../models/User.js';
import GameModel from '../models/Game.js';

const memory = { users: new Map(), games: [] };
const DAY_MS = 24 * 60 * 60 * 1000;

function useMongo() {
  return mongoose.connection.readyState === 1;
}

function normalizeUser(u) {
  if (!u) return null;
  const o = typeof u.toObject === 'function' ? u.toObject() : { ...u };
  return {
    ...o,
    id: String(o._id || o.id),
    dailyBonusAt: o.dailyBonusAt ? new Date(o.dailyBonusAt) : null,
  };
}

function normalizeGame(g) {
  const o = typeof g.toObject === 'function' ? g.toObject() : { ...g };
  return {
    ...o,
    id: String(o._id || o.id),
    createdAt: o.createdAt ? new Date(o.createdAt) : new Date(),
    endedAt: o.endedAt ? new Date(o.endedAt) : new Date(),
  };
}

export async function findUserById(id) {
  if (!id) return null;
  if (useMongo()) {
    if (!mongoose.isValidObjectId(id)) return null;
    return normalizeUser(await UserModel.findById(id).lean());
  }
  return normalizeUser(memory.users.get(String(id)) || null);
}

export async function findUserByUsername(username) {
  const name = String(username || '').trim();
  if (useMongo()) return normalizeUser(await UserModel.findOne({ username: name }).lean());
  for (const u of memory.users.values()) if (u.username === name) return normalizeUser(u);
  return null;
}

export async function createUser({ username, passwordHash, avatar = '🙂' }) {
  if (useMongo()) {
    return normalizeUser(await UserModel.create({ username, passwordHash, avatar, coins: 1000 }));
  }
  const id = nanoid(12);
  const user = {
    _id: id,
    username,
    passwordHash,
    avatar,
    coins: 1000,
    wins: 0,
    losses: 0,
    gamesPlayed: 0,
    tokensCaptured: 0,
    dailyBonusAt: null,
    createdAt: new Date(),
  };
  memory.users.set(id, user);
  return normalizeUser(user);
}

export async function updateUser(id, patch) {
  if (useMongo()) {
    if (!mongoose.isValidObjectId(id)) return null;
    return normalizeUser(await UserModel.findByIdAndUpdate(id, patch, { new: true }).lean());
  }
  const u = memory.users.get(String(id));
  if (!u) return null;
  Object.assign(u, patch);
  return normalizeUser(u);
}

export async function leaderboard(limit = 20) {
  if (useMongo()) {
    const rows = await UserModel.find().sort({ wins: -1, coins: -1 }).limit(limit).lean();
    return rows.map(normalizeUser);
  }
  return [...memory.users.values()]
    .sort((a, b) => (b.wins - a.wins) || (b.coins - a.coins))
    .slice(0, limit)
    .map(normalizeUser);
}

export async function createGame(doc) {
  if (useMongo()) return normalizeGame(await GameModel.create(doc));
  const game = { ...doc, _id: nanoid(12), createdAt: new Date(), endedAt: new Date() };
  memory.games.unshift(game);
  return normalizeGame(game);
}

export async function historyForUser(userId, limit = 30) {
  if (useMongo()) {
    const rows = await GameModel.find({ 'players.userId': userId }).sort({ createdAt: -1 }).limit(limit).lean();
    return rows.map(normalizeGame);
  }
  return memory.games
    .filter(g => (g.players || []).some(p => String(p.userId) === String(userId)))
    .slice(0, limit)
    .map(normalizeGame);
}

export function dailyBonusAvailable(user) {
  if (!user || !user.dailyBonusAt) return true;
  return Date.now() - new Date(user.dailyBonusAt).getTime() >= DAY_MS;
}

export function storeMode() {
  return useMongo() ? 'mongodb' : 'memory';
}
