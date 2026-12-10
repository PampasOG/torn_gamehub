'use strict';
// Word unscrambler: 10 words (5 plain, 4 with 2 decoy letters, 1 with 4) then a 10-decoy bonus.
const { UserError } = require('./wordle');

const WORDS = 10;
const BONUS_TRIES = 10;

function counts(s) {
  const c = {};
  for (const ch of s) c[ch] = (c[ch] || 0) + 1;
  return c;
}

function canBuild(word, tiles) {
  const have = counts(tiles.join(''));
  for (const ch of word) {
    if (!have[ch]) return false;
    have[ch]--;
  }
  return true;
}

module.exports = {
  id: 'unscramble',
  slot: 2,
  name: 'Unscrambler',
  blurb: 'Ten scrambled words, some hiding decoy letters, plus a brutal bonus round.',
  UserError,
  WORDS,
  BONUS_TRIES,

  initialState: () => ({ idx: 0, solved: [], bonusTries: 0, bonusSolved: false }),

  view(state, content, play) {
    const finished = !!play.finished_at;
    const current = !finished ? content.words[state.idx] : null;
    return {
      type: 'unscramble',
      total: WORDS,
      index: state.idx,
      solved: state.solved,
      current: current ? { letters: current.letters, extra: current.extra } : null,
      finished,
      bonus: finished
        ? {
            letters: content.bonus.letters,
            tries: state.bonusTries,
            maxTries: BONUS_TRIES,
            solved: state.bonusSolved,
            word: state.bonusSolved ? state.bonusWord : null,
          }
        : null,
    };
  },

  // Any dictionary word that can be built from the tiles counts, so valid alternatives are never rejected.
  submit(state, input, content, ctx) {
    const word = String(input || '').toLowerCase().trim();
    if (!/^[a-z]{5}$/.test(word)) throw new UserError('Answers are five letters.');
    const finished = state.idx >= WORDS;

    if (finished) {
      if (state.bonusSolved) throw new UserError('Bonus already found.', 409);
      if (state.bonusTries >= BONUS_TRIES) throw new UserError('No bonus tries left today.', 409);
      // Every bonus submission uses up a try, so the bonus cannot be brute forced.
      const next = { ...state, bonusTries: state.bonusTries + 1 };
      if (!canBuild(word, content.bonus.letters)) return { state: next, correct: false, bonus: true, message: 'Use only the letters shown.' };
      if (!ctx.valid.has(word)) return { state: next, correct: false, bonus: true, message: 'Not in the word list.' };
      next.bonusSolved = true;
      next.bonusWord = word;
      return { state: next, correct: true, bonus: true, finished: false };
    }

    const tiles = content.words[state.idx].letters;
    if (!canBuild(word, tiles)) throw new UserError('Use only the letters shown.');
    if (!ctx.valid.has(word)) return { state, rejected: true, message: 'Not in the word list.' };
    const next = { ...state, idx: state.idx + 1, solved: [...state.solved, word] };
    return { state: next, correct: true, finished: next.idx >= WORDS };
  },
};
