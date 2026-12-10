'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const config = require('./config');

function open(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,           -- Torn player ID
      name TEXT NOT NULL,
      faction_id INTEGER,
      faction_name TEXT,
      first_seen INTEGER NOT NULL,
      last_login INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      created INTEGER NOT NULL,
      expires INTEGER NOT NULL,
      ip_hash TEXT,
      ua_hash TEXT
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
    -- One row per player per puzzle. state_json holds progress so a reload resumes.
    CREATE TABLE IF NOT EXISTS plays (
      user_id INTEGER NOT NULL REFERENCES users(id),
      game TEXT NOT NULL,
      puzzle_day INTEGER NOT NULL,
      week TEXT NOT NULL,
      month TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      finished_at INTEGER,
      failed INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0,
      counted INTEGER NOT NULL DEFAULT 0,
      rank INTEGER,
      points INTEGER NOT NULL DEFAULT 0,
      bonus_points INTEGER NOT NULL DEFAULT 0,
      bonus_found INTEGER NOT NULL DEFAULT 0,
      state_json TEXT NOT NULL DEFAULT '{}',
      PRIMARY KEY (user_id, game, puzzle_day)
    );
    CREATE INDEX IF NOT EXISTS plays_rank ON plays(game, puzzle_day, counted, finished_at);
    CREATE INDEX IF NOT EXISTS plays_week ON plays(user_id, game, week, counted);
    -- Riddles typed in by admins. Each day takes the next unscheduled riddle in queue order.
    CREATE TABLE IF NOT EXISTS riddles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question TEXT NOT NULL,
      answers TEXT NOT NULL,            -- JSON array of accepted answers
      hint TEXT,
      position INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      created_by INTEGER
    );
    CREATE TABLE IF NOT EXISTS riddle_schedule (
      day INTEGER PRIMARY KEY,
      riddle_id INTEGER NOT NULL UNIQUE REFERENCES riddles(id)
    );
    -- Factions admins added in the web UI (on top of ALLOWED_FACTIONS in .env).
    CREATE TABLE IF NOT EXISTS allowed_factions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry TEXT NOT NULL UNIQUE COLLATE NOCASE,   -- faction ID (digits) or exact faction name
      added_by INTEGER,
      added_at INTEGER NOT NULL
    );
    -- Extra Wordle answers typed in by admins (5 letters). They are used first, one per day, then the built-in list.
    CREATE TABLE IF NOT EXISTS wordle_words (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      word TEXT NOT NULL UNIQUE,
      added_by INTEGER,
      added_at INTEGER NOT NULL
    );
    -- Which answer each puzzle day got. word_id NULL means the built-in list was used that day.
    CREATE TABLE IF NOT EXISTS wordle_schedule (
      day INTEGER PRIMARY KEY,
      word_id INTEGER REFERENCES wordle_words(id)
    );
    -- Ideas and requests from players, answered by admins.
    CREATE TABLE IF NOT EXISTS ideas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      category TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'new',   -- new | seen | planned | done | declined
      reply TEXT,
      updated_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS ideas_user ON ideas(user_id, created_at);
    -- Every submission, right or wrong, for anti-cheat review.
    CREATE TABLE IF NOT EXISTS attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      game TEXT NOT NULL,
      puzzle_day INTEGER NOT NULL,
      ts INTEGER NOT NULL,
      input TEXT,
      correct INTEGER NOT NULL DEFAULT 0,
      ip_hash TEXT
    );
    CREATE INDEX IF NOT EXISTS attempts_play ON attempts(user_id, game, puzzle_day);
    CREATE INDEX IF NOT EXISTS attempts_ip ON attempts(ip_hash);
  `);
  const cols = db.prepare('PRAGMA table_info(allowed_factions)').all().map((c) => c.name);
  if (!cols.includes('label')) db.exec('ALTER TABLE allowed_factions ADD COLUMN label TEXT');
  return db;
}

module.exports = { open, defaultFile: () => path.join(config.dataDir, 'torn-games.db') };
