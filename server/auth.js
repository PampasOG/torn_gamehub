'use strict';
const crypto = require('crypto');
const config = require('./config');

const COOKIE = 'tg_session';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const ipHash = (ip) => sha(config.ipSalt + '|' + (ip || '')).slice(0, 16);

function createAuth(db) {
  const insertUser = db.prepare(`
    INSERT INTO users (id, name, faction_id, faction_name, first_seen, last_login)
    VALUES (@id, @name, @factionId, @factionName, @now, @now)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, faction_id=excluded.faction_id,
      faction_name=excluded.faction_name, last_login=excluded.last_login`);
  const insertSession = db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created, expires, ip_hash, ua_hash) VALUES (?,?,?,?,?,?)'
  );
  const findSession = db.prepare(`
    SELECT u.id, u.name, u.faction_id AS factionId, u.faction_name AS factionName, s.expires
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`);
  const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const purge = db.prepare('DELETE FROM sessions WHERE expires < ?');

  function login(profile, req, res) {
    const now = Date.now();
    insertUser.run({ id: profile.id, name: profile.name, factionId: profile.factionId, factionName: profile.factionName, now });
    const token = crypto.randomBytes(32).toString('base64url');
    const expires = now + config.sessionDays * 24 * 3600 * 1000;
    insertSession.run(sha(token), profile.id, now, expires, ipHash(req.ip), sha(req.get('user-agent') || '').slice(0, 12));
    res.cookie(COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure,
      maxAge: config.sessionDays * 24 * 3600 * 1000,
      path: '/',
    });
    purge.run(now);
  }

  function logout(req, res) {
    const token = req.cookies && req.cookies[COOKIE];
    if (token) deleteSession.run(sha(token));
    res.clearCookie(COOKIE, { path: '/' });
  }

  // Attaches req.user when the session is valid.
  function loadUser(req, _res, next) {
    const token = req.cookies && req.cookies[COOKIE];
    if (token) {
      const row = findSession.get(sha(token));
      if (row && row.expires > Date.now()) {
        req.user = { id: row.id, name: row.name, factionId: row.factionId, factionName: row.factionName };
        req.user.isAdmin = config.adminIds.includes(row.id);
      }
    }
    next();
  }

  function requireUser(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Please log in.' });
    next();
  }

  function requireAdmin(req, res, next) {
    if (!req.user || !req.user.isAdmin) return res.status(403).json({ error: 'Admins only.' });
    next();
  }

  return { login, logout, loadUser, requireUser, requireAdmin, ipHash };
}

module.exports = { createAuth, ipHash };
