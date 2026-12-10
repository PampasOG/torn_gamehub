'use strict';
// Builds content/cache.json from compact tables copied from the Torn wiki (Weapon, Melee and Weapon_Bonus pages).
const fs = require('fs');
const path = require('path');

// cat | name | dmgMin | accMin   (stats are the wiki base minimums; cache weapons roll up to +15 above these)
const W = {
  small: `PS|Beretta 92FS|48|51
PS|Beretta M9|36|54
PS|Cobra Derringer|61|53
PS|Desert Eagle|59|36
PS|Fiveseven|52|49
PS|Glock 17|28|53
PS|Lorcin 380|27|41
PS|Luger|35|48
PS|Magnum|55|38
PS|Qsz-92|62|53
PS|Raven MP25|29|52
PS|Ruger 57|32|56
PS|S&W Revolver|42|54
PS|Springfield 1911|33|57
PS|Taurus PT92|30|57
PS|USP|44|58
SM|9mm Uzi|65|43
SM|AK74U|46|41
SM|BT MP9|61|55
SM|Bushmaster Carbon 15|50|57
SM|MP 40|37|41
SM|MP5 Navy|45|51
SM|MP5k|42|52
SM|P90|48|51
SM|Skorpion|40|54
SM|Thompson|39|43
SM|TMP|38|45`,
  medium: `RF|AK-47|56|52
RF|ArmaLite M-15A4|68|57
RF|Enfield SA-80|63|55
RF|Heckler & Koch SL8|60|46
RF|M16 A2 Rifle|61|47
RF|M4A1 Colt Carbine|55|47
RF|SIG 552|69|50
RF|SKS Carbine|46|47
RF|Steyr AUG|64|45
RF|Tavor TAR-21|65|52
RF|Vektor CR-21|50|48
RF|XM8 Rifle|50|56
SG|Benelli M1 Tactical|39|65
SG|Benelli M4 Super|59|55
SG|Blunderbuss|46|24
SG|Ithaca 37|49|62
SG|Jackhammer|69|52
SG|Mag 7|56|62
SG|Sawed-Off Shotgun|41|63`,
  heavy: `MG|M249 SAW|67|41
MG|Minigun|72|28
MG|Negev NG-5|69|35
MG|PKM|76|49
MG|Stoner 96|69|49
HA|Milkor MGL|74|39
HA|China Lake|72|39
HA|SMAW Launcher|75|39`,
  melee: `CL|Axe|34|52
CL|Baseball Bat|16|57
CL|Bo Staff|13|55
CL|Cricket Bat|18|42
CL|Crowbar|20|52
CL|Flail|71|28
CL|Frying Pan|19|43
CL|Golf Club|29|59
CL|Hammer|17|55
CL|Knuckle Dusters|11|62
CL|Lead Pipe|26|33
CL|Metal Nunchaku|61|60
CL|Wooden Nunchaku|22|59
CL|Wushu Double Axes|53|51
SL|Bone Saw|54|52
SL|Chain Whip|31|52
SL|Claymore Sword|57|49
SL|Cleaver|51|56
SL|Guandao|63|35
SL|Kama|35|55
SL|Katana|52|55
SL|Kodachi|62|56
SL|Leather Bullwhip|27|52
SL|Naval Cutlass|64|52
SL|Samurai Sword|58|52
SL|Scimitar|40|58
SL|Yasukuni Sword|65|49
PI|Butterfly Knife|24|55
PI|Dagger|28|60
PI|Diamond Bladed Knife|60|62
PI|Ice Pick|51|60
PI|Kitchen Knife|25|55
PI|Macana|57|65
PI|Meat Hook|62|39
PI|Ninja Claws|39|51
PI|Pair of High Heels|40|63
PI|Pen Knife|21|45
PI|Sai|29|52
PI|Spear|38|48
PI|Swiss Army Knife|23|52
PI|Twin Tiger Hooks|50|53`,
};

// name | categories | yellow | orange | red | unit
const B = `Achilles|PI,PS,RF|50-73|75-112|113-169|%
Assassinate|PI,PS,RF|50-70|70-100|100-148|%
Backstab|PI|30-43|37-64|44-96|% chance
Berserk|SL|20-35|36-58|60-88|%
Bleed|PI,SG,SL|20-30|31-46|48-72|% chance
Blindside|SG|25-39|40-62|73-97|%
Bloodlust|SL|10-12|12-15|15-19|%
Comeback|SM|50-70|70-99|102-138|%
Conserve|MG,RF,SM|25-30|30-37|38-49|%
Cripple|HA,SG|20-29|29-41|43-63|% chance
Crusher|CL|50-74|75-108|114-171|%
Cupid|PI,PS,RF|50-74|75-110|113-168|%
Deadeye|PI,PS,RF,MG|25-45|45-74|75-123|%
Deadly|SG|2-3|4-6|7-10|% chance
Disarm|CL,PI,PS,RF,SL|3-5|5-9|9-15|turns
Double-edged|SL|10-16|16-24|25-40|% chance
Double Tap|PS|15-24|24-36|38-57|% chance
Empower|PI,CL,SL|50-89|90-147|152-245|%
Eviscerate|PI,SG,SL|15-19|19-25|25-34|%
Execute|PS|15-18|18-22|23-30|% life
Expose|PS,RF,SG,SL|7-9|10-14|14-21|%
Finale|HA|10-12|12-15|13-18|%
Focus|RF|15-19|19-24|25-35|%
Frenzy|CL,PI,SL|5-7|7-10|10-14|%
Fury|CL,PI,SL|10-16|16-24|25-40|% chance
Grace|SL|20-36|36-55|60-84|%
Home Run|CL|50-59|60-74|71-93|% chance
Motivation|CL,PS,SL,SM|15-19|19-25|25-35|% chance
Paralyze|HA|5-8|8-12|13-18|% chance
Parry|SL|50-60|60-74|71-95|% chance
Penetrate|MG,PI,RF|25-30|30-37|38-49|%
Plunder|CL,PI,SL|20-26|26-35|35-50|%
Powerful|CL,HA,RF,SM,SG,MG|15-22|22-32|33-50|%
Proficience|SM|20-28|28-39|40-59|%
Puncture|MG,PI,RF|15-20|20-27|28-38|% chance
Quicken|PS,SL,SM|50-89|90-149|150-245|%
Rage|CL,PI,SL|4-6|4-11|11-18|% chance
Revitalize|SM|10-13|13-17|18-24|% chance
Roshambo|CL|50-73|75-107|113-160|%
Slow|CL,PI,SM|20-29|29-42|43-64|% chance
Smurf|MG|1-1|2-3|3-5|% per level
Specialist|MG,PS,RF,SM,SG,HA|20-28|28-39|40-59|%
Stricken|HA|30-43|44-63|74-99|%
Stun|CL,HA,SG|10-16|16-25|25-40|% chance
Suppress|MG|25-32|32-42|43-51|% chance
Sure Shot|RF|3-4|5-8|8-12|% chance
Throttle|PS,RF,SG,SL,SM|50-74|75-111|113-170|%
Warlord|HA,RF,SG,SM,MG|15-20|20-27|28-45|%
Weaken|PI,RF,SG,SL|20-29|29-42|43-63|% chance
Wind-up|CL,PI,SL|125-145|145-174|175-221|%
Wither|PI,PS,SM|20-29|29-42|43-64|% chance`;

const rng = (s) => s.split('-').map(Number);
const out = { caches: {}, bonuses: [] };
for (const [cache, txt] of Object.entries(W)) {
  out.caches[cache] = txt.split('\n').map((l) => { const [cat, name, d, a] = l.split('|'); return { cat, name, dmg: +d, acc: +a }; });
}
out.bonuses = B.split('\n').map((l) => { const [name, cats, y, o, r, unit] = l.split('|'); return { name, cats: cats.split(','), y: rng(y), o: rng(o), r: rng(r), unit }; });
for (const [c, ws] of Object.entries(out.caches)) for (const w of ws) if (!out.bonuses.some((b) => b.cats.includes(w.cat))) throw new Error(`${c}/${w.name}: no bonus for ${w.cat}`);
fs.writeFileSync(path.join(__dirname, '..', 'content', 'cache.json'), JSON.stringify(out));
console.log('ok', Object.entries(out.caches).map(([k, v]) => `${k}:${v.length}`).join(' '), out.bonuses.length, 'bonuses');
