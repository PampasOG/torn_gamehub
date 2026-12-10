'use strict';
// All times are Torn City Time (TCT), which is UTC.
const crypto = require('crypto');
const config = require('./config');

const DAY = 24 * 3600 * 1000;
const HOUR = 3600 * 1000;

function startMs() {
  return Date.parse(config.startDate + 'T00:00:00Z');
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function isoDate(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

// Monday (UTC) of the week containing ms, as YYYY-MM-DD.
function weekStart(ms) {
  const d = new Date(ms);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - dow * DAY;
  return isoDate(monday);
}

function monthOf(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

// ---------------------------------------------------------------------------
// The release plan lives in the `drops` table: one row per game puzzle, one drop every 6 hours.
// Rows come in cycles of four (every game once, in a shuffled order). Admins can drop a game early,
// which re-times everything after it so the 6 hour clock restarts from that moment.
// ---------------------------------------------------------------------------
const GAME_COUNT = 4;
const STEP = 6 * HOUR;
const HORIZON = 14 * DAY;
let db = null;

function bind(database) {
  db = database;
  db.exec(`CREATE TABLE IF NOT EXISTS drops (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    game INTEGER NOT NULL,      -- 1-based game slot
    day INTEGER NOT NULL,       -- puzzle number for that game (0, 1, 2 ...)
    at INTEGER NOT NULL,        -- release instant (ms)
    cycle INTEGER NOT NULL,
    UNIQUE (game, day)
  );
  CREATE INDEX IF NOT EXISTS drops_at ON drops(at);`);
}

function need() {
  if (!db) throw new Error('schedule is not bound to a database');
  return db;
}

function cycleOrder(cycle) {
  const perm = Array.from({ length: GAME_COUNT }, (_, i) => i + 1);
  if (!config.shuffleSlots) return perm;
  const bytes = crypto.createHash('sha256').update(`${config.scheduleSeed}:${cycle}`).digest();
  for (let i = perm.length - 1; i > 0; i--) { // Fisher-Yates driven by the hash
    const j = bytes[i] % (i + 1);
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  return perm;
}

function nextDay(game) {
  return need().prepare('SELECT COALESCE(MAX(day), -1) + 1 AS d FROM drops WHERE game = ?').get(game).d;
}

function appendCycle() {
  const last = need().prepare('SELECT at, cycle FROM drops ORDER BY seq DESC LIMIT 1').get();
  const cycle = last ? last.cycle + 1 : 0;
  const start = last ? last.at + STEP : startMs();
  const ins = need().prepare('INSERT INTO drops (game, day, at, cycle) VALUES (?, ?, ?, ?)');
  cycleOrder(cycle).forEach((game, i) => ins.run(game, nextDay(game), start + i * STEP, cycle));
}

function ensure(t) {
  const lastAt = () => (need().prepare('SELECT MAX(at) AS m FROM drops').get().m || 0);
  let guard = 0;
  while (lastAt() < t + HORIZON && guard++ < 400) appendCycle();
}

// Release instant (ms) of puzzle `day` for a game.
function releaseAt(game, day) {
  const q = need().prepare('SELECT at FROM drops WHERE game = ? AND day = ?');
  let row = q.get(game, day);
  let guard = 0;
  while (!row && guard++ < 800) { appendCycle(); row = q.get(game, day); }
  return row ? row.at : null;
}

// Returns the puzzle that is live for `game` (1-based) at time `now`.
// { state: 'not_started' | 'live', day, releasedAt, nextReleaseAt, week, month, id }
function currentPuzzle(game, now = Date.now()) {
  ensure(now);
  const cur = need().prepare('SELECT day, at FROM drops WHERE game = ? AND at <= ? ORDER BY at DESC LIMIT 1').get(game, now);
  const next = need().prepare('SELECT at FROM drops WHERE game = ? AND at > ? ORDER BY at ASC LIMIT 1').get(game, now);
  if (!cur) return { state: 'not_started', day: -1, releasedAt: null, nextReleaseAt: next ? next.at : null, game };
  return {
    state: 'live',
    game,
    day: cur.day,
    releasedAt: cur.at,
    nextReleaseAt: next ? next.at : null,
    week: weekStart(cur.at),
    month: monthOf(cur.at),
    id: `${game}:${cur.day}`,
  };
}

// The next moment any game releases (used for the countdown shown to players).
function nextDrop(_gameCount, now = Date.now()) {
  ensure(now);
  const row = need().prepare('SELECT MIN(at) AS m FROM drops WHERE at > ?').get(now);
  return row.m;
}

// Upcoming release order (admin view).
function upcoming(limit, now = Date.now()) {
  ensure(now);
  return need().prepare('SELECT game, day, at FROM drops WHERE at > ? ORDER BY at ASC LIMIT ?').all(now, limit);
}

// Drop a game's next puzzle right now. Everything still waiting in the same cycle moves to 6, 12, 18
// hours later, and later cycles are re-planned after that, so the 6 hour timer starts from this drop.
function manualDrop(game, now = Date.now()) {
  ensure(now);
  const e = need().prepare('SELECT * FROM drops WHERE game = ? AND at > ? ORDER BY at ASC LIMIT 1').get(game, now);
  if (!e) throw new Error('No upcoming puzzle for that game.');
  const tx = need().transaction(() => {
    const rest = need().prepare('SELECT game FROM drops WHERE cycle = ? AND at > ? AND seq != ? ORDER BY at ASC').all(e.cycle, now, e.seq);
    need().prepare('DELETE FROM drops WHERE at > ? AND seq != ?').run(now, e.seq);
    need().prepare('UPDATE drops SET at = ? WHERE seq = ?').run(now, e.seq);
    const ins = need().prepare('INSERT INTO drops (game, day, at, cycle) VALUES (?, ?, ?, ?)');
    rest.forEach((r, i) => ins.run(r.game, nextDay(r.game), now + (i + 1) * STEP, e.cycle));
  });
  tx();
  ensure(now);
  return { game, day: e.day, at: now };
}

function dropAll(now = Date.now()) {
  const out = [];
  for (let g = 1; g <= GAME_COUNT; g++) out.push(manualDrop(g, now));
  return out;
}

// Wipe the plan so it is rebuilt from START_DATE (used when an admin resets test data).
function resetPlan() {
  need().prepare('DELETE FROM drops').run();
}

// Content index for a puzzle day (loops when the content runs out).
function contentIndex(day, length) {
  return ((day % length) + length) % length;
}

module.exports = { bind, releaseAt, currentPuzzle, nextDrop, upcoming, manualDrop, dropAll, resetPlan, contentIndex, weekStart, monthOf, isoDate, DAY, HOUR, GAME_COUNT };
