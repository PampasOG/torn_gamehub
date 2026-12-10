'use strict';
// All times are Torn City Time (TCT), which is UTC.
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

function slotHour(game) {
  return config.slotHours[game - 1] ?? 0;
}

// Returns the puzzle that is live for `game` (1-based slot) at time `now`.
// { state: 'not_started' | 'live', day, releasedAt, nextReleaseAt, week, month, id }
function currentPuzzle(game, now = Date.now()) {
  const offset = slotHour(game) * HOUR;
  const start = startMs() + offset; // release instant of puzzle day 0
  if (now < start) {
    return { state: 'not_started', day: -1, releasedAt: null, nextReleaseAt: start, game };
  }
  const day = Math.floor((now - start) / DAY);
  const releasedAt = start + day * DAY;
  return {
    state: 'live',
    game,
    day,
    releasedAt,
    nextReleaseAt: releasedAt + DAY,
    week: weekStart(releasedAt),
    month: monthOf(releasedAt),
    id: `${game}:${day}`,
  };
}

// Content index for a puzzle day (loops when the content runs out).
function contentIndex(day, length) {
  return ((day % length) + length) % length;
}

// Release instant (ms) of puzzle `day` for a game slot.
function releaseAt(game, day) {
  return startMs() + day * DAY + slotHour(game) * HOUR;
}

module.exports = { releaseAt, currentPuzzle, contentIndex, weekStart, monthOf, isoDate, DAY, HOUR, slotHour };
