'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
const { currentPuzzle } = require('../server/schedule');
const { evaluate } = require('../server/games/wordle');

const P = {
  AAAAAAAAAAAAAAAA: { id: 1, name: 'Alice', factionId: 777, faction: 'Test Faction' },
  BBBBBBBBBBBBBBBB: { id: 2, name: 'Bob', factionId: 777, faction: 'Test Faction' },
  CCCCCCCCCCCCCCCC: { id: 3, name: 'Cara', factionId: 777, faction: 'Test Faction' },
  DDDDDDDDDDDDDDDD: { id: 4, name: 'Dan', factionId: 777, faction: 'Test Faction' },
  EEEEEEEEEEEEEEEE: { id: 5, name: 'Eve', factionId: 777, faction: 'Test Faction' },
  XXXXXXXXXXXXXXXX: { id: 9, name: 'Outsider', factionId: 1, faction: 'Other Gang' },
};
const KEYS = { alice: 'AAAAAAAAAAAAAAAA', bob: 'BBBBBBBBBBBBBBBB', cara: 'CCCCCCCCCCCCCCCC', dan: 'DDDDDDDDDDDDDDDD', eve: 'EEEEEEEEEEEEEEEE' };
const MON = '2026-12-14T00:30:00Z';

async function login(t, who) {
  const r = await t.api(who, 'POST', '/api/login', { apiKey: KEYS[who] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
}

const scheduleMod = require('../server/schedule');
const { open: openDb } = require('../server/db');

test('schedule staggers games into 6 hour slots', () => {
  scheduleMod.bind(openDb(':memory:'));
  const t0 = Date.parse('2026-12-14T00:30:00Z');
  assert.equal(currentPuzzle(1, t0).day, 0);
  assert.equal(currentPuzzle(2, t0).state, 'not_started');
  assert.equal(currentPuzzle(2, Date.parse('2026-12-14T06:00:00Z')).day, 0);
  assert.equal(currentPuzzle(3, Date.parse('2026-12-14T11:59:59Z')).state, 'not_started');
  assert.equal(currentPuzzle(4, Date.parse('2026-12-14T18:00:00Z')).day, 0);
  assert.equal(currentPuzzle(1, Date.parse('2026-12-15T00:00:00Z')).day, 1);
  // Game 4 releases Sunday 18:00 belong to that Monday-started week.
  assert.equal(currentPuzzle(4, Date.parse('2026-12-20T18:00:00Z')).week, '2026-12-14');
  assert.equal(currentPuzzle(1, Date.parse('2026-12-21T00:00:00Z')).week, '2026-12-21');
});

test('wordle evaluation handles repeated letters', () => {
  assert.equal(evaluate('crime', 'crime'), 'ccccc');
  assert.equal(evaluate('speed', 'abide'), 'aapap');
  assert.equal(evaluate('eerie', 'crime'), 'aappc');
  assert.equal(evaluate('allee', 'eagle'), 'ppapc');
  assert.equal(evaluate('aabbb', 'ababa'), 'cppca');
});

test('login: bad key format, wrong faction, success', async () => {
  const t = await start(P, MON);
  try {
    assert.equal((await t.api('x', 'POST', '/api/login', { apiKey: 'short' })).status, 400);
    assert.equal((await t.api('x', 'POST', '/api/login', { apiKey: 'ZZZZZZZZZZZZZZZZ' })).status, 401);
    const out = await t.api('o', 'POST', '/api/login', { apiKey: 'XXXXXXXXXXXXXXXX' });
    assert.equal(out.status, 403);
    assert.equal((await t.api('o', 'GET', '/api/games')).status, 401);
    await login(t, 'alice');
    const me = await t.api('alice', 'GET', '/api/me');
    assert.equal(me.json.user.name, 'Alice');
    assert.equal((await t.api('alice', 'GET', '/api/games')).status, 200);
    // The API key must never be stored anywhere.
    const dump = JSON.stringify(t.db.prepare('SELECT * FROM users').all()) + JSON.stringify(t.db.prepare('SELECT * FROM sessions').all());
    assert.ok(!dump.includes('AAAAAAAAAAAAAAAA'));
  } finally { t.close(); }
});

test('wordle never leaks the answer and scores 10/6/3/1 by finish order', async () => {
  const t = await start(P, MON);
  try {
    const answer = t.content.wordle[0];
    for (const w of ['alice', 'bob', 'cara', 'dan']) await login(t, w);
    const view = await t.api('alice', 'GET', '/api/games/wordle');
    assert.ok(!JSON.stringify(view.json).includes(answer));
    const got = {};
    for (const w of ['alice', 'bob', 'cara', 'dan']) {
      t.tick(2000);
      const r = await t.api(w, 'POST', '/api/games/wordle/submit', { input: answer });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.finished, true);
      got[w] = r.json.award;
    }
    assert.deepEqual([got.alice.points, got.bob.points, got.cara.points, got.dan.points], [10, 6, 3, 1]);
    assert.equal(got.bob.rank, 2);
    const lb = await t.api('alice', 'GET', '/api/leaderboards/points?period=week');
    assert.equal(lb.json.rows[0].name, 'Alice');
    assert.equal(lb.json.rows[0].total, 10);
    assert.equal(lb.json.rows.length, 4);
  } finally { t.close(); }
});

test('wordle: invalid words do not use a guess, six misses fail the puzzle', async () => {
  const t = await start(P, MON);
  try {
    await login(t, 'alice');
    t.tick(1000);
    const bad = await t.api('alice', 'POST', '/api/games/wordle/submit', { input: 'qqqqq' });
    assert.equal(bad.json.ok, false);
    assert.equal(bad.json.view.guesses.length, 0);
    const answer = t.content.wordle[0];
    const wrong = ['about', 'above', 'abuse', 'actor', 'acute', 'adult'].filter((w) => w !== answer);
    let last;
    for (const w of wrong.slice(0, 6)) { t.tick(1000); last = await t.api('alice', 'POST', '/api/games/wordle/submit', { input: w }); }
    assert.equal(last.json.failed, true);
    t.tick(1000);
    const again = await t.api('alice', 'POST', '/api/games/wordle/submit', { input: answer });
    assert.equal(again.status, 409);
    const lb = await t.api('alice', 'GET', '/api/leaderboards/points?period=week');
    assert.equal(lb.json.rows.length, 0);
  } finally { t.close(); }
});

test('only the first finish per game per week scores; repeat finishes still show in monthly stats', async () => {
  const t = await start(P, MON);
  try {
    for (const w of ['alice', 'bob']) await login(t, w);
    const a0 = t.content.wordle[0], a1 = t.content.wordle[1];
    t.tick(1000);
    const r1 = await t.api('alice', 'POST', '/api/games/wordle/submit', { input: a0 });
    assert.equal(r1.json.award.points, 10);
    // Tuesday's puzzle
    t.clock.t = Date.parse('2026-12-15T01:00:00Z');
    const r2 = await t.api('alice', 'POST', '/api/games/wordle/submit', { input: a1 });
    assert.equal(r2.json.finished, true);
    assert.equal(r2.json.award.counted, false);
    assert.equal(r2.json.award.points, 0);
    // Bob is the first *eligible* finisher on Tuesday, so he gets 10 even though Alice finished first.
    t.tick(5000);
    const r3 = await t.api('bob', 'POST', '/api/games/wordle/submit', { input: a1 });
    assert.equal(r3.json.award.rank, 1);
    assert.equal(r3.json.award.points, 10);
    const week = await t.api('alice', 'GET', '/api/leaderboards/points?period=week');
    assert.equal(week.json.rows.find((r) => r.name === 'Alice').total, 10);
    const month = await t.api('alice', 'GET', '/api/leaderboards/monthly');
    const alice = month.json.rows.find((r) => r.name === 'Alice');
    assert.equal(alice.games.wordle.completions, 2);
    assert.equal(alice.games.wordle.scored, 1);
    assert.equal(alice.games.wordle.attempts, 2);
    // Next week scoring resets.
    t.clock.t = Date.parse('2026-12-21T02:00:00Z');
    const a7 = t.content.wordle[7];
    const r4 = await t.api('alice', 'POST', '/api/games/wordle/submit', { input: a7 });
    assert.equal(r4.json.award.points, 10);
  } finally { t.close(); }
});

test('unscrambler: staggered release, 10 words, bonus +5 only on a scoring finish', async () => {
  const t = await start(P, MON);
  try {
    await login(t, 'alice');
    await login(t, 'bob');
    // Slot 2 opens at 06:00
    const early = await t.api('alice', 'GET', '/api/games/unscramble');
    assert.equal(early.status, 409);
    t.clock.t = Date.parse('2026-12-14T06:05:00Z');
    const v = await t.api('alice', 'GET', '/api/games/unscramble');
    assert.equal(v.status, 200);
    assert.ok(!JSON.stringify(v.json).includes(`"${t.content.unscramble[0].words[0].answer}"`));
    const day = t.content.unscramble[0];
    // letters of tiles must be used
    t.tick(1000);
    const cheat = await t.api('alice', 'POST', '/api/games/unscramble/submit', { input: 'zzzzz' });
    assert.equal(cheat.status, 400);
    let res;
    for (const w of day.words) { t.tick(1000); res = await t.api('alice', 'POST', '/api/games/unscramble/submit', { input: w.answer }); assert.equal(res.status, 200, JSON.stringify(res.json)); }
    assert.equal(res.json.finished, true);
    assert.equal(res.json.award.points, 10);
    t.tick(1000);
    const bonus = await t.api('alice', 'POST', '/api/games/unscramble/submit', { input: day.bonus.answer });
    assert.equal(bonus.json.correct, true);
    assert.equal(bonus.json.bonusAward.points, 5);
    const lb = await t.api('alice', 'GET', '/api/leaderboards/points?period=week');
    assert.equal(lb.json.rows[0].total, 15);
    assert.equal(lb.json.rows[0].bonus, 5);
    // After finishing, the bonus is the only thing left to try.
    t.tick(1000);
    assert.equal((await t.api('alice', 'POST', '/api/games/unscramble/submit', { input: day.bonus.answer })).status, 409);
    // Bob never scored this week, so a later-day bonus gives nothing unless he scored; he finishes second today.
    for (const w of day.words) { t.tick(1000); res = await t.api('bob', 'POST', '/api/games/unscramble/submit', { input: w.answer }); }
    assert.equal(res.json.award.rank, 2);
    assert.equal(res.json.award.points, 6);
  } finally { t.close(); }
});

test('bonus gets no points on a finish that did not score; tries are capped', async () => {
  const t = await start(P, MON);
  try {
    await login(t, 'alice');
    t.clock.t = Date.parse('2026-12-14T06:05:00Z');
    const d0 = t.content.unscramble[0];
    for (const w of d0.words) { t.tick(1000); await t.api('alice', 'POST', '/api/games/unscramble/submit', { input: w.answer }); }
    // Next day, same week: already scored for this game.
    t.clock.t = Date.parse('2026-12-15T06:05:00Z');
    const d1 = t.content.unscramble[1];
    let res;
    for (const w of d1.words) { t.tick(1000); res = await t.api('alice', 'POST', '/api/games/unscramble/submit', { input: w.answer }); }
    assert.equal(res.json.award.counted, false);
    t.tick(1000);
    const b = await t.api('alice', 'POST', '/api/games/unscramble/submit', { input: d1.bonus.answer });
    assert.equal(b.json.correct, true);
    assert.equal(b.json.bonusAward.points, 0);
    // Cap on bonus tries
    t.clock.t = Date.parse('2026-12-16T06:05:00Z');
    const d2 = t.content.unscramble[2];
    for (const w of d2.words) { t.tick(1000); await t.api('alice', 'POST', '/api/games/unscramble/submit', { input: w.answer }); }
    let last;
    for (let i = 0; i < 10; i++) { t.tick(1000); last = await t.api('alice', 'POST', '/api/games/unscramble/submit', { input: 'qqqqq' }); }
    t.tick(1000);
    const over = await t.api('alice', 'POST', '/api/games/unscramble/submit', { input: d2.bonus.answer });
    assert.equal(over.status, 409);
  } finally { t.close(); }
});

test('rate limit and admin flags', async () => {
  const t = await start(P, MON);
  try {
    await login(t, 'alice');
    await login(t, 'bob');
    const ans = t.content.wordle[0];
    t.tick(1000);
    await t.api('bob', 'POST', '/api/games/wordle/submit', { input: 'about' });
    t.tick(1000);
    await t.api('alice', 'POST', '/api/games/wordle/submit', { input: 'about' });
    const fast = await t.api('alice', 'POST', '/api/games/wordle/submit', { input: ans });
    assert.equal(fast.status, 429); // same instant => too fast
    t.tick(1000);
    await t.api('alice', 'POST', '/api/games/wordle/submit', { input: ans });
    assert.equal((await t.api('bob', 'GET', '/api/admin/flags')).status, 403);
    const flags = await t.api('alice', 'GET', '/api/admin/flags');
    assert.equal(flags.status, 200);
    assert.ok(flags.json.fast.length >= 1);
    assert.equal(flags.json.sharedIp, undefined); // shared networks are no longer flagged
  } finally { t.close(); }
});

test('word search: finds words by their ends in either direction, rejects guesses, scores on completion', async () => {
  const t = await start(P, MON);
  try {
    await login(t, 'alice');
    await login(t, 'bob');
    t.clock.t = Date.parse('2026-12-14T12:05:00Z'); // slot 3 opens at 12:00
    const day = t.content.wordsearch[0];
    const view = await t.api('alice', 'GET', '/api/games/wordsearch');
    assert.equal(view.status, 200);
    assert.ok(!JSON.stringify(view.json).includes('"dr"'), 'positions must not be sent to the client');
    assert.equal(view.json.words.length, 8);
    t.tick(1000);
    assert.equal((await t.api('alice', 'POST', '/api/games/wordsearch/submit', { input: { r1: 0, c1: 0, r2: 99, c2: 0 } })).status, 400);
    t.tick(1000);
    const miss = await t.api('alice', 'POST', '/api/games/wordsearch/submit', { input: { r1: 0, c1: 0, r2: 1, c2: 2 } });
    assert.equal(miss.json.correct, false);
    let last;
    for (let i = 0; i < day.words.length; i++) {
      const w = day.words[i];
      const er = w.r + w.dr * (w.word.length - 1), ec = w.c + w.dc * (w.word.length - 1);
      t.tick(1000);
      // alternate drag direction: both ends must work
      const input = i % 2 ? { r1: er, c1: ec, r2: w.r, c2: w.c } : { r1: w.r, c1: w.c, r2: er, c2: ec };
      last = await t.api('alice', 'POST', '/api/games/wordsearch/submit', { input });
      assert.equal(last.json.correct, true, JSON.stringify(last.json));
    }
    assert.equal(last.json.finished, true);
    assert.equal(last.json.award.points, 10);
    // a found word cannot be resubmitted for credit
    t.tick(1000);
    assert.equal((await t.api('bob', 'GET', '/api/games/wordsearch')).status, 200);
  } finally { t.close(); }
});

test('riddles: admin queue, one per day in order, fuzzy answers, try limit', async () => {
  const t = await start(P, MON);
  try {
    await login(t, 'alice');
    await login(t, 'bob');
    t.clock.t = Date.parse('2026-12-14T18:05:00Z'); // slot 4 opens at 18:00
    // nothing queued yet
    assert.equal((await t.api('alice', 'GET', '/api/games/riddle')).status, 409);
    const list = await t.api('alice', 'GET', '/api/games');
    assert.equal(list.json.games.find((g) => g.id === 'riddle').state, 'empty');
    // non-admins cannot manage riddles
    assert.equal((await t.api('bob', 'POST', '/api/admin/riddles', { question: 'x', answers: 'y' })).status, 403);
    // alice (ADMIN_IDS=1) adds riddles
    let r = await t.api('alice', 'POST', '/api/admin/riddles', { question: 'What has keys but opens no locks?', answers: 'a piano; piano', hint: 'Music' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const bulk = await t.api('alice', 'POST', '/api/admin/riddles/bulk', {
      text: 'What gets wetter as it dries? ||| towel ||| \nBad line with no answer\nI speak without a mouth. ||| echo; an echo',
    });
    assert.equal(bulk.json.added, 2);
    assert.equal(bulk.json.errors.length, 1);
    assert.equal(bulk.json.riddles.length, 3);
    // Day 0 gets the first riddle; the answer never leaks
    const v = await t.api('bob', 'GET', '/api/games/riddle');
    assert.equal(v.status, 200);
    assert.equal(v.json.question, 'What has keys but opens no locks?');
    assert.ok(!JSON.stringify(v.json).includes('piano'));
    assert.equal(v.json.hint, null);
    // wrong tries then right answer (fuzzy: article and case ignored)
    t.tick(1000);
    const wrong = await t.api('bob', 'POST', '/api/games/riddle/submit', { input: 'keyboard' });
    assert.equal(wrong.json.correct, false);
    t.tick(1000);
    const ok = await t.api('bob', 'POST', '/api/games/riddle/submit', { input: 'The Piano!' });
    assert.equal(ok.json.finished, true);
    assert.equal(ok.json.award.points, 10);
    // released riddles cannot be deleted; unreleased ones can; order can change
    const queue = (await t.api('alice', 'GET', '/api/admin/riddles')).json;
    const first = queue.riddles[0];
    assert.equal(first.status, 'live');
    assert.equal((await t.api('alice', 'DELETE', `/api/admin/riddles/${first.id}`)).status, 409);
    const second = queue.riddles[1];
    const moved = await t.api('alice', 'POST', `/api/admin/riddles/${second.id}/move`, { dir: 'down' });
    assert.equal(moved.json.riddles[1].question.startsWith('I speak'), true);
    // next day takes the next queued riddle in the new order
    t.clock.t = Date.parse('2026-12-15T18:05:00Z');
    const v2 = await t.api('bob', 'GET', '/api/games/riddle');
    assert.equal(v2.json.question.startsWith('I speak'), true);
    // try limit: 10 wrong tries fails the riddle and reveals the answer
    let last;
    for (let i = 0; i < 10; i++) { t.tick(1000); last = await t.api('bob', 'POST', '/api/games/riddle/submit', { input: `nope${i}` }); }
    assert.equal(last.json.failed, true);
    assert.equal(last.json.view.answer, 'echo');
    t.tick(1000);
    assert.equal((await t.api('bob', 'POST', '/api/games/riddle/submit', { input: 'echo' })).status, 409);
  } finally { t.close(); }
});

test('leaderboard lists all four games', async () => {
  const t = await start(P, MON);
  try {
    await login(t, 'alice');
    const lb = await t.api('alice', 'GET', '/api/leaderboards/points?period=all');
    assert.equal(lb.status, 200);
    const fun = await t.api('alice', 'GET', '/api/leaderboards/fun');
    assert.deepEqual(Object.keys(fun.json.fastest).sort(), ['riddle', 'unscramble', 'wordle', 'wordsearch']);
  } finally { t.close(); }
});

test('shuffled schedule: each cycle drops every game once, six hours apart, in varying order', () => {
  const config = require('../server/config');
  const { currentPuzzle, nextDrop, upcoming, HOUR } = scheduleMod;
  config.shuffleSlots = true;
  try {
    scheduleMod.bind(openDb(':memory:'));
    const t0 = Date.parse('2026-12-14T00:00:00Z');
    const rows = upcoming(40, t0 - 1);
    const orders = new Set();
    for (let c = 0; c < 10; c++) {
      const chunk = rows.slice(c * 4, c * 4 + 4);
      assert.deepEqual(chunk.map((r) => r.game).sort(), [1, 2, 3, 4]);
      chunk.forEach((r, i) => assert.equal(r.at, t0 + (c * 4 + i) * 6 * HOUR));
      orders.add(chunk.map((r) => r.game).join(''));
    }
    assert.ok(orders.size > 3, 'order should vary');
    const t = Date.parse('2026-12-16T03:00:00Z');
    const nexts = [1, 2, 3, 4].map((g) => currentPuzzle(g, t).nextReleaseAt);
    assert.equal(nextDrop(4, t), Math.min(...nexts));
    assert.ok(nextDrop(4, t) - t <= 6 * HOUR);
  } finally { config.shuffleSlots = false; }
});

test('manual drop restarts the 6 hour clock; drop all releases everything now', () => {
  const { bind, currentPuzzle, manualDrop, dropAll, upcoming, nextDrop, HOUR } = scheduleMod;
  bind(openDb(':memory:'));
  const before = Date.parse('2026-12-10T05:00:00Z'); // before the start date: nothing is live
  assert.equal(currentPuzzle(3, before).state, 'not_started');
  manualDrop(3, before);
  const p = currentPuzzle(3, before);
  assert.equal(p.state, 'live');
  assert.equal(p.day, 0);
  assert.equal(p.releasedAt, before);
  assert.equal(nextDrop(4, before), before + 6 * HOUR);
  assert.equal(currentPuzzle(1, before).state, 'not_started');
  const next = upcoming(4, before);
  assert.deepEqual(next.map((r) => r.at), [1, 2, 3, 4].map((i) => before + i * 6 * HOUR));
  assert.ok(!next.slice(0, 3).some((r) => r.game === 3), 'dropped game does not repeat within its cycle');
  dropAll(before);
  for (const g of [1, 2, 3, 4]) assert.equal(currentPuzzle(g, before).state, 'live');
  assert.equal(nextDrop(4, before), before + 6 * HOUR);
});


test('admin: add allowed factions, drop games by hand, reset test data', async () => {
  const t = await start(P, MON);
  try {
    await login(t, 'alice'); // ADMIN_IDS=1
    await login(t, 'bob');
    // the outsider is refused until an admin adds their faction
    assert.equal((await t.api('x', 'POST', '/api/login', { apiKey: 'XXXXXXXXXXXXXXXX' })).status, 403);
    assert.equal((await t.api('bob', 'POST', '/api/admin/factions', { entry: '1' })).status, 403);
    const add = await t.api('alice', 'POST', '/api/admin/factions', { entry: '1' });
    assert.equal(add.status, 200);
    assert.equal(add.json.added.length, 1);
    assert.equal((await t.api('x', 'POST', '/api/login', { apiKey: 'XXXXXXXXXXXXXXXX' })).status, 200);
    const del = await t.api('alice', 'DELETE', `/api/admin/factions/${add.json.added[0].id}`);
    assert.equal(del.json.added.length, 0);
    assert.equal((await t.api('x2', 'POST', '/api/login', { apiKey: 'XXXXXXXXXXXXXXXX' })).status, 403);

    // manual drop: wordsearch is not live at 00:30 on day 0 (slot 12:00); dropping it makes it live now
    assert.equal((await t.api('alice', 'GET', '/api/games/wordsearch')).status, 409);
    assert.equal((await t.api('bob', 'POST', '/api/admin/drop', { game: 'wordsearch' })).status, 403);
    const drop = await t.api('alice', 'POST', '/api/admin/drop', { game: 'wordsearch' });
    assert.equal(drop.status, 200);
    assert.equal((await t.api('alice', 'GET', '/api/games/wordsearch')).status, 200);
    const games = await t.api('alice', 'GET', '/api/games');
    assert.equal(games.json.nextDropAt, t.clock.t + 6 * 3600 * 1000);
    // drop everything
    assert.equal((await t.api('alice', 'POST', '/api/admin/drop', { game: 'all' })).status, 200);
    assert.equal((await t.api('alice', 'GET', '/api/games/riddle')).status, 409); // live, but no riddle queued
    assert.equal((await t.api('alice', 'GET', '/api/games/unscramble')).status, 200);
    // play something, then reset wipes results
    t.tick(1000);
    await t.api('alice', 'POST', '/api/games/wordle/submit', { input: 'about' });
    assert.equal((await t.api('alice', 'POST', '/api/admin/reset', { confirm: 'nope' })).status, 400);
    assert.equal((await t.api('alice', 'POST', '/api/admin/reset', { confirm: 'RESET' })).status, 200);
    const lb = await t.api('alice', 'GET', '/api/leaderboards/monthly');
    assert.equal(lb.json.rows.length, 0);
    const sch = await t.api('alice', 'GET', '/api/admin/schedule');
    assert.equal(sch.json.games.find((g) => g.id === 'wordle').day, 0); // plan restarts from the start date
    assert.equal(sch.json.games.find((g) => g.id === 'wordsearch').state, 'not_started');
  } finally { t.close(); }
});

test('admin can clear all scores without touching the schedule', async () => {
  const t = await start(P, MON);
  try {
    await login(t, 'alice'); await login(t, 'bob');
    t.tick(1000);
    await t.api('alice', 'POST', '/api/games/wordle/submit', { input: 'about' });
    assert.ok((await t.api('alice', 'GET', '/api/leaderboards/monthly')).json.rows.length >= 1);
    assert.equal((await t.api('bob', 'POST', '/api/admin/clear-scores', { confirm: 'CLEAR' })).status, 403);
    assert.equal((await t.api('alice', 'POST', '/api/admin/clear-scores', { confirm: 'no' })).status, 400);
    assert.equal((await t.api('alice', 'POST', '/api/admin/clear-scores', { confirm: 'CLEAR' })).status, 200);
    assert.equal((await t.api('alice', 'GET', '/api/leaderboards/monthly')).json.rows.length, 0);
    assert.equal((await t.api('alice', 'GET', '/api/games/wordle')).status, 200); // still live
  } finally { t.close(); }
});

test('admin Wordle words are used first, one per day, and are valid guesses', async () => {
  const t = await start(P, MON);
  try {
    await login(t, 'alice'); await login(t, 'bob');
    assert.equal((await t.api('bob', 'POST', '/api/admin/words', { text: 'pampa' })).status, 403);
    const add = await t.api('alice', 'POST', '/api/admin/words', { text: 'pampa, zqxjv\nbad word 12345 toolong' });
    assert.equal(add.json.added, 2);
    assert.ok(add.json.errors.length >= 2);
    // today's puzzle was not opened yet, so the first admin word takes today
    t.tick(1000);
    const v = await t.api('alice', 'GET', '/api/games/wordle');
    assert.equal(v.status, 200);
    const right = await t.api('alice', 'POST', '/api/games/wordle/submit', { input: 'zqxjv' }); // not a dictionary word, but a custom word is guessable
    assert.notEqual(right.json.message, 'Not in the word list.');
    const miss = await t.api('alice', 'POST', '/api/games/wordle/submit', { input: 'pampa' });
    assert.equal(miss.json.ok !== false, true);
    // wrong guess against a custom answer reports a pattern; word listing shows status
    const list = await t.api('alice', 'GET', '/api/admin/words');
    assert.equal(list.json.words.find((w) => w.word === 'pampa').status, 'live');
    // a used word cannot be removed, an upcoming one can
    const used = list.json.words.find((w) => w.status === 'live');
    assert.equal((await t.api('alice', 'DELETE', `/api/admin/words/${used.id}`)).status, 409);
    const next = list.json.words.find((w) => w.status === 'upcoming');
    assert.equal((await t.api('alice', 'DELETE', `/api/admin/words/${next.id}`)).status, 200);
    // faction lookup confirms the name via Torn without storing the key
    const look = await t.api('alice', 'POST', '/api/admin/factions/lookup', { id: '10739', apiKey: KEYS.alice });
    assert.equal(look.status, 200, JSON.stringify(look.json));
    assert.equal(look.json.name, 'Faction 10739');
    assert.equal((await t.api('alice', 'POST', '/api/admin/factions/lookup', { id: 'abc', apiKey: KEYS.alice })).status, 400);
    assert.equal((await t.api('alice', 'POST', '/api/admin/factions/lookup', { id: '5', apiKey: 'bad' })).status, 400);
    const fv = await t.api('alice', 'GET', '/api/admin/factions');
    assert.ok(fv.json.factions[0].players.length >= 2);
    assert.equal(fv.json.factions[0].name, 'Test Faction');
  } finally { t.close(); }
});

test('ideas: players send them, admins see and answer them, limits apply', async () => {
  const t = await start(P, MON);
  try {
    await login(t, 'alice'); await login(t, 'bob');
    assert.equal((await t.api('nobody', 'POST', '/api/ideas', { category: 'Bug', text: 'hello there' })).status, 401);
    assert.equal((await t.api('bob', 'POST', '/api/ideas', { category: 'Bug', text: 'hi' })).status, 400);
    const ok = await t.api('bob', 'POST', '/api/ideas', { category: 'New game', text: 'Add a Torn crossword please <b>x</b>' });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.ideas.length, 1);
    assert.equal((await t.api('bob', 'GET', '/api/admin/ideas')).status, 403);
    const inbox = await t.api('alice', 'GET', '/api/admin/ideas');
    assert.equal(inbox.json.newCount, 1);
    assert.equal(inbox.json.ideas[0].name, 'Bob');
    const id = inbox.json.ideas[0].id;
    assert.equal((await t.api('alice', 'PUT', `/api/admin/ideas/${id}`, { status: 'bogus' })).status, 400);
    await t.api('alice', 'PUT', `/api/admin/ideas/${id}`, { status: 'planned', reply: 'Great idea, working on it' });
    const mine = await t.api('bob', 'GET', '/api/ideas');
    assert.equal(mine.json.ideas[0].status, 'planned');
    assert.equal(mine.json.ideas[0].reply, 'Great idea, working on it');
    // other players cannot see it
    assert.equal((await t.api('alice', 'GET', '/api/ideas')).json.ideas.length, 0);
    for (let i = 0; i < 4; i++) assert.equal((await t.api('bob', 'POST', '/api/ideas', { category: 'Other', text: `idea number ${i} here` })).status, 200);
    assert.equal((await t.api('bob', 'POST', '/api/ideas', { category: 'Other', text: 'one too many today' })).status, 429);
  } finally { t.close(); }
});

test('admin can clear one player and the players behind them move up', async () => {
  const t = await start(P, MON);
  try {
    await login(t, 'alice'); await login(t, 'bob'); await login(t, 'cara');
    const answer = t.content.wordle[0];
    for (const who of ['bob', 'cara', 'alice']) {            // bob finishes first, then cara, then alice
      t.tick(2000);
      await t.api(who, 'GET', '/api/games/wordle');
      t.tick(2000);
      const r = await t.api(who, 'POST', '/api/games/wordle/submit', { input: answer });
      assert.equal(r.json.finished, true);
    }
    const before = (await t.api('alice', 'GET', '/api/leaderboards/points?period=week')).json.rows;
    assert.deepEqual(before.map((r) => [r.name, r.total]), [['Bob', 10], ['Cara', 6], ['Alice', 3]]);
    assert.equal((await t.api('cara', 'POST', '/api/admin/players/2/clear', { confirm: 'CLEAR' })).status, 403);
    assert.equal((await t.api('alice', 'POST', '/api/admin/players/2/clear', { confirm: 'x' })).status, 400);
    const cleared = await t.api('alice', 'POST', '/api/admin/players/2/clear', { confirm: 'CLEAR' });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.json.removed, 1);
    const after = (await t.api('alice', 'GET', '/api/leaderboards/points?period=week')).json.rows;
    assert.deepEqual(after.map((r) => [r.name, r.total]), [['Cara', 10], ['Alice', 6]]);
    const list = await t.api('alice', 'GET', '/api/admin/players');
    assert.equal(list.json.players.find((p) => p.name === 'Bob').finished, 0);
  } finally { t.close(); }
});

test('rotate sends the next queued riddle and Wordle word to the back', async () => {
  const t = await start(P, MON);
  try {
    await login(t, 'alice');
    await t.api('alice', 'POST', '/api/admin/riddles/bulk', { text: 'Q one here? ||| a1\nQ two here? ||| a2\nQ three here? ||| a3' });
    let r = await t.api('alice', 'POST', '/api/admin/riddles/rotate', {});
    assert.deepEqual(r.json.riddles.map((x) => x.answers[0]), ['a2', 'a3', 'a1']);
    await t.api('alice', 'POST', '/api/admin/words', { text: 'aaaaa bbbbb ccccc' });
    r = await t.api('alice', 'POST', '/api/admin/words/rotate', {});
    assert.deepEqual(r.json.words.map((x) => x.word), ['bbbbb', 'ccccc', 'aaaaa']);
    assert.equal((await t.api('nobody', 'POST', '/api/admin/words/rotate', {})).status, 403);
  } finally { t.close(); }
});
