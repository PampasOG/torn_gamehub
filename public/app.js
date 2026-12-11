'use strict';
// Plain JS single page app. All dynamic text goes through textContent (h() helper) so names can never inject HTML.
const app = document.getElementById('app');
const topEl = document.getElementById('top');
let me = null;
let skew = 0; // server time minus local time
let timers = [];
let cleanups = [];

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

async function api(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  let data = {};
  try { data = await res.json(); } catch (e) { /* empty */ }
  if (res.status === 401 && me) { me = null; route(); }
  if (!res.ok) { const e = new Error(data.error || 'Request failed'); e.status = res.status; throw e; }
  return data;
}

const now = () => Date.now() + skew;
const pad = (n) => String(n).padStart(2, '0');
function tct(ms) { const d = new Date(ms); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} TCT`; }
function local(ms) { return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
function countdown(el, target, onZero) {
  const tick = () => {
    const s = Math.max(0, Math.floor((target - now()) / 1000));
    el.textContent = `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
    if (s === 0 && onZero) { onZero(); onZero = null; }
  };
  tick();
  timers.push(setInterval(tick, 1000));
}
function listen(target, type, fn) { target.addEventListener(type, fn); cleanups.push(() => target.removeEventListener(type, fn)); }

const SVGNS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  kids.forEach((k) => el.append(k));
  return el;
}
function logo() {
  // Red arrow plus the two white wedges that complete the X in The Next Level logo.
  return svg('svg', { viewBox: '30 130 610 590', 'aria-hidden': 'true' },
    svg('path', { d: 'M150 150 L305 150 L448 400 L270 690 L105 700 L270 465 L50 470 L50 345 L265 345 Z', fill: '#e8231c' }),
    svg('path', { d: 'M455 155 L620 155 L480 390 L400 255 Z', fill: '#f4efec' }),
    svg('path', { d: 'M470 430 L615 665 L440 675 L385 570 Z', fill: '#f4efec' }));
}
function anvil() {
  return svg('svg', { class: 'anvil', viewBox: '0 0 120 70', 'aria-hidden': 'true' },
    svg('path', { d: 'M10 14 H84 Q100 14 112 8 Q108 28 88 32 H78 L72 44 H88 V56 H32 V44 H48 L42 32 H34 Q14 30 10 14 Z', fill: '#2b2424', stroke: '#e02a22', 'stroke-width': '3', 'stroke-linejoin': 'round' }),
    svg('path', { d: 'M20 18 H80', stroke: '#ff8a3d', 'stroke-width': '2', opacity: '.8' }));
}

function header() {
  const hash = location.hash || '#/';
  const link = (href, label) => h('a', { href, class: hash === href || (href !== '#/' && hash.startsWith(href)) ? 'on' : '' }, label);
  topEl.replaceChildren(...[
    h('a', { class: 'brand', href: '#/' }, logo(), h('span', {}, h('span', { class: 't1' }, 'The Next Level'), h('span', { class: 't2' }, 'Games'))),
    me ? h('nav', {}, link('#/', 'Games'), link('#/leaders', 'Leaderboards'), link('#/ideas', 'Ideas'), link('#/novelty', 'Degen Center'), me.isAdmin ? link('#/admin', 'Admin') : null) : h('nav'),
    me ? h('span', { class: 'who' }, `${me.name} [${me.id}]`) : null,
    me ? h('button', { class: 'ghost', onclick: async () => { forgetKey(); await api('/api/logout', {}); me = null; route(); } }, 'Log out') : null,
  ].filter(Boolean));
}

// ---------- login ----------
const KEY_STORE = 'tg_saved_key';
function savedKey() { try { return localStorage.getItem(KEY_STORE) || ''; } catch (e) { return ''; } }
function saveKey(k) { try { localStorage.setItem(KEY_STORE, k); } catch (e) { /* storage blocked */ } }
function forgetKey() { try { localStorage.removeItem(KEY_STORE); } catch (e) { /* ignore */ } }

function disclosure() {
  const rows = [
    ['Data storage', 'Persistent. Your Torn name, player ID, faction and game results are kept on our server for the leaderboards. Submissions are logged with a one-way hash of your IP address for anti-cheat. Ask an admin if you want your data removed.'],
    ['Data sharing', 'Faction. Your name and scores show on the leaderboards to other logged-in players. Admins can review submission logs for anti-cheat. Nothing is shared outside the hub.'],
    ['Purpose of use', 'Public amusement. Faction puzzle games and leaderboards, plus spotting cheating.'],
    ['Key storage and sharing', 'Not stored on our server and not shared. Your key is sent to Torn to read your name and faction and, only the first time anyone logs in, the public item list (so weapon pictures can be shown). If you tick "Remember me" it is kept only in this browser so you do not have to log in again, and you can clear it any time with Log out.'],
    ['Key access level', 'Public. A Public Only key is enough.'],
  ];
  return h('div', { class: 'panel tos' }, h('h3', {}, 'How your API key is used'),
    h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, rows.map(([a, b]) => h('tr', {}, h('th', {}, a), h('td', {}, b)))))));
}

function renderLogin(opts) {
  const err = h('p', { class: 'err' }, (opts && opts.error) || '');
  const input = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Your 16 character Torn API key', maxlength: '16', spellcheck: 'false' });
  const remember = h('input', { type: 'checkbox', id: 'rem', checked: '' });
  remember.checked = true;
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      try {
        const key = input.value.trim();
        await api('/api/login', { apiKey: key });
        if (remember.checked) saveKey(key); else forgetKey();
        input.value = '';
        await boot(true);
      } catch (ex) { err.textContent = ex.message; }
    },
  }, input, h('label', { class: 'check', for: 'rem' }, remember, ' Remember me on this device (key stays in this browser only)'),
  h('div', { class: 'row' }, h('button', { type: 'submit' }, 'Log in')), err);
  app.replaceChildren(h('div', { class: 'panel hero' }, anvil(),
    h('h1', {}, 'Next Level ', h('span', { class: 'r' }, 'Games')),
    h('p', {}, 'Daily Torn puzzles with a faction leaderboard. Log in with a Torn API key so we know who you are.'),
    form,
    h('p', { class: 'muted small' }, 'Create a key at torn.com → Preferences → API Keys. A Public Only key is enough. You can delete the key in Torn whenever you like.')),
  disclosure());
}

// ---------- home ----------
async function renderHome() {
  const { games, serverTime, nextDropAt } = await api('/api/games');
  skew = serverTime - Date.now();
  const ordered = [...games].sort((x, y) => (y.releasedAt || 0) - (x.releasedAt || 0)); // newest drop first
  const cards = ordered.map((g) => {
    const live = g.state === 'live';
    const p = g.play;
    const fresh = live && g.releasedAt && now() - g.releasedAt < 6 * 3600 * 1000;
    let status = null;
    if (g.stub) status = h('span', { class: 'badge' }, 'Coming soon');
    else if (g.state === 'empty') status = h('span', { class: 'badge warn' }, 'Not added yet');
    else if (g.state === 'not_started') status = h('span', { class: 'badge' }, 'Not dropped yet');
    else if (p && p.solved) status = h('span', { class: 'badge done' }, p.counted ? `Done: #${p.rank}, +${p.points + p.bonusPoints} pts` : 'Done (no points this week)');
    else if (p && p.failed) status = h('span', { class: 'badge fail' }, 'Failed');
    else if (p) status = h('span', { class: 'badge live' }, 'In progress');
    else status = h('span', { class: 'badge live' }, fresh ? 'New drop' : 'Live now');
    return h(live ? 'a' : 'div', { class: `card${g.stub ? ' stub' : ''}${g.state === 'not_started' ? ' idle' : ''}`, href: live ? `#/play/${g.id}` : null },
      h('div', { class: 'row' }, h('h3', {}, g.name), status),
      h('div', { class: 'muted' }, g.blurb),
      g.releasedAt ? h('div', { class: 'small' }, `Dropped ${tct(g.releasedAt)} (${local(g.releasedAt)} your time)`) : null,
      g.weekAlreadyScored && live ? h('div', { class: 'small' }, 'You already scored in this game this week. Replays still count towards the monthly board.') : null);
  });
  const t = h('b');
  const banner = h('div', { class: 'panel drop' }, h('span', { class: 'muted' }, 'Next game drops in '), t,
    h('span', { class: 'muted small' }, ` at ${tct(nextDropAt)} (${local(nextDropAt)} your time)`));
  countdown(t, nextDropAt, () => renderHome());
  app.replaceChildren(
    h('div', { class: 'panel' }, h('h1', {}, `Welcome, ${me.name}`),
      h('p', { class: 'muted' }, 'A new game drops every 6 hours, and which one is a surprise. Fastest finisher of each puzzle earns 10 points, then 6, 3 and 1 for everyone else. Only your first finish per game each week scores.')),
    banner,
    h('div', { class: 'cards' }, cards));
}

// ---------- wordle ----------
async function renderWordle() {
  let v = await api('/api/games/wordle');
  let typed = '';
  const msg = h('div', { class: 'msg' });
  const board = h('div', { class: 'board' });
  const kb = h('div', { class: 'kb' });
  const footer = h('div', { class: 'msg muted small' });

  function draw() {
    board.replaceChildren(...Array.from({ length: v.maxGuesses }, (_, r) => {
      const g = v.guesses[r];
      const isTyping = !g && r === v.guesses.length && !over();
      return h('div', { class: 'r' }, ...Array.from({ length: 5 }, (_, c) => {
        if (g) return h('div', { class: `tile ${g.pattern[c]}` }, g.word[c]);
        const ch = isTyping ? typed[c] : '';
        return h('div', { class: `tile${ch ? ' f' : ''}` }, ch || '');
      }));
    }));
    const best = {};
    const rank = { a: 1, p: 2, c: 3 };
    for (const g of v.guesses) [...g.word].forEach((ch, i) => { if (!best[ch] || rank[g.pattern[i]] > rank[best[ch]]) best[ch] = g.pattern[i]; });
    const rows = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
    kb.replaceChildren(...rows.map((row, i) => h('div', { class: 'kr' },
      i === 2 ? h('button', { class: 'wide', onclick: () => key('Enter') }, 'Enter') : null,
      ...[...row].map((ch) => h('button', { class: best[ch] || '', onclick: () => key(ch) }, ch)),
      i === 2 ? h('button', { class: 'wide', onclick: () => key('Backspace') }, '⌫') : null)));
    footer.replaceChildren();
    if (over()) { footer.append('Next game drops in '); const t = h('b'); footer.append(t); countdown(t, v.nextDropAt, () => renderWordle()); }
  }
  const over = () => v.solved || v.failed;

  async function key(k) {
    if (over()) return;
    if (k === 'Backspace') typed = typed.slice(0, -1);
    else if (k === 'Enter') return submit();
    else if (/^[a-z]$/i.test(k) && typed.length < 5) typed += k.toLowerCase();
    draw();
  }
  async function submit() {
    if (typed.length !== 5) { msg.className = 'msg err'; msg.textContent = 'Five letters needed.'; return; }
    try {
      const r = await api('/api/games/wordle/submit', { input: typed });
      if (!r.ok) { msg.className = 'msg err'; msg.textContent = r.message; board.classList.add('shake'); setTimeout(() => board.classList.remove('shake'), 400); return; }
      v = { ...v, ...r.view, play: r.play };
      typed = '';
      msg.className = 'msg ok';
      if (r.finished && r.award) {
        msg.textContent = r.award.counted
          ? `Solved! You finished #${r.award.rank} and earned ${r.award.points} points.`
          : 'Solved! You already scored here this week, so no points, but it counts on the monthly board.';
      } else if (r.failed) { msg.className = 'msg err'; msg.textContent = `Out of guesses. The word was ${(v.answer || '').toUpperCase()}.`; }
      else msg.textContent = '';
    } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; }
    draw();
  }
  listen(document, 'keydown', (e) => { if (e.ctrlKey || e.metaKey || e.altKey) return; if (e.key === 'Enter' || e.key === 'Backspace' || /^[a-z]$/i.test(e.key)) { e.preventDefault(); key(e.key); } });

  if (v.weekAlreadyScored) { msg.className = 'msg muted'; msg.textContent = 'You already scored in this game this week. Playing still counts on the monthly board.'; }
  app.replaceChildren(h('div', { class: 'panel' }, h('h2', {}, 'Torn Wordle'), h('p', { class: 'muted small' }, 'Torn themed. Six guesses. Faster finishes earn more points.'),
    h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'c' }), 'Right letter, right place'), h('span', {}, h('i', { class: 'p' }), 'Right letter, wrong place'), h('span', {}, h('i', { class: 'a' }), 'Not in the word')), board, msg, kb, footer));
  draw();
}

// ---------- unscrambler ----------
async function renderUnscramble() {
  let v = await api('/api/games/unscramble');
  let sel = []; // indexes of tiles chosen
  const msg = h('div', { class: 'msg' });
  const box = h('div');

  function tilesFor() { return v.finished ? v.bonus.letters : (v.current ? v.current.letters : []); }
  function word() { const t = tilesFor(); return sel.map((i) => t[i]).join(''); }
  function pick(ch) {
    const t = tilesFor();
    const i = t.findIndex((x, idx) => x === ch && !sel.includes(idx));
    if (i >= 0 && sel.length < 5) sel.push(i);
  }
  async function submit() {
    if (sel.length !== 5) { msg.className = 'msg err'; msg.textContent = 'Use exactly five letters.'; return; }
    try {
      const r = await api('/api/games/unscramble/submit', { input: word() });
      v = { ...v, ...r.view, play: r.play };
      if (!r.ok) { msg.className = 'msg err'; msg.textContent = r.message || 'Not a word.'; }
      else if (r.bonus) {
        msg.className = r.correct ? 'msg ok' : 'msg err';
        msg.textContent = r.correct ? `Bonus found! ${r.bonusAward.points ? `+${r.bonusAward.points} points.` : 'No points this week, but it is on your record.'}` : (r.message || 'Not quite.');
      } else if (r.finished && r.award) {
        msg.className = 'msg ok';
        msg.textContent = r.award.counted ? `All ten done! You finished #${r.award.rank} and earned ${r.award.points} points.` : 'All ten done! You already scored here this week, so no points, but it counts on the monthly board.';
      } else { msg.className = 'msg ok'; msg.textContent = 'Correct!'; }
      sel = [];
    } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; }
    draw();
  }

  function draw() {
    const t = tilesFor();
    const dots = h('div', { class: 'dots' }, ...Array.from({ length: v.total }, (_, i) =>
      h('div', { class: `dot${i < v.index ? ' d' : ''}${i === v.index && !v.finished ? ' now' : ''}` }, i + 1)));
    const solved = h('div', { class: 'solved' }, ...v.solved.map((w) => h('span', {}, w)));
    const answer = h('div', { class: 'answer' }, word().split('').join(' ') || '·');
    const tiles = h('div', { class: 'tiles' }, ...t.map((ch, i) => h('div', { class: `tile${sel.includes(i) ? ' used' : ''}`, onclick: () => { if (!sel.includes(i) && sel.length < 5) sel.push(i); draw(); } }, ch)));
    const controls = h('div', { class: 'row', 'data-c': '1' },
      h('button', { onclick: submit }, 'Submit'),
      h('button', { class: 'ghost', onclick: () => { sel.pop(); draw(); } }, 'Back'),
      h('button', { class: 'ghost', onclick: () => { sel = []; draw(); } }, 'Clear'),
      h('button', { class: 'ghost', onclick: () => { shuffleTiles(); draw(); } }, 'Shuffle'),
      h('button', { class: 'ghost', onclick: () => { rotateTiles(); draw(); } }, 'Rotate'));
    controls.style.justifyContent = 'center';
    const parts = [dots, solved];
    if (!v.finished) {
      parts.push(h('p', { class: 'muted small' }, `Word ${v.index + 1} of ${v.total}${v.current.extra ? ` — ${v.current.extra} decoy letters mixed in. Find any five letter word.` : ''}`));
    } else {
      const b = v.bonus;
      parts.push(h('h3', {}, 'Bonus round'));
      parts.push(h('p', { class: 'muted small' }, b.solved ? `Found: ${b.word.toUpperCase()}` : `Fifteen tiles, ten are decoys. Find any five letter word. Tries left: ${b.maxTries - b.tries}.`));
    }
    if (v.finished && v.bonus.solved) parts.push(h('p', { class: 'ok msg' }, 'Bonus complete.'));
    else parts.push(answer, tiles, controls);
    box.replaceChildren(...parts);
    if (v.finished) {
      const f = h('div', { class: 'msg muted small' }, 'Next game drops in ');
      const tt = h('b'); f.append(tt); countdown(tt, v.nextDropAt, () => renderUnscramble());
      box.append(f);
    }
  }
  function rotateTiles() { // shift every tile one place round (the first goes to the back)
    const t = tilesFor(); sel = [];
    if (t.length > 1) t.push(t.shift());
  }
  function shuffleTiles() {
    const t = tilesFor(); sel = [];
    for (let i = t.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [t[i], t[j]] = [t[j], t[i]]; }
  }
  listen(document, 'keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (v.finished && v.bonus.solved)) return;
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
    else if (e.key === 'Backspace') { e.preventDefault(); sel.pop(); draw(); }
    else if (/^[a-z]$/i.test(e.key)) { e.preventDefault(); pick(e.key.toLowerCase()); draw(); }
  });

  if (v.weekAlreadyScored) { msg.className = 'msg muted'; msg.textContent = 'You already scored in this game this week. Playing still counts on the monthly board.'; }
  app.replaceChildren(h('div', { class: 'panel' }, h('h2', {}, 'Unscrambler'),
    h('p', { class: 'muted small' }, 'Words 1–5 are plain. 6–9 hide 2 decoy letters, word 10 hides 4. Then try the bonus for +5.'), msg, box));
  draw();
}

// ---------- word search ----------
async function renderWordsearch() {
  let v = await api('/api/games/wordsearch');
  const msg = h('div', { class: 'msg' });
  const gridEl = h('div', { class: 'ws' });
  const list = h('div', { class: 'wl' });
  const foot = h('div', { class: 'msg muted small' });
  let start = null, end = null, dragging = false, moved = false, busy = false, rot = 0; // rot = quarter turns clockwise

  const lineCells = (a, b) => {
    if (!a || !b) return [];
    const dr = b.r - a.r, dc = b.c - a.c;
    if (!(dr === 0 || dc === 0 || Math.abs(dr) === Math.abs(dc))) return [a];
    const n = Math.max(Math.abs(dr), Math.abs(dc));
    return Array.from({ length: n + 1 }, (_, i) => ({ r: a.r + Math.sign(dr) * i, c: a.c + Math.sign(dc) * i }));
  };
  const foundSet = () => {
    const set = new Set();
    for (const f of v.found) for (const p of lineCells({ r: f.r1, c: f.c1 }, { r: f.r2, c: f.c2 })) set.add(`${p.r},${p.c}`);
    return set;
  };
  function draw() {
    const fs = foundSet();
    const sel = new Set(lineCells(start, end).map((p) => `${p.r},${p.c}`));
    gridEl.style.gridTemplateColumns = `repeat(${v.size}, 1fr)`;
    const n = v.size;
    // Cells are laid out in display order, but each one keeps its original grid coordinates.
    const orig = (dr, dc) => [[dr, dc], [n - 1 - dc, dr], [n - 1 - dr, n - 1 - dc], [dc, n - 1 - dr]][rot];
    const cells = [];
    for (let dr = 0; dr < n; dr++) for (let dc = 0; dc < n; dc++) {
      const [r, c] = orig(dr, dc);
      const k = `${r},${c}`;
      const cls = fs.has(k) ? 'found' : sel.has(k) ? (end ? 'sel' : 'pre') : '';
      cells.push(h('div', { class: `cell ${cls}`, 'data-r': r, 'data-c': c }, v.grid[r][c]));
    }
    gridEl.replaceChildren(...cells);
    const got = new Set(v.found.map((f) => f.word));
    list.replaceChildren(...v.words.map((w) => h('span', { class: got.has(w) ? 'got' : '' }, w)));
    foot.replaceChildren();
    if (v.solved) { foot.append('Next game drops in '); const t = h('b'); foot.append(t); countdown(t, v.nextDropAt, () => renderWordsearch()); }
  }
  const cellAt = (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || !el.dataset || el.dataset.r === undefined) return null;
    return { r: Number(el.dataset.r), c: Number(el.dataset.c) };
  };
  async function commit(a, b) {
    if (busy) return;
    busy = true;
    try {
      const r = await api('/api/games/wordsearch/submit', { input: { r1: a.r, c1: a.c, r2: b.r, c2: b.c } });
      v = { ...v, ...r.view, play: r.play };
      if (!r.ok) { msg.className = 'msg err'; msg.textContent = r.message; }
      else if (r.finished && r.award) {
        msg.className = 'msg ok';
        msg.textContent = r.award.counted ? `All found! You finished #${r.award.rank} and earned ${r.award.points} points.` : 'All found! You already scored here this week, so no points, but it counts on the monthly board.';
      } else { msg.className = r.correct ? 'msg ok' : 'msg err'; msg.textContent = r.message || (r.correct ? 'Found one!' : 'Not a hidden word.'); }
    } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; }
    busy = false; start = end = null; draw();
  }
  gridEl.addEventListener('pointerdown', (e) => {
    if (v.solved || busy) return;
    const p = cellAt(e); if (!p) return;
    e.preventDefault();
    if (start && !end) { // second tap
      if (p.r === start.r && p.c === start.c) { start = null; draw(); return; }
      end = p; draw(); commit(start, end); return;
    }
    start = p; end = null; dragging = true; moved = false; draw();
  });
  gridEl.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const p = cellAt(e); if (!p || (end && end.r === p.r && end.c === p.c)) return;
    if (p.r !== start.r || p.c !== start.c) { moved = true; end = p; draw(); }
  });
  listen(document, 'pointerup', () => {
    if (!dragging) return;
    dragging = false;
    if (moved && start && end) commit(start, end);
  });
  if (v.weekAlreadyScored) { msg.className = 'msg muted'; msg.textContent = 'You already scored in this game this week. Playing still counts on the monthly board.'; }
  app.replaceChildren(h('div', { class: 'panel' }, h('h2', {}, 'Torn Word Search'),
    h('p', { class: 'muted small' }, `Theme: ${v.theme}. Drag across a word, or tap its first and last letter. Words can run in any of 8 directions.`),
    gridEl, h('div', { class: 'row', style: null }, h('button', { class: 'ghost small', onclick: () => { rot = (rot + 1) % 4; start = end = null; draw(); } }, 'Rotate grid')), list, msg, foot));
  draw();
}

// ---------- riddle ----------
async function renderRiddle() {
  let v = await api('/api/games/riddle');
  const msg = h('div', { class: 'msg' });
  const box = h('div');
  const input = h('input', { type: 'text', maxlength: '60', placeholder: 'Your answer', autocomplete: 'off' });
  async function submit() {
    const val = input.value.trim();
    if (!val) return;
    try {
      const r = await api('/api/games/riddle/submit', { input: val });
      v = { ...v, ...r.view, play: r.play };
      if (r.finished && r.award) {
        msg.className = 'msg ok';
        msg.textContent = r.award.counted ? `Correct! You finished #${r.award.rank} and earned ${r.award.points} points.` : 'Correct! You already scored here this week, so no points, but it counts on the monthly board.';
      } else if (r.failed) { msg.className = 'msg err'; msg.textContent = 'Out of tries.'; }
      else { msg.className = 'msg err'; msg.textContent = r.message || 'Not quite.'; }
      input.value = '';
    } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; }
    draw();
  }
  function draw() {
    const over = v.solved || v.failed;
    const parts = [h('div', { class: 'riddle' }, v.question)];
    if (v.hint) parts.push(h('div', { class: 'hint' }, `Hint: ${v.hint}`));
    else if (v.hasHint && !over) parts.push(h('div', { class: 'muted small msg' }, `A hint unlocks after 3 wrong answers.`));
    if (!over) {
      parts.push(h('p', { class: 'muted small msg' }, `Wrong tries: ${v.tries} of ${v.maxTries}`));
      parts.push(h('form', { onsubmit: (e) => { e.preventDefault(); submit(); } }, input, h('div', { class: 'row', style: null }, h('button', { type: 'submit' }, 'Answer'))));
    } else {
      parts.push(h('p', { class: 'msg' }, v.solved ? 'Solved. The answer: ' : 'The answer was: ', h('b', {}, v.answer || '')));
      const f = h('div', { class: 'msg muted small' }, 'Next game drops in '); const t = h('b'); f.append(t);
      countdown(t, v.nextDropAt, () => renderRiddle()); parts.push(f);
    }
    box.replaceChildren(...parts);
  }
  if (v.weekAlreadyScored) { msg.className = 'msg muted'; msg.textContent = 'You already scored in this game this week. Playing still counts on the monthly board.'; }
  app.replaceChildren(h('div', { class: 'panel' }, h('h2', {}, 'Daily Riddle'), msg, box));
  draw();
}

// ---------- leaderboards ----------
const GAMES4 = [['wordle', 'Wordle'], ['unscramble', 'Unscramble'], ['wordsearch', 'Search'], ['riddle', 'Riddle']];
async function renderLeaders() {
  const tabs = [['week', 'Weekly points'], ['month', 'Monthly points'], ['all', 'All-time points'], ['activity', 'Monthly activity'], ['fun', 'Fun boards']];
  let tab = sessionStorage.getItem('lbTab') || 'week';
  const body = h('div');
  const bar = h('div', { class: 'tabs' });
  function nameCell(r) { return h('td', {}, r.name); }
  function table(head, rows) {
    return h('table', {}, h('thead', {}, h('tr', {}, head.map((x, i) => h('th', { class: i > 1 ? 'n' : '' }, x)))), h('tbody', {}, rows));
  }
  async function load() {
    bar.replaceChildren(...tabs.map(([id, label]) => h('button', { class: tab === id ? 'on' : '', onclick: () => { tab = id; sessionStorage.setItem('lbTab', id); load(); } }, label)));
    body.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
    if (['week', 'month', 'all'].includes(tab)) {
      const d = await api(`/api/leaderboards/points?period=${tab}`);
      const rows = d.rows.map((r, i) => h('tr', { class: r.id === me.id ? 'me' : '' }, h('td', {}, i + 1), nameCell(r),
        ...GAMES4.map(([k]) => h('td', { class: 'n' }, r[k])), h('td', { class: 'n' }, r.bonus), h('td', { class: 'n' }, h('b', {}, r.total))));
      body.replaceChildren(h('div', { class: 'panel' }, h('h2', {}, tab === 'week' ? `Week of ${d.key}` : tab === 'month' ? `Month ${d.key}` : 'All time'),
        rows.length ? table(['#', 'Player', ...GAMES4.map((x) => x[1]), 'Bonus', 'Total'], rows) : h('p', { class: 'muted' }, 'No points yet.')));
    } else if (tab === 'activity') {
      const d = await api('/api/leaderboards/monthly');
      const g = (u, k, f) => (u.games[k] ? u.games[k][f] : 0);
      const rows = d.rows.map((u, i) => h('tr', { class: u.id === me.id ? 'me' : '' }, h('td', {}, i + 1), nameCell(u),
        ...GAMES4.map(([k]) => h('td', { class: 'n' }, `${g(u, k, 'completions')} / ${g(u, k, 'attempts')}`)),
        h('td', { class: 'n' }, h('b', {}, u.completions)), h('td', { class: 'n' }, u.points)));
      body.replaceChildren(h('div', { class: 'panel' }, h('h2', {}, `Activity for ${d.month}`),
        h('p', { class: 'muted small' }, 'Completions / attempts per game. Every finish counts here, even ones that scored no weekly points.'),
        rows.length ? table(['#', 'Player', ...GAMES4.map((x) => `${x[1]} (done / tries)`), 'Total done', 'Points'], rows) : h('p', { class: 'muted' }, 'Nothing yet.')));
    } else {
      const d = await api('/api/leaderboards/fun');
      const board = (title, rows, fmt) => h('div', { class: 'panel' }, h('h3', {}, title),
        rows.length ? table(['#', 'Player', ''], rows.map((r, i) => h('tr', {}, h('td', {}, i + 1), h('td', {}, r.name), h('td', { class: 'n' }, fmt(r))))) : h('p', { class: 'muted small' }, 'No data yet.'));
      const secs = (r) => `${Number(r.value).toFixed(1)}s`;
      body.replaceChildren(h('div', { class: 'grid2' },
        ...GAMES4.map(([k, label]) => board(`Fastest ${label}`, d.fastest[k], secs)),
        board('Fewest guesses (avg, 3+ wins)', d.fewestGuesses, (r) => r.value), board('Most completions', d.mostCompletions, (r) => r.value),
        board('Bonus hunters', d.bonusHunters, (r) => r.value), board('Daily streak', d.streaks, (r) => `${r.value} (best ${r.best})`)));
    }
  }
  app.replaceChildren(bar, body);
  await load();
}

// ---------- admin ----------
function adminTabs(active) {
  const tab = (id, label, hash) => h('button', { class: active === id ? 'on' : '', onclick: () => { location.hash = hash; } }, label);
  return h('div', { class: 'tabs' }, tab('flags', 'Anti-cheat', '#/admin'), tab('players', 'Players', '#/admin/players'), tab('schedule', 'Schedule', '#/admin/schedule'),
    tab('riddles', 'Riddles', '#/admin/riddles'), tab('words', 'Wordle words', '#/admin/words'), tab('ideas', 'Ideas inbox', '#/admin/ideas'), tab('factions', 'Factions', '#/admin/factions'));
}

async function renderScheduleAdmin() {
  let d = await api('/api/admin/schedule');
  const msg = h('div', { class: 'msg' });
  const body = h('div');
  const fmt = (ms) => `${new Date(ms).toISOString().replace('T', ' ').slice(5, 16)} TCT`;
  async function act(path, payload, ask) {
    if (ask && !confirm(ask)) return;
    try { d = await api(path, payload); msg.className = 'msg ok'; msg.textContent = 'Done.'; } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; }
    draw();
  }
  function draw() {
    const rows = d.games.map((g) => h('tr', {},
      h('td', {}, g.name),
      h('td', {}, g.state === 'live' ? `Puzzle ${g.day + 1}, dropped ${fmt(g.releasedAt)}` : 'Not dropped yet'),
      h('td', {}, g.nextReleaseAt ? fmt(g.nextReleaseAt) : ''),
      h('td', {}, h('button', { class: 'small', onclick: () => act('/api/admin/drop', { game: g.id }, `Drop the next ${g.name} puzzle right now? It replaces the one that is live, and the 6 hour clock restarts from this moment.`) }, 'Drop now'))));
    body.replaceChildren(
      h('div', { class: 'panel' }, h('h3', {}, 'Games'),
        h('p', { class: 'muted small' }, 'Dropping a game releases its next puzzle immediately. The other games then follow 6, 12 and 18 hours later, so the 6 hour timer starts from the drop.'),
        h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Game', 'Live puzzle', 'Its next drop', ''].map((x) => h('th', {}, x)))), h('tbody', {}, rows))),
        h('div', { class: 'row' }, h('button', { onclick: () => act('/api/admin/drop', { game: 'all' }, 'Drop ALL four games right now? Use this for testing. Players will see every game at once.') }, 'Drop all now (testing)'))),
      h('div', { class: 'panel' }, h('h3', {}, 'Upcoming drops'), h('p', { class: 'muted small' }, 'Admin only: knowing this spoils the surprise.'),
        h('table', {}, h('tbody', {}, d.upcoming.map((u) => h('tr', {}, h('td', {}, fmt(u.at)), h('td', {}, u.game), h('td', { class: 'muted' }, `puzzle ${u.day + 1}`)))))),
      h('div', { class: 'panel' }, h('h3', {}, 'Clear test data'),
        h('p', { class: 'muted small' }, 'Clear scores deletes every score, finished puzzle and anti-cheat log, but leaves the schedule as it is, so today\'s puzzles stay live and everyone can play them again. Players, riddles and allowed factions are kept.'),
        h('div', { class: 'row' }, h('button', { onclick: () => { const c = prompt('This deletes ALL scores and results. Type CLEAR to continue.'); if (c) act('/api/admin/clear-scores', { confirm: c }); } }, 'Clear all scores')),
        h('p', { class: 'muted small' }, 'Full reset does the same and also restarts the release plan from the start date and the riddle queue from the first riddle.'),
        h('div', { class: 'row' }, h('button', { class: 'ghost', onclick: () => { const c = prompt('This deletes all results and restarts the schedule. Type RESET to continue.'); if (c) act('/api/admin/reset', { confirm: c }); } }, 'Full reset'))));
  }
  app.replaceChildren(h('h1', {}, 'Admin'), adminTabs('schedule'), msg, body);
  draw();
}

const STATUS_LABEL = { new: 'New', seen: 'Seen', planned: 'Planned', done: 'Done', declined: 'Not doing' };

async function renderIdeas() {
  let data = await api('/api/ideas');
  const msg = h('div', { class: 'msg' });
  const list = h('div');
  const cat = h('select', {}, ...data.categories.map((c) => h('option', { value: c }, c)));
  const text = h('textarea', { placeholder: 'Your idea, game suggestion, or anything you would like to see. Please keep it friendly.', maxlength: '1000' });
  async function send() {
    try {
      const r = await api('/api/ideas', { category: cat.value, text: text.value });
      data = { ...data, ideas: r.ideas }; text.value = '';
      msg.className = 'msg ok'; msg.textContent = 'Thanks! Your idea has been sent.';
    } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; }
    draw();
  }
  function draw() {
    list.replaceChildren(data.ideas.length ? h('div', { class: 'panel' }, h('h3', {}, 'Your ideas'),
      ...data.ideas.map((i) => h('div', { class: 'idea' },
        h('div', { class: 'row' }, h('span', { class: 'badge' }, i.category), h('span', { class: `badge ${i.status === 'done' ? 'done' : i.status === 'new' ? '' : 'live'}` }, STATUS_LABEL[i.status] || i.status),
          h('span', { class: 'muted small' }, new Date(i.createdAt).toLocaleDateString())),
        h('p', {}, i.text),
        i.reply ? h('p', { class: 'reply' }, `Reply: ${i.reply}`) : null))) : h('p', { class: 'muted small' }, 'You have not sent any ideas yet.'));
  }
  app.replaceChildren(h('div', { class: 'panel' }, h('h1', {}, 'Ideas and requests'),
    h('p', { class: 'muted' }, 'Want a new game, a change, or found a bug? Tell us. An admin reads every one.'),
    h('label', {}, 'Type'), cat, h('label', {}, 'Your idea'), text,
    h('div', { class: 'row' }, h('button', { onclick: send }, 'Send idea')), msg), list);
  draw();
}

async function renderIdeasAdmin() {
  let data = await api('/api/admin/ideas');
  let filter = 'open';
  const msg = h('div', { class: 'msg' });
  const body = h('div');
  async function call(path, method, payload) {
    const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: payload ? JSON.stringify(payload) : undefined, credentials: 'same-origin' });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || 'Request failed');
    return j;
  }
  async function save(id, status, reply) {
    try { data = await call(`/api/admin/ideas/${id}`, 'PUT', { status, reply }); msg.className = 'msg ok'; msg.textContent = 'Saved.'; } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; }
    draw();
  }
  async function remove(id) {
    try { data = await call(`/api/admin/ideas/${id}`, 'DELETE'); msg.textContent = ''; } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; }
    draw();
  }
  function draw() {
    const shown = data.ideas.filter((i) => (filter === 'open' ? ['new', 'seen', 'planned'].includes(i.status) : filter === 'all' ? true : i.status === filter));
    const bar = h('div', { class: 'tabs' }, ...[['open', `Open (${data.ideas.filter((i) => ['new', 'seen', 'planned'].includes(i.status)).length})`], ['done', 'Done'], ['declined', 'Not doing'], ['all', 'All']]
      .map(([id, label]) => h('button', { class: filter === id ? 'on' : '', onclick: () => { filter = id; draw(); } }, label)));
    body.replaceChildren(bar, ...(shown.length ? shown.map((i) => {
      const reply = h('input', { type: 'text', placeholder: 'Reply shown to the player (optional)', maxlength: '500', value: i.reply || '' });
      const status = h('select', {}, ...Object.keys(STATUS_LABEL).map((k) => h('option', { value: k, selected: k === i.status ? '' : null }, STATUS_LABEL[k])));
      return h('div', { class: 'panel idea' },
        h('div', { class: 'row' }, h('b', {}, i.name), h('span', { class: 'muted small' }, `${i.faction || 'no faction'} · ID ${i.userId} · ${new Date(i.createdAt).toLocaleString()}`),
          h('span', { class: 'badge' }, i.category), i.status === 'new' ? h('span', { class: 'badge warn' }, 'New') : null),
        h('p', {}, i.text), reply,
        h('div', { class: 'row' }, status,
          h('button', { class: 'small', onclick: () => save(i.id, status.value, reply.value) }, 'Save'),
          h('button', { class: 'ghost small', onclick: () => { if (confirm('Delete this idea?')) remove(i.id); } }, 'Delete')));
    }) : [h('p', { class: 'muted' }, 'Nothing here.')]));
  }
  app.replaceChildren(h('h1', {}, 'Admin'), adminTabs('ideas'), msg, body);
  draw();
}

async function renderPlayersAdmin() {
  let data = await api('/api/admin/players');
  let q = '';
  const msg = h('div', { class: 'msg' });
  const body = h('div');
  const logBox = h('div');
  const search = h('input', { type: 'text', placeholder: 'Search players by name', oninput: (e) => { q = e.target.value.toLowerCase(); draw(); } });
  async function showLog(p) {
    const r = await api(`/api/admin/user/${p.id}`);
    logBox.replaceChildren(h('div', { class: 'panel scroll' }, h('h3', {}, `Recent submissions: ${p.name}`),
      r.log.length ? h('table', {}, h('thead', {}, h('tr', {}, ['When (TCT)', 'Game', 'Day', 'Input', 'Result'].map((x) => h('th', {}, x)))),
        h('tbody', {}, r.log.map((a) => h('tr', {}, h('td', {}, new Date(a.ts).toISOString().replace('T', ' ').slice(0, 19)), h('td', {}, a.game), h('td', {}, a.day), h('td', {}, a.input), h('td', {}, a.correct === 1 ? 'ok' : a.correct === 0 ? 'wrong' : 'rejected'))))) : h('p', { class: 'muted small' }, 'No submissions.')));
    logBox.scrollIntoView();
  }
  async function clearPlayer(p) {
    const c = prompt(`This deletes ALL scores, results and logs for ${p.name} and re-ranks the players behind them. Type CLEAR to continue.`);
    if (!c) return;
    try {
      const r = await api(`/api/admin/players/${p.id}/clear`, { confirm: c });
      data = r; msg.className = 'msg ok'; msg.textContent = `Cleared ${p.name}: ${r.removed} puzzle result${r.removed === 1 ? '' : 's'} removed.`;
    } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; }
    draw();
  }
  function draw() {
    const rows = data.players.filter((p) => !q || p.name.toLowerCase().includes(q) || String(p.id).includes(q)).map((p) => h('tr', {},
      h('td', {}, p.name), h('td', { class: 'muted small' }, `${p.faction || ''} · ${p.id}`),
      h('td', { class: 'n' }, p.finished), h('td', { class: 'n' }, p.points), h('td', { class: 'n' }, p.attempts),
      h('td', {}, h('div', { class: 'actions' },
        h('button', { class: 'ghost small', onclick: () => showLog(p) }, 'Log'),
        h('button', { class: 'small', onclick: () => clearPlayer(p) }, 'Clear scores')))));
    body.replaceChildren(h('div', { class: 'panel scroll' }, h('h3', {}, 'Players'),
      h('p', { class: 'muted small' }, 'Clear scores removes everything a player has done (results, points and logs) and moves the players behind them up. The player can still log in and play again.'),
      search, h('table', {}, h('thead', {}, h('tr', {}, ['Player', 'Faction · ID', 'Finished', 'Points', 'Submissions', ''].map((x, i) => h('th', { class: i > 1 && i < 5 ? 'n' : '' }, x)))), h('tbody', {}, rows))));
  }
  app.replaceChildren(h('h1', {}, 'Admin'), adminTabs('players'), msg, body, logBox);
  draw();
}

async function renderWordsAdmin() {
  let data = await api('/api/admin/words');
  const msg = h('div', { class: 'msg' });
  const body = h('div');
  const box = h('textarea', { placeholder: 'Five letter words, separated by spaces, commas or new lines. Usernames work if they are five letters a to z.' });
  async function call(path, method, payload) {
    const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: payload ? JSON.stringify(payload) : undefined, credentials: 'same-origin' });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || 'Request failed');
    return j;
  }
  async function add() {
    try {
      const r = await api('/api/admin/words', { text: box.value });
      data = r; box.value = '';
      msg.className = r.errors.length ? 'msg err' : 'msg ok';
      msg.textContent = `Added ${r.added}.${r.errors.length ? ` Skipped: ${r.errors.slice(0, 5).join(' ')}` : ''}`;
    } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; }
    draw();
  }
  async function rotateQueue() {
    try { data = await api('/api/admin/words/rotate', {}); msg.className = 'msg ok'; msg.textContent = 'Rotated.'; } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; }
    draw();
  }
  async function remove(id) {
    try { data = await call(`/api/admin/words/${id}`, 'DELETE'); msg.textContent = ''; } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; }
    draw();
  }
  function draw() {
    const fmt = (ms) => new Date(ms).toISOString().slice(0, 10);
    const rows = data.words.map((w) => h('tr', {}, h('td', {}, w.word.toUpperCase()), h('td', {}, fmt(w.releaseAt)),
      h('td', {}, h('span', { class: `badge ${w.status === 'live' ? 'live' : w.status === 'past' ? '' : 'warn'}` }, w.status)),
      h('td', {}, w.projected ? h('button', { class: 'ghost small', onclick: () => remove(w.id) }, 'Remove') : null)));
    body.replaceChildren(
      h('div', { class: 'panel' }, h('h3', {}, 'Add Wordle answers'),
        h('p', { class: 'muted small' }, 'These are used first, one per day, then the built-in Torn list. Players can guess any real word to find letters, and your added words count as valid guesses too.'),
        box, h('div', { class: 'row' }, h('button', { onclick: add }, 'Add words'), h('button', { class: 'ghost', onclick: rotateQueue }, 'Rotate queue'))),
      h('p', { class: 'muted small' }, 'Rotate queue sends the next answer to the back of the line, so the one after it comes up next. Answers already used are not touched.'),
      h('div', { class: 'panel scroll' }, h('h3', {}, `Queued answers (${data.upcoming} still to come)`),
        data.words.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Word', 'Release', 'Status', ''].map((x) => h('th', {}, x)))), h('tbody', {}, rows)) : h('p', { class: 'muted' }, 'None added. The built-in Torn list is used.')));
  }
  app.replaceChildren(h('h1', {}, 'Admin'), adminTabs('words'), msg, body);
  draw();
}

async function renderFactionsAdmin() {
  let d = await api('/api/admin/factions');
  let found = null; // result of a lookup waiting to be confirmed
  const msg = h('div', { class: 'msg' });
  const body = h('div');
  const input = h('input', { type: 'text', placeholder: 'Faction ID (numbers), or an exact faction name', maxlength: '60' });
  const keyInput = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Your Torn API key (used once to look up the name, not stored)', maxlength: '16' });
  async function call(path, method, payload) {
    const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: payload ? JSON.stringify(payload) : undefined, credentials: 'same-origin' });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || 'Request failed');
    return j;
  }
  const say = (cls, text) => { msg.className = `msg ${cls}`; msg.textContent = text; };
  async function lookup() {
    const v = input.value.trim();
    found = null;
    if (!/^\d+$/.test(v)) { // names cannot be looked up, add them directly
      try { d = await api('/api/admin/factions', { entry: v }); input.value = ''; say('ok', 'Added by name. Names must match the faction exactly.'); } catch (ex) { say('err', ex.message); }
      return draw();
    }
    const key = savedKey() || keyInput.value.trim();
    if (!key) { say('err', 'Enter your API key so Torn can look the faction up.'); return draw(); }
    try { found = await api('/api/admin/factions/lookup', { id: v, apiKey: key }); say('', ''); } catch (ex) { say('err', `${ex.message} You can still add the ID without confirming.`); found = { id: Number(v), name: null }; }
    draw();
  }
  async function confirmAdd() {
    try { d = await api('/api/admin/factions', { entry: String(found.id), label: found.name || '' }); input.value = ''; found = null; say('ok', 'Added.'); } catch (ex) { say('err', ex.message); }
    draw();
  }
  async function remove(id) {
    try { d = await call(`/api/admin/factions/${id}`, 'DELETE'); say('', ''); } catch (ex) { say('err', ex.message); }
    draw();
  }
  const allowedMatch = (f) => {
    const all = [...d.fromEnv, ...d.added.map((a) => a.entry)].map((x) => String(x).toLowerCase());
    return all.includes(String(f.id)) || all.includes(String(f.name || '').toLowerCase());
  };
  function draw() {
    const confirmBox = found ? h('div', { class: 'panel' },
      found.name ? h('p', {}, h('b', {}, found.name), found.tag ? ` [${found.tag}]` : '', ` (ID ${found.id})${found.members ? `, ${found.members} members` : ''}`) : h('p', {}, `Faction ID ${found.id} (not confirmed with Torn)`),
      h('p', { class: 'muted small' }, 'Is this the faction you meant?'),
      h('div', { class: 'row' }, h('button', { onclick: confirmAdd }, 'Yes, allow this faction'), h('button', { class: 'ghost', onclick: () => { found = null; draw(); } }, 'Cancel'))) : null;
    const when = (ms) => new Date(ms).toLocaleString();
    body.replaceChildren(...[
      h('div', { class: 'panel' }, h('h3', {}, 'Allowed factions'),
        h('p', { class: 'muted small' }, 'Players can log in if their faction matches one of these. Admins can always log in.'),
        h('div', { class: 'scroll' }, h('table', {}, h('tbody', {},
          ...d.fromEnv.map((e) => h('tr', {}, h('td', {}, e), h('td', { class: 'muted' }, 'set in .env on the server'), h('td'))),
          ...d.added.map((a) => h('tr', {}, h('td', {}, a.entry), h('td', { class: 'muted' }, a.label ? `${a.label}, added here` : 'added here'),
            h('td', {}, h('button', { class: 'ghost small', onclick: () => { if (confirm(`Remove ${a.entry}?`)) remove(a.id); } }, 'Remove'))))))),
        h('form', { onsubmit: (e) => { e.preventDefault(); lookup(); } }, input, savedKey() ? h('p', { class: 'muted small' }, 'Using the key saved in this browser for the lookup.') : keyInput,
          h('div', { class: 'row' }, h('button', { type: 'submit' }, 'Look up faction')))),
      confirmBox,
      h('div', { class: 'panel' }, h('h3', {}, 'Who has logged in'),
        d.factions.length ? d.factions.map((f) => h('div', {},
          h('h3', {}, `${f.name || '(no faction)'} `, h('span', { class: 'muted small' }, f.id ? `ID ${f.id} · ` : '', `${f.players.length} player${f.players.length === 1 ? '' : 's'} · `),
            h('span', { class: `badge ${allowedMatch(f) ? 'live' : 'warn'}` }, allowedMatch(f) ? 'allowed' : 'not on the list')),
          h('table', {}, h('tbody', {}, f.players.map((p) => h('tr', {}, h('td', {}, p.name), h('td', { class: 'muted' }, p.id), h('td', { class: 'muted small' }, `last seen ${when(p.lastLogin)}`))))))) : h('p', { class: 'muted small' }, 'Nobody yet.'))].filter(Boolean));
  }
  app.replaceChildren(h('h1', {}, 'Admin'), adminTabs('factions'), msg, body);
  draw();
}

async function renderRiddlesAdmin() {
  let data = await api('/api/admin/riddles');
  let editing = null;
  const msg = h('div', { class: 'msg' });
  const body = h('div');
  const q = h('textarea', { placeholder: 'Riddle text', maxlength: '600' });
  const ans = h('input', { type: 'text', placeholder: 'Accepted answers, separated by ;' });
  const hint = h('input', { type: 'text', placeholder: 'Hint (optional, shown after 3 wrong answers)' });
  const bulk = h('textarea', { placeholder: 'One per line:  question ||| answer1 ; answer2 ||| hint' });
  const fail = (ex) => { msg.className = 'msg err'; msg.textContent = ex.message; };
  async function call(path, method, payload) {
    const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: payload ? JSON.stringify(payload) : undefined, credentials: 'same-origin' });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || 'Request failed');
    return d;
  }
  async function save() {
    try {
      const payload = { question: q.value.trim(), answers: ans.value, hint: hint.value.trim() };
      data = editing ? await call(`/api/admin/riddles/${editing}`, 'PUT', payload) : await api('/api/admin/riddles', payload);
      editing = null; q.value = ans.value = hint.value = '';
      msg.className = 'msg ok'; msg.textContent = 'Saved.';
    } catch (ex) { fail(ex); }
    draw();
  }
  async function act(fn) { try { data = await fn(); msg.textContent = ''; } catch (ex) { fail(ex); } draw(); }
  function draw() {
    const fmt = (ms) => new Date(ms).toISOString().slice(0, 10);
    const rows = data.riddles.map((r, i) => h('tr', {},
      h('td', {}, fmt(r.releaseAt)),
      h('td', {}, h('span', { class: `badge ${r.status === 'live' ? 'live' : r.status === 'past' ? '' : 'warn'}` }, r.status)),
      h('td', {}, r.question), h('td', {}, r.answers.join(' ; ')),
      h('td', {}, h('div', { class: 'actions' },
        h('button', { class: 'ghost small', onclick: () => { editing = r.id; q.value = r.question; ans.value = r.answers.join(' ; '); hint.value = r.hint; draw(); q.focus(); } }, 'Edit'),
        r.projected ? h('button', { class: 'ghost small', disabled: i === 0 ? '' : null, onclick: () => act(() => api(`/api/admin/riddles/${r.id}/move`, { dir: 'up' })) }, '↑') : null,
        r.projected ? h('button', { class: 'ghost small', onclick: () => act(() => api(`/api/admin/riddles/${r.id}/move`, { dir: 'down' })) }, '↓') : null,
        !r.projected ? null : h('button', { class: 'ghost small', onclick: () => { if (confirm('Delete this riddle?')) act(() => call(`/api/admin/riddles/${r.id}`, 'DELETE')); } }, 'Delete')))));
    body.replaceChildren(
      data.upcoming < 7 ? h('p', { class: 'err' }, `Only ${data.upcoming} riddle${data.upcoming === 1 ? '' : 's'} queued ahead. Add more so no day is left empty.`) : h('p', { class: 'muted small' }, `${data.upcoming} riddles queued ahead. Last one releases ${data.lastRelease ? fmt(data.lastRelease) : 'n/a'}.`),
      h('div', { class: 'row' }, h('button', { class: 'ghost', onclick: () => act(() => api('/api/admin/riddles/rotate', {})) }, 'Rotate queue'), h('span', { class: 'muted small' }, 'Sends the next riddle to the back of the line.')),
      h('div', { class: 'panel scroll' }, data.riddles.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Release', 'Status', 'Riddle', 'Answers', ''].map((x) => h('th', {}, x)))), h('tbody', {}, rows)) : h('p', { class: 'muted' }, 'No riddles yet.')),
      h('div', { class: 'panel' }, h('h3', {}, editing ? 'Edit riddle' : 'Add a riddle'),
        h('label', {}, 'Riddle'), q, h('label', {}, 'Answers'), ans, h('label', {}, 'Hint'), hint,
        h('div', { class: 'row' }, h('button', { onclick: save }, editing ? 'Save changes' : 'Add riddle'),
          editing ? h('button', { class: 'ghost', onclick: () => { editing = null; q.value = ans.value = hint.value = ''; draw(); } }, 'Cancel') : null)),
      h('div', { class: 'panel' }, h('h3', {}, 'Bulk add'), bulk,
        h('div', { class: 'row' }, h('button', { onclick: async () => {
          try { const r = await api('/api/admin/riddles/bulk', { text: bulk.value }); data = r; bulk.value = ''; msg.className = 'msg ok'; msg.textContent = `Added ${r.added != null ? r.added : 'them'}.`; } catch (ex) { fail(ex); }
          draw(); } }, 'Add all'))));
  }
  app.replaceChildren(h('h1', {}, 'Admin'), adminTabs('riddles'), msg, body);
  draw();
}

async function renderAdmin() {
  const d = await api('/api/admin/flags');
  const log = h('div');
  async function showLog(id, name) {
    const r = await api(`/api/admin/user/${id}`);
    log.replaceChildren(h('div', { class: 'panel' }, h('h3', {}, `Recent submissions: ${name}`),
      h('table', {}, h('thead', {}, h('tr', {}, ['When (TCT)', 'Game', 'Day', 'Input', 'Result'].map((x) => h('th', {}, x)))),
        h('tbody', {}, r.log.map((a) => h('tr', {}, h('td', {}, new Date(a.ts).toISOString().replace('T', ' ').slice(0, 19)), h('td', {}, a.game), h('td', {}, a.day), h('td', {}, a.input), h('td', {}, a.correct === 1 ? 'ok' : a.correct === 0 ? 'wrong' : 'rejected')))))));
    log.scrollIntoView();
  }
  const link = (r) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); showLog(r.id, r.name); } }, r.name);
  const sec = (title, note, head, rows) => h('div', { class: 'panel' }, h('h3', {}, title), h('p', { class: 'muted small' }, note),
    rows.length ? h('table', {}, h('thead', {}, h('tr', {}, head.map((x) => h('th', {}, x)))), h('tbody', {}, rows)) : h('p', { class: 'muted small' }, 'Nothing flagged.'));
  app.replaceChildren(
    h('h1', {}, 'Admin'), adminTabs('flags'),
    h('p', { class: 'muted small' }, 'These are signals, not proof, as fast times can be genuine. Click a name for their submission log. You can clear scores for any player on the Players tab.'),
    sec('Suspiciously fast finishes', `Under ${d.thresholds.wordle}s Wordle, ${d.thresholds.unscramble}s Unscramble, ${d.thresholds.wordsearch}s Search, ${d.thresholds.riddle}s Riddle from first opening the puzzle.`,
      ['Player', 'Game', 'Day', 'Seconds', 'Tries'], d.fast.map((r) => h('tr', {}, h('td', {}, link(r)), h('td', {}, r.game), h('td', {}, r.day), h('td', {}, r.seconds.toFixed(1)), h('td', {}, r.attempts)))),
    sec('Heavy guessing', '25+ misses on one puzzle (looks like brute forcing).', ['Player', 'Game', 'Day', 'Submissions', 'Misses'], d.heavy.map((r) => h('tr', {}, h('td', {}, link(r)), h('td', {}, r.game), h('td', {}, r.day), h('td', {}, r.submissions), h('td', {}, r.misses)))),
    sec('Wordle in one guess, repeatedly', 'Solved on the first guess two or more times.', ['Player', 'Times'], d.oneShot.map((r) => h('tr', {}, h('td', {}, link(r)), h('td', {}, r.n)))),
    log);
}


// ---------- novelty: Cache Opener ----------
async function renderNovelty() {
  app.replaceChildren(h('h1', {}, 'Degen Center'),
    h('p', { class: 'muted' }, 'Just for fun. Always open, and nothing here touches any score or points board. Every game has its own leaderboard.'),
    h('div', { class: 'cards' },
      h('a', { class: 'card', href: '#/novelty/cache' }, h('h3', {}, 'Cache Opener'),
        h('p', { class: 'muted small' }, 'Open Ranked War caches: 10 opens a week of each cache. Pull camos, display your best and vote for the Degen of the Week.'), h('span', { class: 'badge live' }, 'Always open')),
      h('a', { class: 'card', href: '#/novelty/flip' }, h('h3', {}, 'Heads or Tails'),
        h('p', { class: 'muted small' }, 'Call it in the air. How long can your streak run?'), h('span', { class: 'badge live' }, 'Always open')),
      h('a', { class: 'card', href: '#/novelty/rps' }, h('h3', {}, 'Rock Paper Scissors'),
        h('p', { class: 'muted small' }, 'Take on the house. Draws keep your streak alive.'), h('span', { class: 'badge live' }, 'Always open'))));
}

// Shared page for the two quick games.
async function renderQuick(game) {
  const isFlip = game === 'flip';
  let stats = (await api('/api/novelty/stats'))[game];
  const msg = h('div', { class: 'msg' });
  const result = h('div', { class: 'quick-result' }, h('span', { class: 'muted' }, isFlip ? 'Call it.' : 'Pick your move.'));
  const board = h('div');
  const stat = () => h('p', { class: 'muted' }, `Played ${stats.plays} · Won ${stats.wins} · Lost ${stats.losses}${isFlip ? '' : ` · Drew ${stats.draws}`} · Streak ${stats.streak} · Best streak ${stats.best}`);
  const statEl = h('div', {}, stat());
  async function play(choice) {
    buttons.forEach((b) => { b.disabled = true; });
    try {
      if (isFlip) result.replaceChildren(h('div', { class: 'coin spin' }, '?'));
      const r = await api(`/api/novelty/${game}`, isFlip ? { call: choice } : { move: choice });
      stats = r.stats; msg.textContent = '';
      const word = r.outcome === 'win' ? 'You win' : r.outcome === 'lose' ? 'You lose' : 'Draw';
      setTimeout(() => {
        result.replaceChildren(isFlip ? h('div', { class: `coin ${r.result}` }, r.result === 'heads' ? 'H' : 'T') : null,
          h('div', { class: `quick-line ${r.outcome}` }, isFlip ? `${r.result.toUpperCase()}! ${word}.` : `You: ${r.move}. House: ${r.house}. ${word}.`));
        statEl.replaceChildren(stat());
        buttons.forEach((b) => { b.disabled = false; });
        drawBoard();
      }, isFlip ? 700 : 150);
    } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; buttons.forEach((b) => { b.disabled = false; }); }
  }
  const choices = isFlip ? ['heads', 'tails'] : ['rock', 'paper', 'scissors'];
  const buttons = choices.map((c) => h('button', { onclick: () => play(c) }, c));
  async function drawBoard() {
    const l = await api(`/api/novelty/leaders/${game}`);
    const tbl = (title, rows, key) => h('div', { class: 'panel' }, h('h3', {}, title), rows.length ? h('div', { class: 'scroll' }, h('table', {},
      h('tbody', {}, ...rows.map((r, i) => h('tr', {}, h('td', {}, i + 1), h('td', {}, r.name), h('td', {}, r[key])))))) : h('p', { class: 'muted small' }, 'Nobody yet.'));
    board.replaceChildren(tbl('Best streak', l.bestStreak, 'best'), tbl('Most wins', l.mostWins, 'wins'), tbl('Most played', l.mostPlays, 'plays'));
  }
  app.replaceChildren(h('a', { href: '#/novelty' }, '← Degen Center'), h('h1', {}, isFlip ? 'Heads or Tails' : 'Rock Paper Scissors'),
    h('div', { class: 'panel center' }, result, h('div', { class: 'row quick-btns' }, ...buttons), msg, statEl), board);
  await drawBoard();
}
const renderFlip = () => renderQuick('flip');
const renderRps = () => renderQuick('rps');

const QUALITY = { yellow: 'Yellow', orange: 'Orange', red: 'Red' };
const SKIN_CLASS = { 'Urban Ash': 'urban', 'Woodland Rot': 'woodland', 'Desert Dust': 'desert', 'Arctic Whiteout': 'arctic', 'Crimson Tiger': 'tiger', 'Forge Fire': 'forge',
  'Toxic Spill': 'toxic', 'Midnight Hex': 'hex', 'Tornado Alley': 'tornado', 'Blood Moon': 'bloodmoon', 'Gold Rush': 'gold', 'Pampas Fox': 'fox' };
function picFor(itemId, name, image) {
  const src = image || (itemId ? `https://www.torn.com/images/items/${itemId}/large.png` : null);
  const img = src ? h('img', { src, alt: name, loading: 'lazy', referrerpolicy: 'no-referrer' }) : null;
  if (img) img.addEventListener('error', () => img.remove());
  return { img, fallback: img ? null : h('span', { class: 'wfallback' }, name) };
}
function wearBar(w) {
  const mark = h('i');
  mark.style.left = `${(w * 100).toFixed(1)}%`; // set through the CSSOM, which the CSP allows (style attributes are blocked)
  return h('div', { class: 'wearbar', title: `Float ${w.toFixed(4)}` }, mark);
}
function weaponCard(p, actions) {
  const { img, fallback } = picFor(p.itemId, p.weapon, p.image);
  const pic = h('div', { class: 'wpic' }, img, fallback); // camo is shown as text and a wear bar, not painted on the picture
  return h('div', { class: `wcard q-${p.quality}` }, pic,
    h('div', { class: 'wstats' }, h('span', {}, `✶ ${p.dmg.toFixed(2)}`), h('span', {}, `⌖ ${p.acc.toFixed(2)}`)),
    h('div', { class: 'wname' }, p.weapon),
    p.qpct != null ? h('div', { class: 'wq' }, `Quality ${p.qpct.toFixed(2)}%`) : null,
    h('div', { class: 'skinline' }, p.skin ? `${p.skin} · ${p.wearName}` : 'Stock (no camo)'),
    p.wear != null ? wearBar(p.wear) : null,
    p.wear != null ? h('div', { class: 'muted small' }, `Float ${p.wear.toFixed(4)}`) : null,
    h('div', { class: 'muted small' }, `${QUALITY[p.quality]} · ${p.cacheName}`),
    h('ul', { class: 'wbonus' }, ...p.bonuses.map((b) => h('li', {}, `${b.name} ${b.value}${b.unit.startsWith('%') ? '' : ' '}${b.unit}`))),
    actions || null);
}

// The crate: lid flips open and the weapon rises out of it.
function crateView(pull) {
  return h('div', { class: `crate q-${pull.quality}` },
    h('div', { class: 'crate-glow' }),
    h('div', { class: 'crate-gun' }, weaponCard(pull)),
    h('div', { class: 'crate-lid' }), h('div', { class: 'crate-box' }, h('span', {}, pull.cacheName)));
}

// The reel: a strip of weapons that scrolls and slows to a stop on the real (already rolled) pull.
const REEL_W = 132; const REEL_STOP = 40;
function reelItems(pool, pull) {
  const items = [];
  for (let i = 0; i < 52; i++) {
    const w = pool[Math.floor(Math.random() * pool.length)];
    const r = Math.random();
    items.push({ name: w.name, itemId: w.itemId, image: w.image, quality: r < 0.78 ? 'yellow' : r < 0.95 ? 'orange' : 'red' });
  }
  items[REEL_STOP] = { name: pull.weapon, itemId: pull.itemId, image: pull.image, quality: pull.quality };
  return items;
}
function reelView(items) {
  const track = h('div', { class: 'reel-track' }, ...items.map((it) => {
    const { img, fallback } = picFor(it.itemId, it.name, it.image);
    return h('div', { class: `reel-item q-${it.quality}` }, h('div', { class: 'wpic' }, img, fallback), h('div', { class: 'reel-name' }, it.name));
  }));
  return { track, box: h('div', { class: 'reel' }, track, h('div', { class: 'reel-mark' })) };
}

async function renderCache() {
  let st = await api('/api/novelty/cache');
  let tab = 'open';
  let last = null;
  const msg = h('div', { class: 'msg' });
  const body = h('div');
  async function act(path) {
    try { st = await api(path, {}); msg.textContent = ''; } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; }
    draw();
  }
  const SKIP_KEY = 'tnl-skip-anim';
  let skipAnim = false;
  try { skipAnim = localStorage.getItem(SKIP_KEY) === '1'; } catch (e) { /* storage unavailable */ }
  const skipBox = () => {
    const box = h('input', { type: 'checkbox', id: 'skipanim' });
    box.checked = skipAnim;
    box.addEventListener('change', () => {
      skipAnim = box.checked;
      try { localStorage.setItem(SKIP_KEY, skipAnim ? '1' : '0'); } catch (e) { /* ignore */ }
    });
    return h('label', { class: 'skipopt', for: 'skipanim' }, box, ' Skip animations (until you untick this)');
  };
  let sortBy = 'new'; let colour = 'all';
  const RANK = { red: 3, orange: 2, yellow: 1 };
  const sorted = (list) => {
    const l = list.filter((p) => colour === 'all' || p.quality === colour);
    if (sortBy === 'colour') l.sort((a, b) => RANK[b.quality] - RANK[a.quality] || b.qpct - a.qpct || b.id - a.id);
    else if (sortBy === 'quality') l.sort((a, b) => b.qpct - a.qpct || b.id - a.id);
    else if (sortBy === 'dmg') l.sort((a, b) => b.dmg - a.dmg);
    else if (sortBy === 'acc') l.sort((a, b) => b.acc - a.acc);
    return l;
  };
  const sortBar = () => h('div', { class: 'row sortbar' },
    h('span', { class: 'muted small' }, 'Sort'), ...[['new', 'Newest'], ['colour', 'Colour'], ['quality', 'Quality %'], ['dmg', 'Damage'], ['acc', 'Accuracy']].map(([id, l]) => h('button', { class: sortBy === id ? 'small' : 'ghost small', onclick: () => { sortBy = id; draw(); } }, l)),
    h('span', { class: 'muted small' }, 'Show'), ...[['all', 'All'], ['red', 'Red'], ['orange', 'Orange'], ['yellow', 'Yellow']].map(([id, l]) => h('button', { class: colour === id ? 'small' : 'ghost small', onclick: () => { colour = id; draw(); } }, l)));
  let reel = null; // { items, pull }
  let reveal = null; // the crate-opening moment, shown for about a second after the reel
  async function showResult() {
    if (!reveal) return;
    last = reveal.pull; reveal = null; tab = 'open';
    try { st = await api('/api/novelty/cache'); } catch (ex) { /* keep old state */ }
    draw();
  }
  function finishReel(skip) {
    if (!reel) return showResult();
    const pull = reel.pull; reel = null; tab = 'open'; reveal = { pull };
    if (skip === true || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return showResult();
    draw();
    const timer = setTimeout(showResult, 1500);
    cleanups.push(() => clearTimeout(timer));
  }
  async function open(c) {
    if (reel || reveal) return;
    try {
      const r = await api('/api/novelty/cache/open', { cache: c });
      msg.textContent = ''; last = null; tab = 'open';
      st.remaining = r.remaining;
      if (skipAnim) { reveal = { pull: r.pull }; return showResult(); }
      reel = { pull: r.pull, items: reelItems(st.pools[c], r.pull) };
      draw();
      const track = body.querySelector('.reel-track');
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!track || reduce) return finishReel(true);
      const boxW = track.parentElement.clientWidth;
      const jitter = (Math.random() - 0.5) * (REEL_W * 0.7);
      const target = -(REEL_STOP * REEL_W + REEL_W / 2 - boxW / 2 + jitter);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        track.style.transition = 'transform 3.4s cubic-bezier(0.1, 0.75, 0.12, 1)';
        track.style.transform = `translateX(${target}px)`;
      }));
      const timer = setTimeout(finishReel, 3600);
      cleanups.push(() => clearTimeout(timer));
    } catch (ex) { msg.className = 'msg err'; msg.textContent = ex.message; draw(); }
  }
  const hasShown = () => st.mine.some((x) => x.displayed && x.week === st.week);
  const showBtn = (p) => (p.canDisplay ? h('button', { class: 'small', onclick: () => {
    if (hasShown() && !confirm('You can only showcase one pull a week. This replaces your current one and its votes. Continue?')) return;
    act(`/api/novelty/cache/${p.id}/display`);
  } }, hasShown() ? 'Display instead' : 'Display it') : null);
  const badge = (p) => (p.displayed ? h('span', { class: 'badge live' }, `Displayed · ${p.votes} vote${p.votes === 1 ? '' : 's'}`) : null);
  async function drawLeaders() {
    const l = await api('/api/novelty/cache/leaders');
    const tbl = (title, rows, cols) => h('div', { class: 'panel' }, h('h3', {}, title), rows.length ? h('div', { class: 'scroll' }, h('table', {},
      h('tbody', {}, ...rows.map((r, i) => h('tr', {}, h('td', {}, i + 1), h('td', {}, r.name), ...cols.map((c) => h('td', {}, r[c]))))))) : h('p', { class: 'muted small' }, 'Nobody yet.'));
    const pulls = (title, rows, key, label, fmt = (v) => v) => h('div', { class: 'panel' }, h('h3', {}, title), rows.length ? h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'Member'), h('th', {}, 'Weapon'), h('th', {}, 'Colour'), h('th', {}, label))),
      h('tbody', {}, ...rows.map((r, i) => h('tr', {}, h('td', {}, i + 1), h('td', {}, r.name), h('td', {}, r.skin === '-' ? r.weapon : `${r.weapon} (${r.skin})`),
        h('td', {}, h('span', { class: `dot q-${r.colour}` }), QUALITY[r.colour]), h('td', {}, fmt(r[key]))))))) : h('p', { class: 'muted small' }, 'Nobody yet.'));
    body.replaceChildren(
      pulls('Highest quality pulls', l.topQuality, 'qpct', 'Quality', (v) => `${v.toFixed(2)}%`),
      pulls('Highest damage pulls', l.topDamage, 'dmg', 'Damage', (v) => v.toFixed(2)),
      pulls('Highest accuracy pulls', l.topAccuracy, 'acc', 'Accuracy', (v) => v.toFixed(2)),
      tbl('Degen of the Week crowns', l.degens, ['crowns']),
      tbl('Rare pulls (red, then orange)', l.reds.map((r) => ({ name: r.name, red: r.red, orange: r.orange })), ['red', 'orange']),
      tbl('Votes received', l.votes, ['votes']), tbl('Most caches opened', l.opens, ['opens']));
  }
  function draw() {
    const tabs = h('div', { class: 'tabs' }, ...[['open', 'Open caches'], ['mine', `My pulls (${st.mine.length})`], ['show', 'This week’s showcase'], ['lead', 'Leaderboards']]
      .map(([id, label]) => h('button', { class: tab === id ? 'on' : '', onclick: () => { tab = id; draw(); } }, label)));
    let content;
    if (tab === 'open') {
      content = h('div', {},
        reel ? h('div', { class: 'panel' }, reelView(reel.items).box, h('div', { class: 'row' }, h('button', { class: 'ghost small', onclick: () => finishReel(true) }, 'Skip'))) : null,
        reveal ? h('div', { class: 'panel center' }, crateView(reveal.pull), h('div', { class: 'row quick-btns' }, h('button', { class: 'ghost small', onclick: showResult }, 'Skip'))) : null,
        last ? h('div', { class: 'panel center' }, h('h3', {}, 'You pulled'), weaponCard(last, h('div', { class: 'row quick-btns' }, showBtn(last),
          h('button', { class: 'ghost small', disabled: st.remaining[last.cache] <= 0 ? '' : null, title: `${st.remaining[last.cache]} opens left this week`, onclick: () => open(last.cache) }, st.remaining[last.cache] > 0 ? 'Open again' : 'No opens left')))) : null,
        h('div', { class: 'cards' }, ...Object.entries(st.caches).map(([id, name]) => h('div', { class: 'card' }, h('h3', {}, name),
          h('p', { class: 'muted small' }, `${st.remaining[id]} of ${st.weeklyOpens} opens left this week`),
          h('button', { disabled: st.remaining[id] <= 0 || reel || reveal ? '' : null, onclick: () => open(id) }, 'Open')))),
        h('p', {}, skipBox()),
        h('p', { class: 'muted small' }, 'Opens reset every Monday (TCT). Odds are hidden. Every pull is saved in My pulls. You can showcase one pull a week, from this week only; displaying another replaces it.'));
    } else if (tab === 'mine') {
      content = st.mine.length ? h('div', {}, sortBar(), h('div', { class: 'wgrid' }, ...sorted(st.mine).map((p) => weaponCard(p, h('div', { class: 'row' }, badge(p), showBtn(p), h('span', { class: 'muted small' }, p.week))))))
        : h('p', { class: 'muted' }, 'No pulls yet. Open a cache!');
    } else if (tab === 'show') {
      const champ = st.winners.find((w) => !w.current);
      content = h('div', {},
        champ ? h('div', { class: 'panel center' }, h('h3', {}, `Last week’s Degen: ${champ.owner}`), weaponCard(champ, h('span', { class: 'badge done' }, `${champ.votes} votes`))) : null,
        st.feed.length ? h('div', { class: 'wgrid' }, ...st.feed.map((p, i) => weaponCard(p, h('div', { class: 'row' }, i === 0 && p.votes > 0 ? h('span', { class: 'badge done' }, 'Leading') : null,
          h('span', { class: 'muted small' }, `by ${p.owner}`),
          p.ownerId === me.id ? h('span', { class: 'muted small' }, `${p.votes} votes`) : h('button', { class: p.voted ? 'small' : 'ghost small', onclick: () => act(`/api/novelty/cache/${p.id}/vote`) }, p.voted ? `Voted (${p.votes})` : `Vote (${p.votes})`)))))
          : h('p', { class: 'muted' }, 'Nothing displayed yet this week. Display one of your pulls!'));
    }
    if (tab === 'lead') { content = h('div'); body.replaceChildren(tabs, msg, content); drawLeaders().then(() => body.prepend(tabs, msg)).catch((ex) => { msg.className = 'msg err'; msg.textContent = ex.message; }); return; }
    body.replaceChildren(tabs, msg, content);
  }
  app.replaceChildren(h('a', { href: '#/novelty' }, '← Degen Center'), h('h1', {}, 'Cache Opener'),
    h('p', { class: 'muted' }, 'Ranked War caches, just for fun. No points. Most-voted display each week is crowned Degen of the Week.'),
    body, me.isAdmin ? h('p', {}, h('button', { class: 'ghost small', onclick: async () => {
      if (prompt('Type CLEAR to delete every cache pull, vote and mini-game stat') !== 'CLEAR') return;
      try { await api('/api/admin/novelty/clear', { confirm: 'CLEAR' }); st = await api('/api/novelty/cache'); last = null; draw(); } catch (ex) { msg.textContent = ex.message; }
    } }, 'Admin: clear all Degen Center data')) : null);
  draw();
}

// ---------- routing ----------
const routes = {
  '#/': renderHome,
  '#/leaders': renderLeaders,
  '#/admin': renderAdmin,
  '#/admin/riddles': renderRiddlesAdmin,
  '#/admin/schedule': renderScheduleAdmin,
  '#/admin/factions': renderFactionsAdmin,
  '#/admin/words': renderWordsAdmin,
  '#/admin/players': renderPlayersAdmin,
  '#/admin/ideas': renderIdeasAdmin,
  '#/ideas': renderIdeas,
  '#/novelty': renderNovelty,
  '#/novelty/cache': renderCache,
  '#/novelty/flip': renderFlip,
  '#/novelty/rps': renderRps,
  '#/play/wordsearch': renderWordsearch,
  '#/play/riddle': renderRiddle,
  '#/play/wordle': renderWordle,
  '#/play/unscramble': renderUnscramble,
};
async function route() {
  timers.forEach(clearInterval); timers = [];
  cleanups.forEach((f) => f()); cleanups = [];
  header();
  if (!me) return renderLogin();
  const fn = routes[location.hash || '#/'] || renderHome;
  try { await fn(); } catch (ex) { app.replaceChildren(h('div', { class: 'panel' }, h('p', { class: 'err' }, ex.message), h('a', { href: '#/' }, 'Back to games'))); }
}
async function boot(noAuto) {
  const r = await api('/api/me');
  me = r.user; skew = r.serverTime - Date.now();
  if (!me && !noAuto && savedKey()) { // session expired: sign in again with the key kept in this browser
    try {
      await api('/api/login', { apiKey: savedKey() });
      const r2 = await api('/api/me');
      me = r2.user; skew = r2.serverTime - Date.now();
    } catch (ex) {
      if (ex.status && ex.status < 500 && ex.status !== 429) forgetKey();
      return renderLogin({ error: `Saved key no longer works: ${ex.message}` });
    }
  }
  await route();
}
window.addEventListener('hashchange', route);
boot().catch((e) => { app.textContent = e.message; });
