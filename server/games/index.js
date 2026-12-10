'use strict';
const wordle = require('./wordle');
const unscramble = require('./unscramble');
const wordsearch = require('./wordsearch');
const riddle = require('./riddle');

const games = [wordle, unscramble, wordsearch, riddle];
const byId = Object.fromEntries(games.map((g) => [g.id, g]));

// Picks the content for a puzzle day (written content loops when it runs out).
// Riddles come from the database; null means nothing is queued for that day.
function contentFor(game, day, ctx) {
  const { contentIndex } = require('../schedule');
  const { content } = ctx;
  if (game.id === 'wordle') {
    const custom = ctx.db ? require('../wordlewords').customWordFor(ctx.db, day) : null;
    return custom || content.wordle[contentIndex(day, content.wordle.length)];
  }
  if (game.id === 'unscramble') return content.unscramble[contentIndex(day, content.unscramble.length)];
  if (game.id === 'wordsearch') return content.wordsearch[contentIndex(day, content.wordsearch.length)];
  if (game.getContent) return game.getContent(day, ctx);
  return null;
}

module.exports = { games, byId, contentFor };
