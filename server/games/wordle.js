'use strict';
// Torn themed Wordle: 5 letters, 6 guesses. Answers never leave the server.
const MAX_GUESSES = 6;

class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// c = correct spot, p = present elsewhere, a = absent. Standard two-pass evaluation.
function evaluate(guess, answer) {
  const res = Array(5).fill('a');
  const left = {};
  for (let i = 0; i < 5; i++) {
    if (guess[i] === answer[i]) res[i] = 'c';
    else left[answer[i]] = (left[answer[i]] || 0) + 1;
  }
  for (let i = 0; i < 5; i++) {
    if (res[i] === 'c') continue;
    if (left[guess[i]] > 0) {
      res[i] = 'p';
      left[guess[i]]--;
    }
  }
  return res.join('');
}

module.exports = {
  id: 'wordle',
  slot: 1,
  name: 'Torn Wordle',
  blurb: 'Guess the Torn-themed five letter word in six tries.',
  UserError,
  evaluate,
  MAX_GUESSES,

  initialState: () => ({ guesses: [] }),

  view(state, _content, play) {
    return {
      type: 'wordle',
      maxGuesses: MAX_GUESSES,
      guesses: state.guesses,
      solved: !!play.finished_at,
      failed: !!play.failed,
      answer: play.failed ? state.answer || null : null,
    };
  },

  // Returns { state, correct, rejected?, finished, failed, message }
  submit(state, input, content, ctx) {
    if (state.done) throw new UserError('You have already finished this puzzle.', 409);
    const guess = String(input || '').toLowerCase().trim();
    if (!/^[a-z]{5}$/.test(guess)) throw new UserError('Guesses must be five letters.');
    if (!ctx.valid.has(guess)) return { state, rejected: true, message: 'Not in the word list.' };
    const answer = content;
    const pattern = evaluate(guess, answer);
    const next = { ...state, guesses: [...state.guesses, { word: guess, pattern }] };
    const solved = guess === answer;
    const failed = !solved && next.guesses.length >= MAX_GUESSES;
    if (solved || failed) next.done = true;
    if (failed) next.answer = answer;
    return { state: next, correct: solved, finished: solved, failed, pattern };
  },
};
