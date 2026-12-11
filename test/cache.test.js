'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
const { rollWeapon } = require('../server/cache');
const data = require('../content/cache.json');

const P = {
  AAAAAAAAAAAAAAAA: { id: 1, name: 'Alice', factionId: 777, faction: 'Test Faction' },
  BBBBBBBBBBBBBBBB: { id: 2, name: 'Bob', factionId: 777, faction: 'Test Faction' },
};
const KEYS = { alice: 'AAAAAAAAAAAAAAAA', bob: 'BBBBBBBBBBBBBBBB' };

test('rolls stay inside the wiki ranges and bonus rules', () => {
  const tier = { yellow: 'y', orange: 'o', red: 'r' };
  for (let i = 0; i < 3000; i++) {
    for (const cache of Object.keys(data.caches)) {
      const q = ['yellow', 'orange', 'red'][i % 3];
      const r = rollWeapon(cache, q);
      const w = data.caches[cache].find((x) => x.name === r.weapon);
      assert.ok(w, 'weapon is in the pool');
      assert.ok(r.dmg >= w.dmg && r.dmg <= w.dmg + 15 && r.acc >= w.acc && r.acc <= w.acc + 15);
      assert.ok((r.skin === null) === (r.wear === null));
      if (r.skin) assert.ok(r.wear >= 0 && r.wear < 1);
      assert.ok(r.bonuses.length >= 1 && r.bonuses.length <= 2);
      if (q === 'yellow') assert.equal(r.bonuses.length, 1);
      assert.equal(new Set(r.bonuses.map((b) => b.name)).size, r.bonuses.length);
      for (const b of r.bonuses) {
        const def = data.bonuses.find((x) => x.name === b.name);
        assert.ok(def.cats.includes(w.cat), `${b.name} may roll on ${w.cat}`);
        const [lo, hi] = def[tier[q]];
        assert.ok(b.value >= lo && b.value <= hi);
      }
    }
  }
});

test('opens are limited per cache, history is kept, display and votes follow the week rules', async () => {
  const t = await start(P, '2026-12-16T10:00:00Z');
  for (const w of ['alice', 'bob']) assert.equal((await t.api(w, 'POST', '/api/login', { apiKey: KEYS[w] })).status, 200);
  assert.equal((await t.api('anon', 'GET', '/api/novelty/cache')).status, 401);
  for (let i = 0; i < 10; i++) assert.equal((await t.api('alice', 'POST', '/api/novelty/cache/open', { cache: 'small' })).status, 200);
  assert.equal((await t.api('alice', 'POST', '/api/novelty/cache/open', { cache: 'small' })).status, 429);
  const melee = await t.api('alice', 'POST', '/api/novelty/cache/open', { cache: 'melee' });
  assert.equal(melee.status, 200);
  assert.equal(melee.json.remaining.melee, 9);
  assert.equal((await t.api('alice', 'POST', '/api/novelty/cache/open', { cache: 'bogus' })).status, 400);

  const st = (await t.api('alice', 'GET', '/api/novelty/cache')).json;
  assert.equal(st.mine.length, 11);
  assert.ok(st.mine.every((x) => x.qpct >= 0 && x.qpct <= 300));
  const id = st.mine[0].id;
  assert.equal(st.mine[0].canDisplay, true);
  // Bob cannot vote on something not displayed, nor display Alice's pull.
  assert.equal((await t.api('bob', 'POST', `/api/novelty/cache/${id}/vote`, {})).status, 404);
  assert.equal((await t.api('bob', 'POST', `/api/novelty/cache/${id}/display`, {})).status, 404);
  assert.equal((await t.api('alice', 'POST', `/api/novelty/cache/${id}/display`, {})).status, 200);
  // Only one showcase per member: displaying another replaces it (and drops its votes).
  const other = st.mine[1].id;
  await t.api('bob', 'POST', `/api/novelty/cache/${id}/vote`, {});
  let sw = (await t.api('alice', 'POST', `/api/novelty/cache/${other}/display`, {})).json;
  assert.deepEqual(sw.feed.map((p) => p.id), [other]);
  assert.equal(sw.feed[0].votes, 0);
  sw = (await t.api('alice', 'POST', `/api/novelty/cache/${id}/display`, {})).json;
  assert.deepEqual(sw.feed.map((p) => p.id), [id]);
  assert.equal((await t.api('alice', 'POST', `/api/novelty/cache/${id}/vote`, {})).status, 400); // own pull
  let b = (await t.api('bob', 'POST', `/api/novelty/cache/${id}/vote`, {})).json;
  assert.equal(b.feed[0].votes, 1);
  b = (await t.api('bob', 'POST', `/api/novelty/cache/${id}/vote`, {})).json; // toggles off
  assert.equal(b.feed[0].votes, 0);
  await t.api('bob', 'POST', `/api/novelty/cache/${id}/vote`, {});

  // Next week: history stays, opens reset, old pulls cannot be displayed or voted on, and Alice is the previous winner.
  t.clock.t = Date.parse('2026-12-21T01:00:00Z');
  const next = (await t.api('alice', 'GET', '/api/novelty/cache')).json;
  assert.equal(next.mine.length, 11);
  assert.equal(next.remaining.small, 10);
  assert.ok(next.mine.every((p) => !p.canDisplay));
  assert.equal((await t.api('alice', 'POST', `/api/novelty/cache/${next.mine[1].id}/display`, {})).status, 400);
  assert.equal((await t.api('bob', 'POST', `/api/novelty/cache/${id}/vote`, {})).status, 400);
  assert.equal(next.winners[0].owner, 'Alice');
  const lead = (await t.api('bob', 'GET', '/api/novelty/cache/leaders')).json;
  assert.equal(lead.degens[0].name, 'Alice');
  assert.equal(lead.topQuality.length, 10);
  assert.ok(lead.topQuality[0].qpct >= lead.topQuality[9].qpct);
  // Admin clear (Alice is admin id 1).
  assert.equal((await t.api('alice', 'POST', '/api/admin/novelty/clear', { confirm: 'CLEAR' })).status, 200);
  assert.equal((await t.api('alice', 'GET', '/api/novelty/cache')).json.mine.length, 0);
  t.close();
});

test('heads/tails and rock paper scissors track streaks and leaderboards', async () => {
  const t = await start(P, '2026-12-16T10:00:00Z');
  assert.equal((await t.api('alice', 'POST', '/api/login', { apiKey: KEYS.alice })).status, 200);
  assert.equal((await t.api('alice', 'POST', '/api/novelty/flip', { call: 'edge' })).status, 400);
  assert.equal((await t.api('alice', 'POST', '/api/novelty/rps', { move: 'lizard' })).status, 400);
  let wins = 0; let streak = 0; let best = 0;
  for (let i = 0; i < 60; i++) {
    const r = (await t.api('alice', 'POST', '/api/novelty/flip', { call: 'heads' })).json;
    assert.ok(['heads', 'tails'].includes(r.result));
    if (r.outcome === 'win') { wins++; streak++; best = Math.max(best, streak); } else streak = 0;
    assert.equal(r.stats.streak, streak);
  }
  const s = (await t.api('alice', 'GET', '/api/novelty/stats')).json;
  assert.equal(s.flip.plays, 60); assert.equal(s.flip.wins, wins); assert.equal(s.flip.best, best);
  for (let i = 0; i < 30; i++) {
    const r = (await t.api('alice', 'POST', '/api/novelty/rps', { move: 'rock' })).json;
    assert.ok(['win', 'lose', 'draw'].includes(r.outcome));
  }
  const l = (await t.api('alice', 'GET', '/api/novelty/leaders/rps')).json;
  assert.equal(l.mostPlays[0].plays, 30);
  assert.equal((await t.api('alice', 'GET', '/api/novelty/leaders/nope')).status, 404);
  t.close();
});
