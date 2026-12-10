'use strict';
// Player ideas and requests, with admin status and replies.
const { UserError } = require('./games/wordle');

const CATEGORIES = ['New game', 'Improvement', 'Bug', 'Other'];
const STATUSES = ['new', 'seen', 'planned', 'done', 'declined'];
const DAILY_LIMIT = 5;

function createIdeas({ db, now = Date.now }) {
  function add(user, body) {
    const category = CATEGORIES.includes(body && body.category) ? body.category : 'Other';
    const text = String((body && body.text) || '').trim();
    if (text.length < 5) throw new UserError('Tell us a bit more (at least a few words).');
    if (text.length > 1000) throw new UserError('Please keep it under 1000 characters.');
    const recent = db.prepare('SELECT COUNT(*) AS n FROM ideas WHERE user_id = ? AND created_at > ?').get(user.id, now() - 24 * 3600 * 1000).n;
    if (recent >= DAILY_LIMIT) throw new UserError(`You can send ${DAILY_LIMIT} ideas a day. Try again tomorrow.`, 429);
    db.prepare('INSERT INTO ideas (user_id, category, text, created_at) VALUES (?, ?, ?, ?)').run(user.id, category, text, now());
  }

  function mine(userId) {
    return db.prepare('SELECT id, category, text, created_at AS createdAt, status, reply FROM ideas WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(userId);
  }

  function all() {
    const rows = db.prepare(`SELECT i.id, i.category, i.text, i.created_at AS createdAt, i.status, i.reply,
        u.id AS userId, u.name, u.faction_name AS faction
      FROM ideas i JOIN users u ON u.id = i.user_id ORDER BY (i.status = 'new') DESC, i.id DESC LIMIT 500`).all();
    return { ideas: rows, newCount: rows.filter((r) => r.status === 'new').length };
  }

  function update(id, body) {
    const status = body && body.status;
    if (status !== undefined && !STATUSES.includes(status)) throw new UserError('Unknown status.');
    const row = db.prepare('SELECT * FROM ideas WHERE id = ?').get(id);
    if (!row) throw new UserError('Idea not found.', 404);
    const reply = body && body.reply !== undefined ? String(body.reply).trim().slice(0, 500) : row.reply;
    db.prepare('UPDATE ideas SET status = ?, reply = ?, updated_at = ? WHERE id = ?').run(status || row.status, reply || null, now(), id);
  }

  function remove(id) {
    db.prepare('DELETE FROM ideas WHERE id = ?').run(id);
  }

  return { add, mine, all, update, remove, CATEGORIES };
}

module.exports = { createIdeas };
