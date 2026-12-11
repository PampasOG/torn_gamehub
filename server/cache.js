'use strict';
// Novelty game: Cache Opener. Pure fun, never touches the points boards.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { UserError } = require('./games/wordle');
const { weekStart } = require('./schedule');
const data = require('../content/cache.json');

const CACHES = { small: 'Small Arms Cache', medium: 'Medium Arms Cache', heavy: 'Heavy Arms Cache', melee: 'Melee Cache' };
const WEEKLY_OPENS = 10;          // per cache type, per week
const STAT_BOOST = 15;            // cache weapons roll up to +15 over the wiki base minimum
const ODDS = { yellow: 100, orange: 10, red: 1 };     // 100 : 10 : 1, no pity
const SECOND_BONUS = { yellow: 0, orange: 0.05, red: 0.35 };
const TIER_KEY = { yellow: 'y', orange: 'o', red: 'r' };
// Camos. Names only here, the look of each one lives in public/style.css (.skin-*) and public/app.js (SKINS).
const SKINS = [
  ['Urban Ash', 12], ['Woodland Rot', 12], ['Desert Dust', 12], ['Arctic Whiteout', 10], ['Crimson Tiger', 9], ['Forge Fire', 9],
  ['Toxic Spill', 8], ['Midnight Hex', 8], ['Tornado Alley', 8], ['Blood Moon', 5], ['Gold Rush', 3], ['Pampas Fox', 1],
];
const STOCK_CHANCE = 0.4;         // share of pulls that come with no camo
const WEARS = [[0.07, 'Factory New'], [0.15, 'Minimal Wear'], [0.38, 'Field-Tested'], [0.45, 'Well-Worn'], [1.01, 'Battle-Scarred']];
const wearName = (f) => WEARS.find(([max]) => f < max)[1];
const rnd = (n) => crypto.randomInt(n);
const chance = (p) => crypto.randomInt(1_000_000) < p * 1_000_000;
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

function rollQuality() {
  const total = ODDS.yellow + ODDS.orange + ODDS.red;
  const r = rnd(total);
  return r < ODDS.yellow ? 'yellow' : r < ODDS.yellow + ODDS.orange ? 'orange' : 'red';
}

function rollWeapon(cache, quality = rollQuality()) {
  const pool = data.caches[cache];
  const w = pool[rnd(pool.length)];
  const options = data.bonuses.filter((b) => b.cats.includes(w.cat));
  const count = chance(SECOND_BONUS[quality]) && options.length > 1 ? 2 : 1;
  const picked = [];
  while (picked.length < count) {
    const b = options[rnd(options.length)];
    if (!picked.includes(b)) picked.push(b);
  }
  const bonuses = picked.map((b) => {
    const [lo, hi] = b[TIER_KEY[quality]];
    return { name: b.name, value: lo + rnd(hi - lo + 1), unit: b.unit };
  });
  const stat = (base) => Math.round((base + (crypto.randomInt(STAT_BOOST * 100 + 1) / 100)) * 100) / 100;
  let skin = null;
  let wear = null;
  if (!chance(STOCK_CHANCE)) {
    let r = rnd(SKINS.reduce((a, [, wt]) => a + wt, 0));
    for (const [n, wt] of SKINS) { if (r < wt) { skin = n; break; } r -= wt; }
    wear = crypto.randomInt(10000) / 10000;
  }
  return { weapon: w.name, cat: w.cat, quality, dmg: stat(w.dmg), acc: stat(w.acc), bonuses, skin, wear };
}

// Pictures saved by scripts/fetch-weapon-images.js (served by the app itself).
const IMG_DIR = path.join(__dirname, '..', 'public', 'weapons');
function localImages() {
  try { return new Set(fs.readdirSync(IMG_DIR)); } catch (e) { return new Set(); }
}

function createCache({ db, now = Date.now }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cache_pulls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      cache TEXT NOT NULL, weapon TEXT NOT NULL, cat TEXT NOT NULL, quality TEXT NOT NULL,
      dmg REAL NOT NULL, acc REAL NOT NULL, bonuses TEXT NOT NULL,
      pulled_at INTEGER NOT NULL, week TEXT NOT NULL,
      displayed INTEGER NOT NULL DEFAULT 0, displayed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS cache_pulls_user ON cache_pulls(user_id, week, cache);
    CREATE INDEX IF NOT EXISTS cache_pulls_week ON cache_pulls(week, displayed);
    CREATE TABLE IF NOT EXISTS cache_votes (
      pull_id INTEGER NOT NULL REFERENCES cache_pulls(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL, ts INTEGER NOT NULL,
      PRIMARY KEY (pull_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS item_ids (name TEXT PRIMARY KEY, id INTEGER NOT NULL);
  `);

  const pcols = db.prepare('PRAGMA table_info(cache_pulls)').all().map((c) => c.name);
  if (!pcols.includes('skin')) db.exec('ALTER TABLE cache_pulls ADD COLUMN skin TEXT');
  if (!pcols.includes('wear')) db.exec('ALTER TABLE cache_pulls ADD COLUMN wear REAL');
  const imageFor = {};
  const loadIds = () => { for (const r of db.prepare('SELECT name, id FROM item_ids').all()) imageFor[r.name] = r.id; };
  loadIds();
  const hasIds = () => Object.keys(imageFor).length > 0;
  function saveItems(items) {
    const ins = db.prepare('INSERT OR REPLACE INTO item_ids (name, id) VALUES (?, ?)');
    const wanted = new Set(Object.values(data.caches).flat().map((w) => norm(w.name)));
    db.transaction(() => {
      for (const [id, it] of Object.entries(items || {})) {
        const n = it && it.name ? norm(it.name) : '';
        if (wanted.has(n)) ins.run(n, Number(id));
      }
    })();
    loadIds();
  }

  const imageUrl = (name, have = localImages()) => (have.has(`${norm(name)}.png`) ? `/weapons/${norm(name)}.png` : null);
  // Torn quality %: damage and accuracy each scored against the weapon's normal 5 point range, 50/50. Cache weapons can go past 100%.
  const baseStats = {};
  for (const ws of Object.values(data.caches)) for (const w of ws) baseStats[w.name] = w;
  const qpctOf = (r) => { const b = baseStats[r.weapon]; return b ? Math.round((((r.dmg - b.dmg) / 5 + (r.acc - b.acc) / 5) / 2) * 10000) / 100 : null; };
  const pullView = (r, meId) => ({
    id: r.id, cache: r.cache, cacheName: CACHES[r.cache], weapon: r.weapon, cat: r.cat, quality: r.quality,
    dmg: r.dmg, acc: r.acc, qpct: qpctOf(r), bonuses: JSON.parse(r.bonuses), pulledAt: r.pulled_at, week: r.week,
    skin: r.skin || null, wear: r.wear == null ? null : r.wear, wearName: r.wear == null ? null : wearName(r.wear),
    displayed: !!r.displayed, image: imageUrl(r.weapon), itemId: imageFor[norm(r.weapon)] || null,
    owner: r.name, ownerId: r.user_id, votes: r.votes || 0, voted: !!r.voted,
    canDisplay: !r.displayed && r.week === weekStart(now()) && r.user_id === meId,
  });
  const SEL = `SELECT p.*, u.name,
      (SELECT COUNT(*) FROM cache_votes v WHERE v.pull_id = p.id) AS votes,
      (SELECT COUNT(*) FROM cache_votes v WHERE v.pull_id = p.id AND v.user_id = ?) AS voted
    FROM cache_pulls p JOIN users u ON u.id = p.user_id`;

  function remaining(userId) {
    const wk = weekStart(now());
    const used = Object.fromEntries(db.prepare('SELECT cache, COUNT(*) AS n FROM cache_pulls WHERE user_id = ? AND week = ? GROUP BY cache').all(userId, wk).map((r) => [r.cache, r.n]));
    return Object.fromEntries(Object.keys(CACHES).map((c) => [c, WEEKLY_OPENS - (used[c] || 0)]));
  }

  function open(user, cache) {
    if (!CACHES[cache]) throw new UserError('Unknown cache.');
    if (remaining(user.id)[cache] <= 0) throw new UserError('No opens left in that cache this week. Opens reset on Monday (TCT).', 429);
    const roll = rollWeapon(cache);
    const t = now();
    const info = db.prepare(`INSERT INTO cache_pulls (user_id, cache, weapon, cat, quality, dmg, acc, bonuses, pulled_at, week, skin, wear)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(user.id, cache, roll.weapon, roll.cat, roll.quality, roll.dmg, roll.acc, JSON.stringify(roll.bonuses), t, weekStart(t), roll.skin, roll.wear);
    return db.prepare(`${SEL} WHERE p.id = ?`).get(user.id, info.lastInsertRowid);
  }

  function mine(user, limit = 400) {
    return db.prepare(`${SEL} WHERE p.user_id = ? ORDER BY p.id DESC LIMIT ?`).all(user.id, user.id, limit).map((r) => pullView(r, user.id));
  }

  function display(user, id) {
    const p = db.prepare('SELECT * FROM cache_pulls WHERE id = ? AND user_id = ?').get(id, user.id);
    if (!p) throw new UserError('Pull not found.', 404);
    if (p.week !== weekStart(now())) throw new UserError('Only pulls from this week can be displayed. Older ones stay in your history.');
    if (p.displayed) return;
    // One showcase per member per week: a new display replaces the previous one (its votes go with it).
    db.transaction(() => {
      const prev = db.prepare('SELECT id FROM cache_pulls WHERE user_id = ? AND week = ? AND displayed = 1').all(user.id, p.week).map((r) => r.id);
      for (const old of prev) {
        db.prepare('DELETE FROM cache_votes WHERE pull_id = ?').run(old);
        db.prepare('UPDATE cache_pulls SET displayed = 0, displayed_at = NULL WHERE id = ?').run(old);
      }
      db.prepare('UPDATE cache_pulls SET displayed = 1, displayed_at = ? WHERE id = ?').run(now(), id);
    })();
  }

  function vote(user, id) {
    const p = db.prepare('SELECT * FROM cache_pulls WHERE id = ? AND displayed = 1').get(id);
    if (!p) throw new UserError('Pull not found.', 404);
    if (p.user_id === user.id) throw new UserError('You cannot vote for your own pull.');
    if (p.week !== weekStart(now())) throw new UserError('Voting on that week is closed.');
    const had = db.prepare('DELETE FROM cache_votes WHERE pull_id = ? AND user_id = ?').run(id, user.id).changes;
    if (!had) db.prepare('INSERT INTO cache_votes (pull_id, user_id, ts) VALUES (?, ?, ?)').run(id, user.id, now());
  }

  const QRANK = "CASE p.quality WHEN 'red' THEN 3 WHEN 'orange' THEN 2 ELSE 1 END";
  function feed(user) {
    const wk = weekStart(now());
    return db.prepare(`${SEL} WHERE p.displayed = 1 AND p.week = ? ORDER BY votes DESC, ${QRANK} DESC, p.displayed_at ASC`).all(user.id, wk).map((r) => pullView(r, user.id));
  }

  // One winner per finished week: the displayed pull with most votes (ties: rarer, then earlier displayed).
  function winners(user, limit = 12) {
    const weeks = db.prepare('SELECT DISTINCT week FROM cache_pulls WHERE displayed = 1 ORDER BY week DESC LIMIT ?').all(limit + 1).map((r) => r.week);
    const out = [];
    for (const wk of weeks) {
      const r = db.prepare(`${SEL} WHERE p.displayed = 1 AND p.week = ? ORDER BY votes DESC, ${QRANK} DESC, p.displayed_at ASC LIMIT 1`).get(user.id, wk);
      if (r && r.votes > 0) out.push({ ...pullView(r, user.id), current: wk === weekStart(now()) });
    }
    return out.slice(0, limit);
  }

  function leaders() {
    const wk = weekStart(now());
    const byUser = (sql, ...a) => db.prepare(sql).all(...a);
    const past = db.prepare(`SELECT week FROM (SELECT DISTINCT week FROM cache_pulls WHERE displayed = 1) WHERE week < ?`).all(wk).map((r) => r.week);
    const crowns = {};
    for (const w of past) {
      const r = db.prepare(`SELECT p.user_id, u.name, (SELECT COUNT(*) FROM cache_votes v WHERE v.pull_id = p.id) AS votes FROM cache_pulls p JOIN users u ON u.id = p.user_id
        WHERE p.displayed = 1 AND p.week = ? ORDER BY votes DESC, ${QRANK} DESC, p.displayed_at ASC LIMIT 1`).get(w);
      if (r && r.votes > 0) { crowns[r.user_id] = crowns[r.user_id] || { name: r.name, crowns: 0 }; crowns[r.user_id].crowns += 1; }
    }
    const all = db.prepare('SELECT p.*, u.name FROM cache_pulls p JOIN users u ON u.id = p.user_id').all().map((r) => ({
      name: r.name, weapon: r.weapon, colour: r.quality, skin: r.skin || '-', qpct: qpctOf(r), dmg: r.dmg, acc: r.acc }));
    const top = (key) => [...all].sort((a, b) => b[key] - a[key]).slice(0, 10);
    return {
      topQuality: top('qpct'), topDamage: top('dmg'), topAccuracy: top('acc'),
      degens: Object.values(crowns).sort((a, b) => b.crowns - a.crowns || a.name.localeCompare(b.name)).slice(0, 20),
      reds: byUser(`SELECT u.name, SUM(p.quality = 'red') AS red, SUM(p.quality = 'orange') AS orange, COUNT(*) AS opens
        FROM cache_pulls p JOIN users u ON u.id = p.user_id GROUP BY p.user_id HAVING red > 0 OR orange > 0 ORDER BY red DESC, orange DESC LIMIT 20`),
      votes: byUser(`SELECT u.name, COUNT(v.user_id) AS votes FROM cache_votes v JOIN cache_pulls p ON p.id = v.pull_id JOIN users u ON u.id = p.user_id
        GROUP BY p.user_id ORDER BY votes DESC LIMIT 20`),
      opens: byUser('SELECT u.name, COUNT(*) AS opens FROM cache_pulls p JOIN users u ON u.id = p.user_id GROUP BY p.user_id ORDER BY opens DESC LIMIT 20'),
    };
  }

  function clearAll() { db.prepare('DELETE FROM cache_votes').run(); db.prepare('DELETE FROM cache_pulls').run(); }

  // Names (with picture ids) of every weapon in each cache, used only to fill the spinning reel.
  const pools = () => { const have = localImages(); return Object.fromEntries(Object.entries(data.caches).map(([c, ws]) => [c, ws.map((w) => ({ name: w.name, image: imageUrl(w.name, have), itemId: imageFor[norm(w.name)] || null }))])); };

  return { pools, open, mine, display, vote, feed, winners, leaders, remaining, clearAll, saveItems, hasIds, CACHES, WEEKLY_OPENS };
}

module.exports = { SKINS, wearName, createCache, rollWeapon, rollQuality, ODDS, CACHES };
