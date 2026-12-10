'use strict';
const config = require('./config');
const { open, defaultFile } = require('./db');
const { load } = require('./content');
const { createApp } = require('./app');

if (!config.allowedFactions.length) {
  console.warn('NOTE: ALLOWED_FACTIONS is empty. Only ADMIN_IDS can log in until factions are added on the Admin > Factions page.');
}
if (config.ipSalt === 'change-me') console.warn('WARNING: set IP_SALT in .env to a random string.');

const db = open(defaultFile());
const app = createApp({ db, content: load() });
app.listen(config.port, '0.0.0.0', () => {
  console.log(`Torn games listening on :${config.port} (puzzle day 0 = ${config.startDate} TCT)`);
});
