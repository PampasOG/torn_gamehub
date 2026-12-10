'use strict';
const path = require('path');

function list(v) {
  return String(v || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const root = path.join(__dirname, '..');

const config = {
  root,
  port: parseInt(process.env.PORT || '3000', 10),
  dataDir: process.env.DATA_DIR || path.join(root, 'data'),
  // Number of reverse proxies in front of the app (Tailscale Funnel / serve => 1).
  trustProxy: parseInt(process.env.TRUST_PROXY || '1', 10),
  // Entries can be faction IDs (digits) or faction names (case-insensitive).
  allowedFactions: list(process.env.ALLOWED_FACTIONS),
  // Torn player IDs that may open /admin.
  adminIds: list(process.env.ADMIN_IDS).map((s) => parseInt(s, 10)).filter(Number.isFinite),
  // Salt used when hashing IPs (never store raw IPs).
  ipSalt: process.env.IP_SALT || 'change-me',
  // Each day the four games are shuffled across the four release slots (set SCHEDULE_SHUFFLE=0 for a fixed order).
  shuffleSlots: process.env.SCHEDULE_SHUFFLE !== '0',
  // Secret seed for the shuffle so the order cannot be worked out in advance (defaults to IP_SALT).
  scheduleSeed: process.env.SCHEDULE_SEED || process.env.IP_SALT || 'change-me',
  // First day of puzzle 0 (UTC date, should be a Monday). Day 0 releases at the slot times below.
  startDate: process.env.START_DATE || '2026-12-14',
  // Release hour (TCT == UTC) for each game slot. Game 1..4.
  slotHours: list(process.env.SLOT_HOURS || '0,6,12,18').map((s) => parseInt(s, 10)),
  sessionDays: parseInt(process.env.SESSION_DAYS || '7', 10),
  tornApiBase: process.env.TORN_API_BASE || 'https://api.torn.com',
  // 'counted' = the +5 bonus only pays on a play that scored points that week. 'always' = every bonus pays.
  bonusRule: process.env.BONUS_RULE || 'counted',
  bonusPoints: parseInt(process.env.BONUS_POINTS || '5', 10),
  rankPoints: [10, 6, 3],
  participationPoints: 1,
  // Anti-cheat thresholds (seconds from first opening the puzzle to finishing).
  suspiciousSeconds: { wordle: 8, unscramble: 40, wordsearch: 30, riddle: 4 },
  riddleMaxTries: parseInt(process.env.RIDDLE_MAX_TRIES || '10', 10),
};

module.exports = config;
