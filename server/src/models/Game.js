import mongoose from 'mongoose';

const gameSchema = new mongoose.Schema({
  roomCode: String,
  mode: { type: String, default: 'classic' },
  players: [{
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    username: String,
    avatar: String,
    color: String,
    isComputer: { type: Boolean, default: false },
    result: String, // win/lose/rank
    rank: Number
  }],
  winnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  winnerName: String,
  status: { type: String, default: 'finished' },
  moves: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
  endedAt: { type: Date, default: Date.now }
});

export default mongoose.model('Game', gameSchema);
