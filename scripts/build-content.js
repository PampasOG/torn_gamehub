'use strict';
// Generates content/wordle.json and content/unscramble.json.
//
//   node scripts/build-content.js [days] [seed]
//
// days  - number of daily puzzles to generate (default 21 = 3 weeks)
// seed  - any string; the same seed always produces the same puzzles
//
// Both Wordle answers and Unscrambler words come from content/torn-words.json (Torn themed, edit freely).
// Wordle never repeats an answer. The Unscrambler never repeats a word within a day, and cycles through the list.
// Per day: words 1-5 are plain scrambles, 6-9 add 2 decoy letters, 10 adds 4, bonus adds 10.
// Decoy letters are searched so the fewest other dictionary words can be built from the tiles.
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'content');
const days = parseInt(process.argv[2] || '21', 10);
const seed = process.argv[3] || 'torn-faction-games-1';

const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const valid = read('words5.json');
const validSet = new Set(valid);
let pool = read('pool.json');
const theme = read('torn-words.json').filter((w) => /^[a-z]{5}$/.test(w));

// Names, places and a few words that do not belong in a faction game.
const EXCLUDE = new Set(`barry betty billy brock burke carol chang cohen colin corey craig danny devon diane donna
anglo calif congo costa henry holly homer honda india intel inter james japan jenny jerry jesus jimmy jones kelly kerry
lance laura lewis linux logan louis lynch maria mitch molly nancy oscar paris pedro penny perry peter ralph randy riley
roger roman romeo shawn silva smith spain terry tesla texas trump tyler venus welsh yahoo china chile greek dutch
sperm urine queer moron idiot naked vodka tumor dunno gonna gotta kinda legit promo rehab trans vegan anime manga
bible abuse drunk buses boxes taxes gases flies cries fries eaten ebook admin email setup`.split(/\s+/));
pool = pool.filter((w) => !EXCLUDE.has(w));

// --- seeded RNG (mulberry32) ---
function hashSeed(s) {
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return h >>> 0;
}
let state = hashSeed(seed);
function rand() {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// --- letter count vectors for fast "can these tiles build this word" checks ---
const A = 'a'.charCodeAt(0);
const vec = valid.map((w) => {
  const v = new Int8Array(26);
  for (const ch of w) v[ch.charCodeAt(0) - A]++;
  return v;
});
function countBuildable(avail) {
  let n = 0;
  outer: for (let i = 0; i < vec.length; i++) {
    const v = vec[i];
    for (let k = 0; k < 26; k++) if (v[k] > avail[k]) continue outer;
    n++;
  }
  return n;
}

// Weighted decoy letters: mostly common letters (so decoys are not obvious), a few awkward ones.
const WEIGHTS = { a: 8, b: 2, c: 3, d: 4, e: 11, f: 2, g: 3, h: 3, i: 7, j: 1, k: 2, l: 5, m: 3, n: 6, o: 7, p: 3, q: 1, r: 7, s: 7, t: 7, u: 4, v: 2, w: 2, x: 1, y: 2, z: 1 };
const LETTERS = Object.keys(WEIGHTS);
const TOTAL = LETTERS.reduce((s, l) => s + WEIGHTS[l], 0);
function randomLetter() {
  let r = rand() * TOTAL;
  for (const l of LETTERS) {
    r -= WEIGHTS[l];
    if (r <= 0) return l;
  }
  return 'e';
}

function makeTiles(word, extra, tries) {
  if (extra === 0) {
    let t;
    do t = shuffle(word.split('')); while (t.join('') === word);
    return { letters: t, alternates: countBuildable(toVec(word)) - 1 };
  }
  let best = null;
  for (let i = 0; i < tries; i++) {
    const decoys = [];
    for (let k = 0; k < extra; k++) decoys.push(randomLetter());
    const avail = toVec(word);
    for (const d of decoys) avail[d.charCodeAt(0) - A]++;
    const alt = countBuildable(avail) - 1;
    if (!best || alt < best.alternates) best = { decoys, alternates: alt };
    if (alt === 0) break;
  }
  let tiles;
  do tiles = shuffle(word.split('').concat(best.decoys)); while (extra && tiles.slice(0, 5).join('') === word);
  return { letters: tiles, alternates: best.alternates };
}
function toVec(word) {
  const v = new Int8Array(26);
  for (const ch of word) v[ch.charCodeAt(0) - A]++;
  return v;
}

// --- wordle ---
// Theme words that are not in the dictionary (e.g. xanax) are still fine: the server also accepts every answer as a valid guess.
const offDict = theme.filter((w) => !validSet.has(w));
if (offDict.length) console.log('Torn words not in dictionary (accepted as guesses anyway):', offDict.join(', '));
// Always consume the same random numbers so that asking for more days never changes earlier days.
const themeOrder = shuffle(theme);
if (themeOrder.length < days) throw new Error(`Only ${themeOrder.length} Torn words, need ${days} for Wordle. Add more to content/torn-words.json.`);
const wordleDays = themeOrder.slice(0, days);
fs.writeFileSync(path.join(dir, 'wordle.json'), JSON.stringify({ days: wordleDays }, null, 2));

// --- unscrambler ---
// 11 Torn words per day taken from a shuffled deck; when the deck runs low it is reshuffled, never repeating a word within a day.
const EXTRAS = [0, 0, 0, 0, 0, 2, 2, 2, 2, 4];
if (theme.length < 11) throw new Error('Need at least 11 Torn words for the Unscrambler.');
let deck = shuffle(theme);
function dayWords(n) {
  const picked = [];
  while (picked.length < n) {
    if (!deck.length) deck = shuffle(theme).filter((w) => !picked.includes(w)).concat(shuffle(theme).filter((w) => picked.includes(w)));
    const w = deck.shift();
    if (!picked.includes(w)) picked.push(w);
  }
  return picked;
}
const out = [];
let worstBonusAlt = 0;
for (let d = 0; d < days; d++) {
  const answers = dayWords(11);
  const words = [];
  for (let i = 0; i < 10; i++) {
    const answer = answers[i];
    const t = makeTiles(answer, EXTRAS[i], 600);
    words.push({ answer, letters: t.letters, extra: EXTRAS[i], alternates: t.alternates });
  }
  const bAnswer = answers[10];
  const bt = makeTiles(bAnswer, 10, 2500);
  worstBonusAlt = Math.max(worstBonusAlt, bt.alternates);
  out.push({ words, bonus: { answer: bAnswer, letters: bt.letters, extra: 10, alternates: bt.alternates } });
}

// --- word search ---
// 13x13 grid, 8 Torn-themed words per day from a rotating theme, placed in all 8 directions.
const SIZE = 13;
const DIRS = [[0, 1], [1, 0], [1, 1], [-1, 1], [0, -1], [-1, 0], [-1, -1], [1, -1]];
const themes = read('wordsearch-themes.json').themes;
for (const t of themes) for (const w of t.words) {
  if (!/^[A-Z]{4,12}$/.test(w)) throw new Error(`Bad word search word: ${w}`);
}
function occurrences(grid, word) {
  let n = 0;
  for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) for (const [dr, dc] of DIRS) {
    let k = 0;
    while (k < word.length) {
      const rr = r + dr * k, cc = c + dc * k;
      if (rr < 0 || cc < 0 || rr >= SIZE || cc >= SIZE || grid[rr][cc] !== word[k]) break;
      k++;
    }
    if (k === word.length) n++;
  }
  return n;
}
function makeSearch(words) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const grid = Array.from({ length: SIZE }, () => Array(SIZE).fill(''));
    const placed = [];
    let ok = true;
    for (const word of words.slice().sort((a, b) => b.length - a.length)) {
      let done = false;
      for (let t = 0; t < 400 && !done; t++) {
        const [dr, dc] = DIRS[Math.floor(rand() * DIRS.length)];
        const r = Math.floor(rand() * SIZE), c = Math.floor(rand() * SIZE);
        const er = r + dr * (word.length - 1), ec = c + dc * (word.length - 1);
        if (er < 0 || ec < 0 || er >= SIZE || ec >= SIZE) continue;
        let fits = true;
        for (let k = 0; k < word.length; k++) {
          const ch = grid[r + dr * k][c + dc * k];
          if (ch && ch !== word[k]) { fits = false; break; }
        }
        if (!fits) continue;
        for (let k = 0; k < word.length; k++) grid[r + dr * k][c + dc * k] = word[k];
        placed.push({ word, r, c, dr, dc });
        done = true;
      }
      if (!done) { ok = false; break; }
    }
    if (!ok) continue;
    for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) if (!grid[r][c]) grid[r][c] = randomLetter().toUpperCase();
    // Every word must appear exactly once so there is only one right answer per word.
    if (placed.every((p) => occurrences(grid, p.word) === 1)) {
      return { grid: grid.map((row) => row.join('')), words: placed.sort((a, b) => a.word.localeCompare(b.word)) };
    }
  }
  throw new Error('Could not build a word search');
}
const themeOrder2 = shuffle(themes.map((_, i) => i));
const searchDays = [];
for (let d = 0; d < days; d++) {
  const theme = themes[themeOrder2[d % themes.length]];
  // Palindromes (e.g. LEVEL) would appear twice in a grid, so they are skipped.
  const picked = shuffle(theme.words.filter((w) => w !== [...w].reverse().join(''))).slice(0, 8);
  const puzzle = makeSearch(picked);
  searchDays.push({ theme: theme.name, size: SIZE, ...puzzle });
}
fs.writeFileSync(path.join(dir, 'wordsearch.json'), JSON.stringify({ days: searchDays }));

fs.writeFileSync(path.join(dir, 'unscramble.json'), JSON.stringify({ days: out }, null, 2));
console.log(`wordle: ${days} days; wordsearch: ${days} days; unscramble: ${days} days x 11 words; worst bonus alternates: ${worstBonusAlt}`);
