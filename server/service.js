'use strict';
const config = require('./config');
const { isCustomWord } = require('./wordlewords');
const { currentPuzzle, nextDrop, weekStart, monthOf, DAY } = require('./schedule');
const { games, byId, contentFor } = require('./games');
const { UserError } = require('./games/wordle');

const MAX_REJECTS_PER_PLAY = 40;
const MIN_SUBMIT_GAP_MS = 350;

function createService({ db, content, now = Date.now }) {
  const lastSubmit = new Map();

  const getPlay = db.prepare('SELECT * FROM plays WHERE user_id=? AND game=? AND puzzle_day=?');
  const insertPlay = db.prepare(`INSERT OR IGNORE INTO plays (user_id, game, puzzle_day, week, month, started_at)
    VALUES (?,?,?,?,?,?)`);
  const savePlay = db.prepare(`UPDATE plays SET state_json=?, attempts=?, failed=?, finished_at=?, counted=?, rank=?,
    points=?, bonus_points=?, bonus_found=? WHERE user_id=? AND game=? AND puzzle_day=?`);
  const logAttempt = db.prepare(`INSERT INTO attempts (user_id, game, puzzle_day, ts, input, correct, ip_hash)
    VALUES (?,?,?,?,?,?,?)`);
  const countRejects = db.prepare('SELECT COUNT(*) AS n FROM attempts WHERE user_id=? AND game=? AND puzzle_day=? AND correct<=0');
  const scoredThisWeek = db.prepare('SELECT 1 FROM plays WHERE user_id=? AND game=? AND week=? AND counted=1 LIMIT 1');
  const countedOnDay = db.prepare('SELECT COUNT(*) AS n FROM plays WHERE game=? AND puzzle_day=? AND counted=1');

  function resolve(gameId) {
    const game = byId[gameId];
    if (!game) throw new UserError('Unknown game.', 404);
    if (game.stub) throw new UserError('That game is coming soon.', 404);
    const puzzle = currentPuzzle(game.slot, now());
    if (puzzle.state !== 'live') throw new UserError('This game has not launched yet.', 409);
    const data = contentFor(game, puzzle.day, { content, db });
    if (data == null) throw new UserError("Today's puzzle has not been added yet. Check back soon.", 409);
    return { game, puzzle, data };
  }

  function ensurePlay(userId, game, puzzle) {
    insertPlay.run(userId, game.id, puzzle.day, puzzle.week, puzzle.month, now());
    const row = getPlay.get(userId, game.id, puzzle.day);
    return row;
  }

  function playSummary(row) {
    if (!row) return null;
    return {
      started: true,
      solved: !!row.finished_at,
      failed: !!row.failed,
      counted: !!row.counted,
      rank: row.rank,
      points: row.points,
      bonusPoints: row.bonus_points,
      bonusFound: !!row.bonus_found,
      attempts: row.attempts,
    };
  }

  function view(user, gameId) {
    const { game, puzzle, data } = resolve(gameId);
    const row = ensurePlay(user.id, game, puzzle);
    const state = JSON.parse(row.state_json || '{}');
    const st = Object.keys(state).length ? state : game.initialState();
    return {
      game: game.id,
      name: game.name,
      puzzleDay: puzzle.day,
      nextDropAt: nextDrop(games.length, now()),
      weekAlreadyScored: !row.counted && !!scoredThisWeek.get(user.id, game.id, puzzle.week),
      play: playSummary(row),
      ...game.view(st, data, row),
    };
  }

  const submitTx = db.transaction((user, gameId, input, ip) => {
    const { game, puzzle, data } = resolve(gameId);
    let row = ensurePlay(user.id, game, puzzle);
    const stored = JSON.parse(row.state_json || '{}');
    const state = Object.keys(stored).length ? stored : game.initialState();

    if (countRejects.get(user.id, game.id, puzzle.day).n >= (game.maxMisses || MAX_REJECTS_PER_PLAY)) {
      throw new UserError('Too many wrong tries on this puzzle today.', 429);
    }

    const ts = now();
    const res = game.submit(state, input, data, { valid: { has: (w) => content.valid.has(w) || isCustomWord(db, w) } });
    const logged = typeof input === 'object' ? JSON.stringify(input) : String(input);
    logAttempt.run(user.id, game.id, puzzle.day, ts, logged.slice(0, 60).toLowerCase(),
      res.rejected ? -1 : res.correct ? 1 : 0, ip);

    let { counted, rank, points, bonus_points: bonusPts, bonus_found: bonusFound } = row;
    let finishedAt = row.finished_at;
    let failed = row.failed;
    const attempts = row.attempts + (res.rejected ? 0 : 1);

    if (res.failed) failed = 1;
    if (res.finished && !finishedAt) {
      finishedAt = ts;
      if (scoredThisWeek.get(user.id, game.id, puzzle.week)) {
        counted = 0; rank = null; points = 0;
      } else {
        counted = 1;
        rank = countedOnDay.get(game.id, puzzle.day).n + 1;
        points = config.rankPoints[rank - 1] ?? config.participationPoints;
      }
    }
    if (res.bonus && res.correct && !bonusFound) {
      bonusFound = 1;
      bonusPts = config.bonusRule === 'always' || counted ? config.bonusPoints : 0;
    }

    savePlay.run(JSON.stringify(res.state), attempts, failed, finishedAt, counted, rank, points, bonusPts,
      bonusFound, user.id, game.id, puzzle.day);
    row = getPlay.get(user.id, game.id, puzzle.day);
    return { res, row, game, puzzle, data };
  });

  function submit(user, gameId, input, ip) {
    const t = now();
    const key = `${user.id}`;
    if (t - (lastSubmit.get(key) || 0) < MIN_SUBMIT_GAP_MS) throw new UserError('Slow down.', 429);
    lastSubmit.set(key, t);
    const { res, row, game, data } = submitTx(user, gameId, input, ip);
    return {
      ok: !res.rejected,
      correct: !!res.correct,
      message: res.message || null,
      pattern: res.pattern || null,
      finished: !!row.finished_at,
      failed: !!row.failed,
      bonus: !!res.bonus,
      award: row.finished_at && res.finished
        ? { counted: !!row.counted, rank: row.rank, points: row.points }
        : null,
      bonusAward: res.bonus && res.correct ? { points: row.bonus_points } : null,
      view: game.view(JSON.parse(row.state_json), data, row),
      play: playSummary(row),
    };
  }

  function nextDropAt() { return nextDrop(games.length, now()); }

  function listGames(user) {
    const t = now();
    return games.map((g) => {
      const puzzle = currentPuzzle(g.slot, t);
      const base = { id: g.id, name: g.name, blurb: g.blurb, slot: g.slot, stub: !!g.stub,
        state: g.stub ? 'coming_soon' : puzzle.state,
        releasedAt: puzzle.releasedAt, puzzleDay: puzzle.day };
      if (g.stub || puzzle.state !== 'live') return base;
      if (contentFor(g, puzzle.day, { content, db }) == null) return { ...base, state: 'empty' };
      const row = getPlay.get(user.id, g.id, puzzle.day);
      return { ...base, play: playSummary(row),
        weekAlreadyScored: !!scoredThisWeek.get(user.id, g.id, puzzle.week) && !(row && row.counted) };
    });
  }

  // ---------- leaderboards ----------
  function periodFilter(period) {
    const t = now();
    if (period === 'week') return { sql: 'AND p.week = ?', arg: weekStart(t) };
    if (period === 'month') return { sql: 'AND p.month = ?', arg: monthOf(t) };
    return { sql: '', arg: null };
  }

  function points(period = 'week') {
    const f = periodFilter(period);
    const rows = db.prepare(`
      SELECT u.id, u.name, u.faction_name AS faction,
             SUM(p.points + p.bonus_points) AS total,
             SUM(CASE WHEN p.game='wordle' THEN p.points + p.bonus_points ELSE 0 END) AS wordle,
             SUM(CASE WHEN p.game='unscramble' THEN p.points + p.bonus_points ELSE 0 END) AS unscramble,
             SUM(CASE WHEN p.game='wordsearch' THEN p.points + p.bonus_points ELSE 0 END) AS wordsearch,
             SUM(CASE WHEN p.game='riddle' THEN p.points + p.bonus_points ELSE 0 END) AS riddle,
             SUM(p.bonus_points) AS bonus,
             SUM(CASE WHEN p.rank = 1 THEN 1 ELSE 0 END) AS firsts,
             SUM(p.counted) AS scored
      FROM plays p JOIN users u ON u.id = p.user_id
      WHERE p.finished_at IS NOT NULL ${f.sql}
      GROUP BY u.id HAVING total > 0
      ORDER BY total DESC, firsts DESC, u.name COLLATE NOCASE ASC LIMIT 100`).all(...(f.arg ? [f.arg] : []));
    return { period, key: f.arg, rows };
  }

  // Completions and attempts per game, counting every finish (including ones that scored no points).
  function monthly(month = monthOf(now())) {
    const rows = db.prepare(`
      SELECT u.id, u.name, p.game,
             SUM(CASE WHEN p.finished_at IS NOT NULL THEN 1 ELSE 0 END) AS completions,
             SUM(p.failed) AS failures,
             SUM(p.attempts) AS attempts,
             SUM(p.counted) AS scored,
             SUM(p.points + p.bonus_points) AS points,
             SUM(p.bonus_found) AS bonuses
      FROM plays p JOIN users u ON u.id = p.user_id
      WHERE p.month = ? GROUP BY u.id, p.game`).all(month);
    const byUser = new Map();
    for (const r of rows) {
      if (!byUser.has(r.id)) byUser.set(r.id, { id: r.id, name: r.name, games: {}, completions: 0, attempts: 0, points: 0 });
      const u = byUser.get(r.id);
      u.games[r.game] = { completions: r.completions, failures: r.failures, attempts: r.attempts, scored: r.scored, points: r.points, bonuses: r.bonuses };
      u.completions += r.completions; u.attempts += r.attempts; u.points += r.points;
    }
    const list = [...byUser.values()].sort((a, b) => b.completions - a.completions || b.points - a.points || a.name.localeCompare(b.name));
    return { month, rows: list };
  }

  function streaks() {
    const rows = db.prepare('SELECT p.user_id AS id, u.name, p.finished_at AS t FROM plays p JOIN users u ON u.id=p.user_id WHERE p.finished_at IS NOT NULL').all();
    const days = new Map();
    for (const r of rows) {
      if (!days.has(r.id)) days.set(r.id, { name: r.name, set: new Set() });
      days.get(r.id).set.add(Math.floor(r.t / DAY));
    }
    const today = Math.floor(now() / DAY);
    const out = [];
    for (const [id, { name, set }] of days) {
      const sorted = [...set].sort((a, b) => a - b);
      let best = 0, run = 0, prev = null;
      for (const d of sorted) { run = prev !== null && d === prev + 1 ? run + 1 : 1; best = Math.max(best, run); prev = d; }
      let cur = 0;
      for (let d = set.has(today) ? today : today - 1; set.has(d); d--) cur++;
      out.push({ id, name, current: cur, best });
    }
    return out;
  }

  function fun() {
    const q = (sql, ...a) => db.prepare(sql).all(...a);
    const s = streaks();
    return {
      fastest: Object.fromEntries(['wordle', 'unscramble', 'wordsearch', 'riddle'].map((g) => [g,
        q(`SELECT u.name, MIN(p.finished_at - p.started_at) / 1000.0 AS value FROM plays p JOIN users u ON u.id=p.user_id
          WHERE p.game=? AND p.finished_at IS NOT NULL GROUP BY u.id ORDER BY value ASC LIMIT 10`, g)])),
      fewestGuesses: q(`SELECT u.name, ROUND(AVG(p.attempts), 2) AS value, COUNT(*) AS n FROM plays p JOIN users u ON u.id=p.user_id
        WHERE p.game='wordle' AND p.finished_at IS NOT NULL GROUP BY u.id HAVING n >= 3 ORDER BY value ASC LIMIT 10`),
      mostCompletions: q(`SELECT u.name, COUNT(*) AS value FROM plays p JOIN users u ON u.id=p.user_id
        WHERE p.finished_at IS NOT NULL GROUP BY u.id ORDER BY value DESC LIMIT 10`),
      bonusHunters: q(`SELECT u.name, SUM(p.bonus_found) AS value FROM plays p JOIN users u ON u.id=p.user_id
        GROUP BY u.id HAVING value > 0 ORDER BY value DESC LIMIT 10`),
      streaks: s.sort((a, b) => b.current - a.current || b.best - a.best).slice(0, 10)
        .map((x) => ({ name: x.name, value: x.current, best: x.best })),
    };
  }

  // ---------- anti-cheat review ----------
  function flags() {
    const q = (sql, ...a) => db.prepare(sql).all(...a);
    const fast = [];
    for (const [game, secs] of Object.entries(config.suspiciousSeconds)) {
      fast.push(...q(`SELECT u.id, u.name, p.game, p.puzzle_day AS day, p.attempts,
        (p.finished_at - p.started_at) / 1000.0 AS seconds FROM plays p JOIN users u ON u.id=p.user_id
        WHERE p.game=? AND p.finished_at IS NOT NULL AND (p.finished_at - p.started_at) < ? * 1000
        ORDER BY seconds ASC LIMIT 100`, game, secs));
    }
    const heavy = q(`SELECT u.id, u.name, p.game, p.puzzle_day AS day, COUNT(a.id) AS submissions,
        SUM(CASE WHEN a.correct <= 0 THEN 1 ELSE 0 END) AS misses
      FROM attempts a JOIN plays p ON p.user_id=a.user_id AND p.game=a.game AND p.puzzle_day=a.puzzle_day
      JOIN users u ON u.id=a.user_id GROUP BY u.id, p.game, p.puzzle_day
      HAVING misses >= 25 ORDER BY misses DESC LIMIT 50`);
    const oneShot = q(`SELECT u.id, u.name, COUNT(*) AS n FROM plays p JOIN users u ON u.id=p.user_id
      WHERE p.game='wordle' AND p.finished_at IS NOT NULL AND p.attempts = 1 GROUP BY u.id HAVING n >= 2 ORDER BY n DESC LIMIT 50`);
    return { fast, heavy, oneShot, thresholds: config.suspiciousSeconds };
  }

  // Everyone who has logged in, with totals, for the admin Players tab.
  function players() {
    return db.prepare(`SELECT u.id, u.name, u.faction_name AS faction, u.last_login AS lastLogin,
        COALESCE(SUM(CASE WHEN p.finished_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS finished,
        COALESCE(SUM(p.points + p.bonus_points), 0) AS points,
        (SELECT COUNT(*) FROM attempts a WHERE a.user_id = u.id) AS attempts
      FROM users u LEFT JOIN plays p ON p.user_id = u.id GROUP BY u.id ORDER BY points DESC, u.name COLLATE NOCASE`).all();
  }

  // Deletes every play and attempt of one player, then re-ranks the puzzles they had scored on so
  // the players behind them move up and get the points they would have had.
  function clearPlayer(userId) {
    const rerank = (game, day) => {
      const rows = db.prepare(`SELECT user_id FROM plays WHERE game=? AND puzzle_day=? AND counted=1 AND finished_at IS NOT NULL
        ORDER BY finished_at ASC, rowid ASC`).all(game, day);
      const upd = db.prepare('UPDATE plays SET rank=?, points=? WHERE user_id=? AND game=? AND puzzle_day=?');
      rows.forEach((r, i) => upd.run(i + 1, config.rankPoints[i] ?? config.participationPoints, r.user_id, game, day));
    };
    return db.transaction(() => {
      const affected = db.prepare('SELECT DISTINCT game, puzzle_day AS day FROM plays WHERE user_id=? AND counted=1').all(userId);
      db.prepare('DELETE FROM attempts WHERE user_id=?').run(userId);
      const removed = db.prepare('DELETE FROM plays WHERE user_id=?').run(userId).changes;
      for (const a of affected) rerank(a.game, a.day);
      return removed;
    })();
  }

  function userLog(id) {
    return db.prepare(`SELECT game, puzzle_day AS day, ts, input, correct FROM attempts WHERE user_id=? ORDER BY ts DESC LIMIT 300`).all(id);
  }

  return { players, clearPlayer, listGames, nextDropAt, view, submit, points, monthly, fun, flags, userLog };
}

module.exports = { createService };
