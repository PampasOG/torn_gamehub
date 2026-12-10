'use strict';
// Daily riddle typed in by admins. Each day takes the next unscheduled riddle in queue order.
const config = require('../config');
const { UserError } = require('./wordle');

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(a|an|the) /, '');
}

// Accepts the answer with or without spaces and with a simple plural / singular difference.
function matches(guess, answer) {
  const g = norm(guess), a = norm(answer);
  if (!g || !a) return false;
  if (g === a || g.replace(/ /g, '') === a.replace(/ /g, '')) return true;
  const gs = g.replace(/ /g, ''), as = a.replace(/ /g, '');
  return gs === as + 's' || as === gs + 's' || gs === as + 'es' || as === gs + 'es';
}

function toContent(row) {
  return { id: row.id, question: row.question, answers: JSON.parse(row.answers), hint: row.hint || '' };
}

module.exports = {
  id: 'riddle',
  slot: 4,
  name: 'Daily Riddle',
  blurb: 'One riddle a day. Be first to crack it.',
  UserError,
  norm,
  matches,

  // Returns today's riddle, assigning the next queued one if the day has none yet. null = nothing queued.
  getContent(day, { db }) {
    const get = db.prepare('SELECT r.* FROM riddle_schedule s JOIN riddles r ON r.id = s.riddle_id WHERE s.day = ?');
    const row = get.get(day);
    if (row) return toContent(row);
    const next = db.prepare(`SELECT * FROM riddles WHERE id NOT IN (SELECT riddle_id FROM riddle_schedule)
      ORDER BY position, id LIMIT 1`).get();
    if (!next) return null;
    db.prepare('INSERT OR IGNORE INTO riddle_schedule (day, riddle_id) VALUES (?, ?)').run(day, next.id);
    const again = get.get(day);
    return again ? toContent(again) : null;
  },

  initialState: () => ({ wrong: 0 }),

  view(state, content, play) {
    const solved = !!play.finished_at, failed = !!play.failed;
    return {
      type: 'riddle',
      question: content.question,
      tries: state.wrong,
      maxTries: config.riddleMaxTries,
      hint: state.wrong >= 3 && content.hint ? content.hint : null,
      hasHint: !!content.hint,
      solved,
      failed,
      answer: solved || failed ? content.answers[0] : null,
    };
  },

  submit(state, input, content) {
    if (state.done) throw new UserError('You have already finished this riddle.', 409);
    const guess = String(input || '').trim();
    if (!guess) throw new UserError('Type an answer.');
    if (guess.length > 60) throw new UserError('That answer is too long.');
    if (content.answers.some((a) => matches(guess, a))) {
      return { state: { ...state, done: true }, correct: true, finished: true };
    }
    const wrong = state.wrong + 1;
    const failed = wrong >= config.riddleMaxTries;
    return { state: { ...state, wrong, done: failed }, correct: false, failed, message: 'Not quite.' };
  },
};
