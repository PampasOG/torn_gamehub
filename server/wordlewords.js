'use strict';
// Admin-added Wordle answers. They are handed out one per puzzle day, ahead of the built-in Torn list.
// Players may also guess them (they count as valid words), even if they are not in the dictionary.
const { currentPuzzle, releaseAt } = require('./schedule');
const { UserError } = require('./games/wordle');

const RE = /^[a-z]{5}$/;

function createWordleWords({ db, now = Date.now }) {
  const insert = db.prepare('INSERT OR IGNORE INTO wordle_words (word, added_by, added_at) VALUES (?, ?, ?)');

  function add(raw, userId) {
    const word = String(raw || '').trim().toLowerCase();
    if (!RE.test(word)) throw new UserError(`"${String(raw).trim().slice(0, 20)}" is not five letters a to z.`);
    const r = insert.run(word, userId, now());
    if (!r.changes) throw new UserError(`"${word}" is already in the list.`, 409);
  }

  function bulk(text, userId) {
    const parts = String(text || '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
    if (parts.length > 500) throw new UserError('Add at most 500 words at a time.');
    const added = [], errors = [];
    for (const p of parts) {
      try { add(p, userId); added.push(p.toLowerCase()); } catch (e) { errors.push(e.message); }
    }
    return { added: added.length, errors };
  }

  function remove(id) {
    const used = db.prepare('SELECT 1 FROM wordle_schedule WHERE word_id = ?').get(id);
    if (used) throw new UserError('That word has already been used, so it cannot be removed.', 409);
    db.prepare('DELETE FROM wordle_words WHERE id = ?').run(id);
  }

  // Sends the next unused word to the back of the queue.
  function rotate() {
    const rows = db.prepare('SELECT * FROM wordle_words WHERE id NOT IN (SELECT word_id FROM wordle_schedule WHERE word_id IS NOT NULL) ORDER BY id').all();
    if (rows.length < 2) return;
    db.transaction(() => {
      db.prepare('DELETE FROM wordle_words WHERE id = ?').run(rows[0].id);
      db.prepare('INSERT INTO wordle_words (word, added_by, added_at) VALUES (?, ?, ?)').run(rows[0].word, rows[0].added_by, rows[0].added_at);
    })();
  }

  function list() {
    const rows = db.prepare('SELECT * FROM wordle_words ORDER BY id').all();
    const sched = new Map(db.prepare('SELECT word_id, day FROM wordle_schedule WHERE word_id IS NOT NULL').all().map((r) => [r.word_id, r.day]));
    const taken = new Set(db.prepare('SELECT day FROM wordle_schedule').all().map((r) => r.day));
    const cur = currentPuzzle(1, now());
    let day = cur.state === 'live' ? cur.day : 0;
    const words = rows.map((r) => {
      let d = sched.has(r.id) ? sched.get(r.id) : null;
      let projected = false;
      if (d === null) { while (taken.has(day)) day++; d = day; taken.add(day); projected = true; }
      return { id: r.id, word: r.word, day: d, releaseAt: releaseAt(1, d), projected,
        status: projected ? 'upcoming' : cur.state === 'live' && d === cur.day ? 'live' : 'past' };
    });
    return { words, upcoming: words.filter((w) => w.projected).length };
  }

  return { add, bulk, remove, rotate, list };
}

// The admin-added answer for a puzzle day, or null to use the built-in list. Assigned once, on first view.
function customWordFor(db, day) {
  const get = db.prepare('SELECT w.word FROM wordle_schedule s LEFT JOIN wordle_words w ON w.id = s.word_id WHERE s.day = ?');
  const row = get.get(day);
  if (row) return row.word || null;
  const next = db.prepare('SELECT id, word FROM wordle_words WHERE id NOT IN (SELECT word_id FROM wordle_schedule WHERE word_id IS NOT NULL) ORDER BY id LIMIT 1').get();
  db.prepare('INSERT OR IGNORE INTO wordle_schedule (day, word_id) VALUES (?, ?)').run(day, next ? next.id : null);
  const again = get.get(day);
  return again ? again.word || null : null;
}

function isCustomWord(db, word) {
  return !!db.prepare('SELECT 1 FROM wordle_words WHERE word = ?').get(word);
}

module.exports = { createWordleWords, customWordFor, isCustomWord };
