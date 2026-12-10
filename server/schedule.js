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

// Which release slot (0-based) game `game` (1-based) uses on puzzle day `day`.
// Every day each game releases exactly once, but the order of the four games is shuffled per day.
function slotIndex(game, day) {
  const n = config.slotHours.length;
  if (!config.shuffleSlots) return game - 1;
  const perm = Array.from({ length: n }, (_, i) => i);
  const bytes = crypto.createHash('sha256').update(`${config.scheduleSeed}:${day}`).digest();
  for (let i = n - 1; i > 0; i--) { // Fisher-Yates driven by the hash
    const j = bytes[i] % (i + 1);
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  return perm[game - 1];
}

function slotHour(game, day = 0) {
  return config.slotHours[slotIndex(game, day)] ?? 0;
}

// Release instant (ms) of puzzle `day` for a game.
function releaseAt(game, day) {
  return startMs() + day * DAY + slotHour(game, day) * HOUR;
}

// Returns the puzzle that is live for `game` (1-based) at time `now`.
// { state: 'not_started' | 'live', day, releasedAt, nextReleaseAt, week, month, id }
function currentPuzzle(game, now = Date.now()) {
  const first = releaseAt(game, 0);
  if (now < first) return { state: 'not_started', day: -1, releasedAt: null, nextReleaseAt: first, game };
  let day = Math.floor((now - startMs()) / DAY);
  if (releaseAt(game, day) > now) day -= 1;
  const releasedAt = releaseAt(game, day);
  return {
    state: 'live',
    game,
    day,
    releasedAt,
    nextReleaseAt: releaseAt(game, day + 1),
    week: weekStart(releasedAt),
    month: monthOf(releasedAt),
    id: `${game}:${day}`,
  };
}

// The next moment any game releases (used for the countdown shown to players).
function nextDrop(gameCount, now = Date.now()) {
  let best = Infinity;
  for (let g = 1; g <= gameCount; g++) best = Math.min(best, currentPuzzle(g, now).nextReleaseAt);
  return best;
}

// Release order for a day, for admins: [{ game, at }] sorted by time.
function daySchedule(day, gameCount) {
  return Array.from({ length: gameCount }, (_, i) => ({ game: i + 1, at: releaseAt(i + 1, day) })).sort((x, y) => x.at - y.at);
}

// Content index for a puzzle day (loops when the content runs out).
function contentIndex(day, length) {
  return ((day % length) + length) % length;
}

module.exports = { releaseAt, currentPuzzle, nextDrop, daySchedule, slotIndex, contentIndex, weekStart, monthOf, isoDate, DAY, HOUR, slotHour };
