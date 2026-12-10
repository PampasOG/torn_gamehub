'use strict';
const express = require('express');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const config = require('./config');
const torn = require('./torn');
const { createAuth } = require('./auth');
const { createService } = require('./service');
const { createRiddles } = require('./riddles');
const { UserError } = require('./games/wordle');
const { weekStart, monthOf, currentPuzzle, daySchedule } = require('./schedule');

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
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  }));
  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());

  const auth = createAuth(db);
  const svc = createService({ db, content, now });
  const riddles = createRiddles({ db, now });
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
      if (!torn.isFactionAllowed(profile)) {
        throw new torn.TornError('Sorry, these games are only open to approved factions.', 403);
      }
      auth.login(profile, req, res);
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
  app.get('/api/admin/schedule', admin, (_req, res) => {
    const names = ['Wordle', 'Unscrambler', 'Word Search', 'Riddle'];
    const cur = Math.max(0, currentPuzzle(1, now()).day);
    const days = Array.from({ length: 7 }, (_, i) => cur + i).map((d) => ({ day: d,
      drops: daySchedule(d, 4).map((x) => ({ game: names[x.game - 1], at: x.at })) }));
    res.json({ days });
  });
  app.get('/api/admin/riddles', admin, (_req, res) => res.json(riddles.list()));
  app.post('/api/admin/riddles', admin, (req, res) => { riddles.add(req.body, req.user.id); res.json(riddles.list()); });
  app.post('/api/admin/riddles/bulk', admin, (req, res) => {
    const r = riddles.bulk(req.body && req.body.text, req.user.id);
    res.json({ ...r, ...riddles.list() });
  });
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
