'use strict';
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'content');
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));

function load() {
  const dictionary = read('words5.json');
  const wordle = read('wordle.json').days;
  const unscramble = read('unscramble.json').days;
  const wordsearch = read('wordsearch.json').days;
  const valid = new Set(dictionary);
  // Every answer is always an acceptable word, even if the dictionary lacks it (e.g. "xanax").
  for (const w of wordle) valid.add(w);
  for (const d of unscramble) {
    for (const x of d.words) valid.add(x.answer);
    valid.add(d.bonus.answer);
  }
  return { valid, wordle, unscramble, wordsearch };
}

module.exports = { load };
