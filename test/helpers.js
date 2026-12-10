'use strict';
process.env.ALLOWED_FACTIONS = 'Test Faction,777';
process.env.START_DATE = '2026-12-14';
process.env.ADMIN_IDS = '1';
process.env.IP_SALT = 'test-salt';
process.env.SCHEDULE_SHUFFLE = '0';

const { open } = require('../server/db');
const { load } = require('../server/content');
const { createApp } = require('../server/app');

// Fake Torn API: key -> profile body.
function fakeTorn(profiles) {
  return async (url) => {
    const u = new URL(url);
    const key = u.searchParams.get('key');
    const fm = u.pathname.match(/\/faction\/(\d+)/);
    if (fm) return { json: async () => (profiles[key] ? { ID: Number(fm[1]), name: `Faction ${fm[1]}`, tag: 'TST', members: { 1: {}, 2: {} } } : { error: { code: 2, error: 'Incorrect key' } }) };
    const p = profiles[key];
    const body = p ? { player_id: p.id, name: p.name, faction: { faction_id: p.factionId, faction_name: p.faction } }
      : { error: { code: 2, error: 'Incorrect key' } };
    return { json: async () => body };
  };
}

async function start(profiles, startTime) {
  const clock = { t: Date.parse(startTime) };
  const db = open(':memory:');
  const content = load();
  const app = createApp({ db, content, fetchImpl: fakeTorn(profiles), now: () => clock.t });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const jars = {};
  async function api(who, method, path, body) {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(jars[who] ? { cookie: jars[who] } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) jars[who] = set.split(';')[0];
    let json = null;
    try { json = await res.json(); } catch (e) { /* none */ }
    return { status: res.status, json };
  }
  const tick = (ms = 1000) => { clock.t += ms; };
  return { api, clock, tick, db, content, close: () => server.close() };
}

module.exports = { start };
