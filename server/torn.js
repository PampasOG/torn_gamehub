'use strict';
const config = require('./config');

class TornError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// Torn API error codes worth explaining to the player.
const ERROR_TEXT = {
  2: 'That API key is not valid.',
  5: 'Torn is rate limiting this key. Try again in a minute.',
  8: 'Torn temporarily blocked this IP. Try again later.',
  9: 'The Torn API is disabled right now. Try again later.',
  10: 'That key belongs to a player who cannot use the API (e.g. in federal jail).',
  13: 'That key has been disabled because its owner was inactive.',
  16: 'That key does not have enough access. Create a Public (or higher) key.',
  18: 'That key has been paused by its owner.',
};

function pick(o, ...keys) {
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
}

// Accepts the v1 shape ({player_id, name, faction:{faction_id, faction_name}}) and a v2-style
// shape ({profile:{id, name, faction:{id, name}}}) so a Torn API change does not lock everyone out.
function normaliseProfile(body) {
  const p = body && body.profile && typeof body.profile === 'object' ? body.profile : body;
  const id = Number(pick(p, 'player_id', 'id'));
  const name = pick(p, 'name');
  const f = pick(p, 'faction') || {};
  const factionId = Number(pick(f, 'faction_id', 'id') ?? pick(p, 'faction_id') ?? 0) || 0;
  const factionName = String(pick(f, 'faction_name', 'name') ?? pick(p, 'faction_name') ?? '');
  if (!Number.isFinite(id) || id <= 0 || !name) throw new TornError('Unexpected response from Torn.', 502);
  return { id, name: String(name), factionId, factionName };
}

// The key is only held in memory for this single call. It is never logged or stored.
async function fetchProfile(apiKey, fetchImpl = fetch) {
  const url = `${config.tornApiBase}/user/?selections=profile&comment=TornFactionGames&key=${encodeURIComponent(apiKey)}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  let res;
  try {
    res = await fetchImpl(url, { signal: ctl.signal, headers: { accept: 'application/json' } });
  } catch (e) {
    throw new TornError('Could not reach the Torn API. Try again shortly.', 502);
  } finally {
    clearTimeout(timer);
  }
  let body;
  try {
    body = await res.json();
  } catch (e) {
    throw new TornError('Unexpected response from Torn.', 502);
  }
  if (body && body.error) {
    const code = body.error.code;
    throw new TornError(ERROR_TEXT[code] || 'Torn rejected that key.', code === 2 ? 401 : 400);
  }
  return normaliseProfile(body);
}

// Looks up a faction by ID with the given key (public info only). The key is used once and never kept.
async function fetchFaction(factionId, apiKey, fetchImpl = fetch) {
  if (!/^\d{1,9}$/.test(String(factionId))) throw new TornError('Enter a faction ID (numbers only).');
  const url = `${config.tornApiBase}/faction/${factionId}?selections=basic&comment=TornFactionGames&key=${encodeURIComponent(apiKey)}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  let body;
  try {
    const res = await fetchImpl(url, { signal: ctl.signal, headers: { accept: 'application/json' } });
    body = await res.json();
  } catch (e) {
    throw new TornError('Could not reach the Torn API. Try again shortly.', 502);
  } finally {
    clearTimeout(timer);
  }
  if (body && body.error) throw new TornError(ERROR_TEXT[body.error.code] || `Torn said: ${body.error.error || 'error'}`, 400);
  const b = body && body.basic && typeof body.basic === 'object' ? body.basic : body;
  const name = pick(b, 'name');
  if (!name) throw new TornError('Torn did not return a faction for that ID.', 404);
  const members = pick(b, 'members');
  return {
    id: Number(pick(b, 'ID', 'id') ?? factionId),
    name: String(name),
    tag: pick(b, 'tag') ? String(pick(b, 'tag')) : '',
    members: members && typeof members === 'object' ? Object.keys(members).length : (Number(members) || null),
  };
}

function isFactionAllowed(profile, allowed = config.allowedFactions) {
  if (!allowed.length) return false; // closed by default
  const name = profile.factionName.trim().toLowerCase();
  return allowed.some((entry) => {
    if (/^\d+$/.test(entry)) return Number(entry) === profile.factionId;
    return name !== '' && entry.toLowerCase() === name;
  });
}

// Public item list (names to ids) so cache weapons can show their picture. The key is used once and not kept.
async function fetchItems(apiKey, fetchImpl = fetch) {
  const url = `${config.tornApiBase}/torn/?selections=items&comment=TornFactionGames&key=${encodeURIComponent(apiKey)}`;
  const res = await fetchImpl(url, { headers: { accept: 'application/json' } });
  const body = await res.json();
  return body && !body.error && body.items && typeof body.items === 'object' ? body.items : null;
}

module.exports = { fetchItems, fetchFaction, fetchProfile, normaliseProfile, isFactionAllowed, TornError };
