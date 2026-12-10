'use strict';
const express = require('express');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const torn = require('./torn');
const { createAuth } = require('./auth');
const { createService } = require('./service');
const { createRiddles } = require('./riddles');
const { createIdeas } = require('./ideas');
const { createCache, SKINS } = require('./cache');
const { createDegen } = require('./degen');
const { createWordleWords } = require('./wordlewords');
const { UserError } = require('./games/wordle');
const schedule = require('./schedule');
const { weekStart, monthOf } = schedule;
const config = require('./config');

function createApp({ db, content, fetchImpl = fetch, now = Date.now }) {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'https://www.torn.com'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  }));
  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());

  schedule.bind(db);
  const auth = createAuth(db);
  const svc = createService({ db, content, now });
  const riddles = createRiddles({ db, now });
  const words = createWordleWords({ db, now });
  const ideas = createIdeas({ db, now });
  const cache = createCache({ db, now });
  const degen = createDegen({ db });
  app.use(auth.loadUser);

  // Block cross-site POSTs (the session cookie is also SameSite=Lax).
  app.use((req, res, next) => {
    if (req.method === 'POST') {
      const origin = req.get('origin');
      if (origin && new URL(origin).host !== req.get('host')) return res.status(403).json({ error: 'Bad origin.' });
    }
    next();
  });

  const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many login attempts. Wait a few minutes.' } });

  app.get('/api/health', (_req, res) => res.json({ ok: true, time: now(), week: weekStart(now()), month: monthOf(now()) }));

  app.get('/api/me', (req, res) => {
    res.json({ user: req.user || null, serverTime: now() });
  });

  app.post('/api/login', loginLimiter, async (req, res, next) => {
    try {
      const key = String((req.body && req.body.apiKey) || '').trim();
      if (!/^[A-Za-z0-9]{16}$/.test(key)) throw new torn.TornError('Torn API keys are 16 letters and numbers.');
      const profile = await torn.fetchProfile(key, fetchImpl);
      if (!config.adminIds.includes(profile.id) && !torn.isFactionAllowed(profile, [...config.allowedFactions, ...db.prepare('SELECT entry FROM allowed_factions').all().map((r) => r.entry)])) {
        throw new torn.TornError('Sorry, these games are only open to approved factions.', 403);
      }
      auth.login(profile, req, res);
      // Weapon picture ids (public item list). The key is used for this one call only and never stored.
      if (!cache.hasIds()) torn.fetchItems(key, fetchImpl).then((items) => cache.saveItems(items)).catch(() => {});
      res.json({ user: { id: profile.id, name: profile.name, factionName: profile.factionName } });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/logout', (req, res) => {
    auth.logout(req, res);
    res.json({ ok: true });
  });

  const needUser = auth.requireUser;
  app.get('/api/games', needUser, (req, res) => res.json({ games: svc.listGames(req.user), nextDropAt: svc.nextDropAt(), serverTime: now() }));
  app.get('/api/games/:game', needUser, (req, res) => res.json(svc.view(req.user, req.params.game)));
  app.post('/api/games/:game/submit', needUser, (req, res) => {
    res.json(svc.submit(req.user, req.params.game, req.body && req.body.input, auth.ipHash(req.ip)));
  });

  app.get('/api/leaderboards/points', needUser, (req, res) => {
    const period = ['week', 'month', 'all'].includes(req.query.period) ? req.query.period : 'week';
    res.json(svc.points(period));
  });
  app.get('/api/leaderboards/monthly', needUser, (req, res) => {
    const m = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : undefined;
    res.json(svc.monthly(m));
  });
  app.get('/api/leaderboards/fun', needUser, (_req, res) => res.json(svc.fun()));

  app.get('/api/admin/flags', auth.requireAdmin, (_req, res) => res.json(svc.flags()));
  app.get('/api/admin/user/:id', auth.requireAdmin, (req, res) => res.json({ log: svc.userLog(parseInt(req.params.id, 10)) }));

  const admin = auth.requireAdmin;
  const idOf = (req) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) throw new UserError('Bad id.');
    return id;
  };
  // ----- players -----
  app.get('/api/admin/players', admin, (_req, res) => res.json({ players: svc.players() }));
  app.post('/api/admin/players/:id/clear', admin, (req, res) => {
    if (!req.body || req.body.confirm !== 'CLEAR') return res.status(400).json({ error: 'Type CLEAR to confirm.' });
    const removed = svc.clearPlayer(idOf(req));
    res.json({ removed, players: svc.players() });
  });

  // ----- novelty: Cache Opener (no effect on any score) -----
  const idArg = (req) => idOf(req);
  const cacheState = (req) => ({ remaining: cache.remaining(req.user.id), caches: cache.CACHES, weeklyOpens: cache.WEEKLY_OPENS, week: weekStart(now()),
    pools: cache.pools(), skins: SKINS.map(([n]) => n), mine: cache.mine(req.user), feed: cache.feed(req.user), winners: cache.winners(req.user) });
  app.get('/api/novelty/cache', needUser, (req, res) => res.json(cacheState(req)));
  app.post('/api/novelty/cache/open', needUser, (req, res) => {
    const pull = cache.open(req.user, String((req.body && req.body.cache) || ''));
    res.json({ pull: cache.mine(req.user, 1)[0], remaining: cache.remaining(req.user.id), id: pull.id });
  });
  app.post('/api/novelty/cache/:id/display', needUser, (req, res) => { cache.display(req.user, idArg(req)); res.json(cacheState(req)); });
  app.post('/api/novelty/cache/:id/vote', needUser, (req, res) => { cache.vote(req.user, idArg(req)); res.json(cacheState(req)); });
  app.get('/api/novelty/cache/leaders', needUser, (_req, res) => res.json(cache.leaders()));
  app.get('/api/novelty/stats', needUser, (req, res) => res.json(degen.mine(req.user.id)));
  app.post('/api/novelty/flip', needUser, (req, res) => res.json(degen.flip(req.user, req.body && req.body.call)));
  app.post('/api/novelty/rps', needUser, (req, res) => res.json(degen.rps(req.user, req.body && req.body.move)));
  app.get('/api/novelty/leaders/:game', needUser, (req, res) => res.json(degen.leaders(req.params.game)));
  app.post('/api/admin/novelty/clear', auth.requireAdmin, (req, res) => {
    if (!req.body || req.body.confirm !== 'CLEAR') return res.status(400).json({ error: 'Type CLEAR to confirm.' });
    cache.clearAll(); degen.clearAll(); res.json({ ok: true });
  });

  // ----- ideas and requests -----
  const needUserIdeas = auth.requireUser;
  app.get('/api/ideas', needUserIdeas, (req, res) => res.json({ ideas: ideas.mine(req.user.id), categories: ideas.CATEGORIES }));
  app.post('/api/ideas', needUserIdeas, (req, res) => { ideas.add(req.user, req.body); res.json({ ok: true, ideas: ideas.mine(req.user.id) }); });
  app.get('/api/admin/ideas', admin, (_req, res) => res.json(ideas.all()));
  app.put('/api/admin/ideas/:id', admin, (req, res) => { ideas.update(idOf(req), req.body); res.json(ideas.all()); });
  app.delete('/api/admin/ideas/:id', admin, (req, res) => { ideas.remove(idOf(req)); res.json(ideas.all()); });

  // ----- release schedule -----
  const GAME_IDS = ['wordle', 'unscramble', 'wordsearch', 'riddle'];
  const GAME_NAMES = ['Wordle', 'Unscrambler', 'Word Search', 'Riddle'];
  const scheduleView = () => {
    const t = now();
    return {
      now: t,
      games: GAME_IDS.map((id, i) => { const p = schedule.currentPuzzle(i + 1, t);
        return { id, name: GAME_NAMES[i], state: p.state, day: p.day, releasedAt: p.releasedAt, nextReleaseAt: p.nextReleaseAt }; }),
      upcoming: schedule.upcoming(12, t).map((r) => ({ game: GAME_NAMES[r.game - 1], day: r.day, at: r.at })),
    };
  };
  app.get('/api/admin/schedule', admin, (_req, res) => res.json(scheduleView()));
  app.post('/api/admin/drop', admin, (req, res) => {
    const which = String((req.body && req.body.game) || '');
    if (which === 'all') schedule.dropAll(now());
    else {
      const idx = GAME_IDS.indexOf(which);
      if (idx < 0) return res.status(400).json({ error: 'Unknown game.' });
      schedule.manualDrop(idx + 1, now());
    }
    res.json(scheduleView());
  });
  // Wipes every score and attempt log but leaves the release schedule alone.
  app.post('/api/admin/clear-scores', admin, (req, res) => {
    if (!req.body || req.body.confirm !== 'CLEAR') return res.status(400).json({ error: 'Type CLEAR to confirm.' });
    db.transaction(() => {
      db.prepare('DELETE FROM attempts').run();
      db.prepare('DELETE FROM plays').run();
    })();
    res.json(scheduleView());
  });
  // Wipes results and the release plan (not players, riddles or allowed factions). For clearing out test runs.
  app.post('/api/admin/reset', admin, (req, res) => {
    if (!req.body || req.body.confirm !== 'RESET') return res.status(400).json({ error: 'Type RESET to confirm.' });
    db.transaction(() => {
      db.prepare('DELETE FROM attempts').run();
      db.prepare('DELETE FROM plays').run();
      db.prepare('DELETE FROM riddle_schedule').run();
      db.prepare('DELETE FROM wordle_schedule').run();
      schedule.resetPlan();
    })();
    res.json(scheduleView());
  });

  // ----- allowed factions -----
  const factionsView = () => {
    const users = db.prepare('SELECT id, name, faction_id AS factionId, faction_name AS factionName, first_seen AS firstSeen, last_login AS lastLogin FROM users ORDER BY last_login DESC').all();
    const byFaction = new Map();
    for (const u of users) {
      const key = `${u.factionId}|${u.factionName}`;
      if (!byFaction.has(key)) byFaction.set(key, { id: u.factionId, name: u.factionName, players: [] });
      byFaction.get(key).players.push({ id: u.id, name: u.name, firstSeen: u.firstSeen, lastLogin: u.lastLogin });
    }
    return {
      fromEnv: config.allowedFactions,
      added: db.prepare('SELECT id, entry, label, added_at AS addedAt FROM allowed_factions ORDER BY id').all(),
      factions: [...byFaction.values()].sort((x, y) => y.players.length - x.players.length),
    };
  };
  app.get('/api/admin/factions', admin, (_req, res) => res.json(factionsView()));
  app.post('/api/admin/factions', admin, (req, res) => {
    const entry = String((req.body && req.body.entry) || '').trim();
    if (!entry || entry.length > 60) return res.status(400).json({ error: 'Enter a faction ID (numbers) or the exact faction name.' });
    if (/^\d+$/.test(entry) && entry.length > 9) return res.status(400).json({ error: 'That does not look like a faction ID.' });
    const label = String((req.body && req.body.label) || '').trim().slice(0, 80) || null;
    db.prepare('INSERT OR IGNORE INTO allowed_factions (entry, label, added_by, added_at) VALUES (?, ?, ?, ?)').run(entry, label, req.user.id, now());
    res.json(factionsView());
  });
  // Confirms a faction ID by asking Torn for its name. The admin's key is used for this one request only.
  app.post('/api/admin/factions/lookup', admin, async (req, res, next) => {
    try {
      const key = String((req.body && req.body.apiKey) || '').trim();
      if (!/^[A-Za-z0-9]{16}$/.test(key)) throw new torn.TornError('Enter a valid 16 character Torn API key.');
      res.json(await torn.fetchFaction(String((req.body && req.body.id) || '').trim(), key, fetchImpl));
    } catch (e) { next(e); }
  });
  app.delete('/api/admin/factions/:id', admin, (req, res) => {
    db.prepare('DELETE FROM allowed_factions WHERE id = ?').run(Number(req.params.id) || 0);
    res.json(factionsView());
  });

  // ----- Wordle answer words -----
  app.get('/api/admin/words', admin, (_req, res) => res.json(words.list()));
  app.post('/api/admin/words', admin, (req, res) => {
    const r = words.bulk(req.body && req.body.text, req.user.id);
    res.json({ ...r, ...words.list() });
  });
  app.post('/api/admin/words/rotate', admin, (_req, res) => { words.rotate(); res.json(words.list()); });
  app.delete('/api/admin/words/:id', admin, (req, res) => { words.remove(idOf(req)); res.json(words.list()); });
  app.get('/api/admin/riddles', admin, (_req, res) => res.json(riddles.list()));
  app.post('/api/admin/riddles', admin, (req, res) => { riddles.add(req.body, req.user.id); res.json(riddles.list()); });
  app.post('/api/admin/riddles/bulk', admin, (req, res) => {
    const r = riddles.bulk(req.body && req.body.text, req.user.id);
    res.json({ ...r, ...riddles.list() });
  });
  app.post('/api/admin/riddles/rotate', admin, (_req, res) => { riddles.rotate(); res.json(riddles.list()); });
  app.put('/api/admin/riddles/:id', admin, (req, res) => { riddles.update(idOf(req), req.body); res.json(riddles.list()); });
  app.delete('/api/admin/riddles/:id', admin, (req, res) => { riddles.remove(idOf(req)); res.json(riddles.list()); });
  app.post('/api/admin/riddles/:id/move', admin, (req, res) => {
    riddles.move(idOf(req), req.body && req.body.dir === 'up' ? 'up' : 'down');
    res.json(riddles.list());
  });

  app.use(express.static(path.join(config.root, 'public'), { maxAge: '5m' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const status = err instanceof UserError || err instanceof torn.TornError ? err.status : 500;
    if (status === 500) console.error('Unhandled error:', err && err.message);
    res.status(status).json({ error: status === 500 ? 'Something went wrong.' : err.message });
  });

  return app;
}

module.exports = { createApp };
