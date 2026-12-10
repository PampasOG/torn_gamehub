'use strict';
// Torn word search: find every hidden word. Word positions never leave the server.
const { UserError } = require('./wordle');

function line(r1, c1, r2, c2) {
  const dr = Math.sign(r2 - r1), dc = Math.sign(c2 - c1);
  const len = Math.max(Math.abs(r2 - r1), Math.abs(c2 - c1)) + 1;
  const straight = r1 === r2 || c1 === c2 || Math.abs(r2 - r1) === Math.abs(c2 - c1);
  return { dr, dc, len, straight };
}

module.exports = {
  id: 'wordsearch',
  slot: 3,
  name: 'Torn Word Search',
  blurb: 'Find the hidden Torn words in the grid. Fastest to find them all wins.',
  UserError,
  maxMisses: 80,

  initialState: () => ({ found: [] }),

  view(state, content, play) {
    return {
      type: 'wordsearch',
      theme: content.theme,
      size: content.size,
      grid: content.grid,
      words: content.words.map((w) => w.word),
      found: state.found,
      solved: !!play.finished_at,
    };
  },

  submit(state, input, content) {
    const i = input || {};
    const n = content.size;
    const ok = ['r1', 'c1', 'r2', 'c2'].every((k) => Number.isInteger(i[k]) && i[k] >= 0 && i[k] < n);
    if (!ok) throw new UserError('Pick two cells inside the grid.');
    const { straight, len } = line(i.r1, i.c1, i.r2, i.c2);
    if (len < 2) throw new UserError('Pick two different cells.');
    if (!straight) return { state, correct: false, message: 'Words run in straight lines.' };

    const hit = content.words.find((w) => {
      const er = w.r + w.dr * (w.word.length - 1), ec = w.c + w.dc * (w.word.length - 1);
      return (w.r === i.r1 && w.c === i.c1 && er === i.r2 && ec === i.c2) || (w.r === i.r2 && w.c === i.c2 && er === i.r1 && ec === i.c1);
    });
    if (!hit) return { state, correct: false, message: 'Not a hidden word.' };
    if (state.found.some((f) => f.word === hit.word)) return { state, rejected: true, message: 'Already found.' };

    const er = hit.r + hit.dr * (hit.word.length - 1), ec = hit.c + hit.dc * (hit.word.length - 1);
    const next = { ...state, found: [...state.found, { word: hit.word, r1: hit.r, c1: hit.c, r2: er, c2: ec }] };
    const finished = next.found.length === content.words.length;
    return { state: next, correct: true, finished, message: `Found ${hit.word}!` };
  },
};
