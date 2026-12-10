'use strict';
// Degen Center mini games: Heads or Tails and Rock Paper Scissors against the house. No points, own leaderboards.
const crypto = require('crypto');
const { UserError } = require('./games/wordle');

const MOVES = ['rock', 'paper', 'scissors'];
const BEATS = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
const GAMES = ['flip', 'rps'];

function createDegen({ db }) {
  db.exec(`CREATE TABLE IF NOT EXISTS degen_stats (
    user_id INTEGER NOT NULL REFERENCES users(id), game TEXT NOT NULL,
    plays INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0,
    streak INTEGER NOT NULL DEFAULT 0, best INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, game))`);

  function record(userId, game, outcome) {
    db.prepare('INSERT OR IGNORE INTO degen_stats (user_id, game) VALUES (?, ?)').run(userId, game);
    const s = db.prepare('SELECT * FROM degen_stats WHERE user_id = ? AND game = ?').get(userId, game);
    const streak = outcome === 'win' ? s.streak + 1 : outcome === 'draw' ? s.streak : 0; // a draw neither extends nor breaks a streak
    db.prepare(`UPDATE degen_stats SET plays = plays + 1, wins = wins + ?, losses = losses + ?, draws = draws + ?, streak = ?, best = MAX(best, ?)
      WHERE user_id = ? AND game = ?`).run(outcome === 'win' ? 1 : 0, outcome === 'lose' ? 1 : 0, outcome === 'draw' ? 1 : 0, streak, streak, userId, game);
    return mine(userId)[game];
  }

  function flip(user, call) {
    if (!['heads', 'tails'].includes(call)) throw new UserError('Call heads or tails.');
    const result = crypto.randomInt(2) ? 'heads' : 'tails';
    return { call, result, outcome: result === call ? 'win' : 'lose', stats: record(user.id, 'flip', result === call ? 'win' : 'lose') };
  }

  function rps(user, move) {
    if (!MOVES.includes(move)) throw new UserError('Pick rock, paper or scissors.');
    const house = MOVES[crypto.randomInt(3)];
    const outcome = house === move ? 'draw' : BEATS[move] === house ? 'win' : 'lose';
    return { move, house, outcome, stats: record(user.id, 'rps', outcome) };
  }

  function mine(userId) {
    const empty = { plays: 0, wins: 0, losses: 0, draws: 0, streak: 0, best: 0 };
    const out = { flip: { ...empty }, rps: { ...empty } };
    for (const r of db.prepare('SELECT * FROM degen_stats WHERE user_id = ?').all(userId)) out[r.game] = r;
    return out;
  }

  function leaders(game) {
    if (!GAMES.includes(game)) throw new UserError('Unknown game.', 404);
    const rows = (order) => db.prepare(`SELECT u.name, s.plays, s.wins, s.losses, s.draws, s.streak, s.best FROM degen_stats s JOIN users u ON u.id = s.user_id
      WHERE s.plays > 0 AND s.game = ? ORDER BY ${order}, u.name LIMIT 20`).all(game);
    return { bestStreak: rows('s.best DESC, s.wins DESC'), mostWins: rows('s.wins DESC, s.plays ASC'), mostPlays: rows('s.plays DESC') };
  }

  const clearAll = () => db.prepare('DELETE FROM degen_stats').run();
  return { flip, rps, mine, leaders, clearAll };
}

module.exports = { createDegen };
