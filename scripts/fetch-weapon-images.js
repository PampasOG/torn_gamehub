'use strict';
// One-off: downloads the picture of every cache weapon into public/weapons so the site serves its own copies.
// Usage (key is read from the environment so it never lands in shell history):  TORN_KEY=... node scripts/fetch-weapon-images.js
const fs = require('fs');
const path = require('path');
const data = require('../content/cache.json');

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const key = process.env.TORN_KEY;
if (!/^[A-Za-z0-9]{16}$/.test(key || '')) { console.error('Set TORN_KEY to a 16 character Torn API key (public is enough).'); process.exit(1); }
const out = path.join(__dirname, '..', 'public', 'weapons');

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const res = await fetch(`https://api.torn.com/torn/?selections=items&comment=TornFactionGames&key=${key}`);
  const body = await res.json();
  if (body.error) { console.error('Torn said:', body.error.error); process.exit(1); }
  const byName = {};
  for (const [id, it] of Object.entries(body.items || {})) byName[norm(it.name)] = Number(id);
  const names = [...new Set(Object.values(data.caches).flat().map((w) => w.name))];
  const missing = [];
  let ok = 0;
  for (const name of names) {
    const id = byName[norm(name)];
    const file = path.join(out, `${norm(name)}.png`);
    if (!id) { missing.push(`${name} (no item with that name)`); continue; }
    if (fs.existsSync(file) && fs.statSync(file).size > 500) { ok++; continue; }
    try {
      const img = await fetch(`https://www.torn.com/images/items/${id}/large.png`);
      if (!img.ok) throw new Error(`HTTP ${img.status}`);
      fs.writeFileSync(file, Buffer.from(await img.arrayBuffer()));
      ok++;
    } catch (e) { missing.push(`${name} (${e.message})`); }
  }
  console.log(`Saved ${ok} of ${names.length} weapon pictures to public/weapons.`);
  if (missing.length) console.log('Missing:\n - ' + missing.join('\n - '));
})().catch((e) => { console.error(e.message); process.exit(1); });
