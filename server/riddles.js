'use strict';
// Admin management of the riddle queue. One riddle is released per day, in queue order.
const { currentPuzzle, releaseAt } = require('./schedule');
const { UserError } = require('./games/wordle');

const SLOT = 4;

function parseAnswers(value) {
  const raw = Array.isArray(value) ? value : String(value || '').split(/[;\n]/);
  const out = [];
  for (const a of raw.map((x) => String(x).trim()).filter(Boolean)) {
    if (a.length > 60) throw new UserError('Each answer must be 60 characters or fewer.');
    if (!out.some((x) => x.toLowerCase() === a.toLowerCase())) out.push(a);
  }
  if (!out.length) throw new UserError('Give at least one accepted answer.');
  if (out.length > 10) throw new UserError('At most 10 accepted answers.');
  return out;
}

function clean(input) {
  const question = String((input && input.question) || '').trim();
  if (!question) throw new UserError('The riddle needs a question.');
  if (question.length > 600) throw new UserError('Keep the riddle under 600 characters.');
  const hint = String((input && input.hint) || '').trim();
  if (hint.length > 200) throw new UserError('Keep the hint under 200 characters.');
  return { question, answers: parseAnswers(input && input.answers), hint };
}

function createRiddles({ db, now = Date.now }) {
  const maxPos = db.prepare('SELECT COALESCE(MAX(position), 0) AS m FROM riddles');
  const insert = db.prepare('INSERT INTO riddles (question, answers, hint, position, created_at, created_by) VALUES (?,?,?,?,?,?)');

  function add(input, userId) {
    const r = clean(input);
    const info = insert.run(r.question, JSON.stringify(r.answers), r.hint, maxPos.get().m + 1, now(), userId);
    return info.lastInsertRowid;
  }

  // One riddle per line:  question ||| answer one ; answer two ||| optional hint
  function bulk(text, userId) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length > 100) throw new UserError('Add at most 100 riddles at a time.');
    const added = [];
    const errors = [];
    db.transaction(() => {
      lines.forEach((line, i) => {
        const [question, answers, hint] = line.split('|||').map((x) => x.trim());
        try {
          added.push(add({ question, answers, hint }, userId));
        } catch (e) {
          errors.push(`Line ${i + 1}: ${e.message}`);
        }
      });
    })();
    return { added: added.length, errors };
  }

  function update(id, input) {
    const r = clean(input);
    const info = db.prepare('UPDATE riddles SET question=?, answers=?, hint=? WHERE id=?')
      .run(r.question, JSON.stringify(r.answers), r.hint, id);
    if (!info.changes) throw new UserError('No such riddle.', 404);
  }

  function remove(id) {
    if (db.prepare('SELECT 1 FROM riddle_schedule WHERE riddle_id=?').get(id)) {
      throw new UserError('That riddle has already been released, so it cannot be deleted. You can still edit it.', 409);
    }
    const info = db.prepare('DELETE FROM riddles WHERE id=?').run(id);
    if (!info.changes) throw new UserError('No such riddle.', 404);
  }

  function move(id, dir) {
    const rows = db.prepare(`SELECT id, position FROM riddles WHERE id NOT IN (SELECT riddle_id FROM riddle_schedule)
      ORDER BY position, id`).all();
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0) throw new UserError('Only riddles that have not been released can be moved.', 409);
    const j = dir === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= rows.length) return;
    const upd = db.prepare('UPDATE riddles SET position=? WHERE id=?');
    db.transaction(() => {
      upd.run(rows[j].position, rows[i].id);
      upd.run(rows[i].position, rows[j].id);
      // Equal positions would make the order ambiguous, so renumber to be safe.
      db.prepare('SELECT id FROM riddles ORDER BY position, id').all().forEach((r, k) => upd.run(k + 1, r.id));
    })();
  }

  // Sends the next unreleased riddle to the back of the queue, so the one after it comes up next.
  function rotate() {
    const rows = db.prepare(`SELECT id FROM riddles WHERE id NOT IN (SELECT riddle_id FROM riddle_schedule)
      ORDER BY position, id`).all();
    if (rows.length < 2) return;
    const max = db.prepare('SELECT COALESCE(MAX(position), 0) AS m FROM riddles').get().m;
    const upd = db.prepare('UPDATE riddles SET position=? WHERE id=?');
    db.transaction(() => {
      upd.run(max + 1, rows[0].id);
      db.prepare('SELECT id FROM riddles ORDER BY position, id').all().forEach((x, k) => upd.run(k + 1, x.id));
    })();
  }

  function list() {
    const rows = db.prepare('SELECT * FROM riddles ORDER BY position, id').all();
    const sched = new Map(db.prepare('SELECT riddle_id, day FROM riddle_schedule').all().map((r) => [r.riddle_id, r.day]));
    const taken = new Set(sched.values());
    const cur = currentPuzzle(SLOT, now());
    let day = cur.state === 'live' ? cur.day : 0;
    const out = rows.map((r) => {
      let scheduledDay = sched.has(r.id) ? sched.get(r.id) : null;
      let projected = false;
      if (scheduledDay === null) {
        while (taken.has(day)) day++;
        scheduledDay = day;
        taken.add(day);
        projected = true;
      }
      return {
        id: r.id, question: r.question, answers: JSON.parse(r.answers), hint: r.hint || '', position: r.position,
        day: scheduledDay, releaseAt: releaseAt(SLOT, scheduledDay), projected,
        status: projected ? 'upcoming' : cur.state === 'live' && scheduledDay === cur.day ? 'live' : 'past',
      };
    });
    const upcoming = out.filter((r) => r.projected).length;
    return { riddles: out, upcoming, lastRelease: out.length ? Math.max(...out.map((r) => r.releaseAt)) : null };
  }

  return { add, bulk, update, remove, move, rotate, list };
}

module.exports = { createRiddles, parseAnswers };
