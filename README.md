# Faction Games

Daily puzzle games and leaderboards for a Torn City faction. Players log in with their Torn API key, which is used once to read their name and faction and is never stored.

## How it plays

- **One game drops every 6 hours** (starting at 00:00 TCT on `START_DATE`). Each cycle of four drops releases every game once, in a shuffled order (secret shuffle seeded from `SCHEDULE_SEED`, falling back to `IP_SALT`), so nobody knows which game is next. Players see a countdown to the next drop. Set `SCHEDULE_SHUFFLE=0` for a fixed order.
- Players get a **Rotate** button on the Unscrambler tiles and a **Rotate grid** button on the Word Search. Admins can **Rotate queue** on Riddles and Wordle words to send the next answer to the back of the line.
- **Admin tools** (anyone in `ADMIN_IDS`): **Schedule** (drop any game now, which restarts the 6 hour clock from that moment; drop all four at once for testing; see the upcoming order; reset test results), **Riddles**, **Wordle words** (add extra five letter answers such as usernames; they are used first, one per day, and count as valid guesses), **Factions** (look a faction ID up with Torn to confirm its name before allowing it, and see who has logged in per faction) (add or remove allowed factions without touching the server; admins can always log in), **Players** (clear one player's scores if you suspect cheating; the players behind them move up), **Ideas inbox** (read and answer what members send from the Ideas tab), and **Anti-cheat** (fast finishes, heavy guessing, repeated one-guess Wordles).
- All four games are live: **Torn Wordle** (slot 1), **Unscrambler** (slot 2), **Torn Word Search** (slot 3) and the **Daily Riddle** (slot 4).
- Branded as The Next Level Games (black, red and white with forge embers).
- **Riddles are typed in by admins** (anyone in `ADMIN_IDS`): open **Admin > Riddles**, add them one at a time or paste many (`question ||| answer1 ; answer2 ||| hint`, one per line). One releases per day in queue order. Add 10 or more before launch; the page warns when fewer than 7 are queued. Released riddles can be edited but not deleted.
- **Points** go to the first finishers of each puzzle: 1st 10, 2nd 6, 3rd 3, everyone else 1.
- **Only your first finish per game per week scores.** After that, replays do not take a rank slot away from anyone else. The next player who can still score is ranked as if you were not there. A week runs Monday to Sunday (TCT) by the day the puzzle released.
- **Unscrambler:** words 1-5 are plain scrambles, 6-9 hide 2 decoy letters, word 10 hides 4. Any valid five letter word that can be made from the tiles is accepted. After word 10 a **bonus round** shows 15 tiles (10 decoys): finding a word is worth +5. Bonus tries are capped at 10 a day. By default the +5 only pays when that day's finish also scored (`BONUS_RULE=counted`); set `BONUS_RULE=always` to pay every bonus.
- **Leaderboards:** weekly / monthly / all-time points (the main board), a monthly activity board (completions and attempts per game, including finishes that scored nothing), and fun boards (fastest solves, fewest guesses, streaks, bonus hunters).
- **Anti-cheat:** every submission is logged with a timestamp and a hashed IP. `/admin` (for IDs in `ADMIN_IDS`) flags suspiciously fast finishes, several accounts on one network, heavy guessing, and repeated one-guess Wordles. These are signals, not proof.

## Server setup (Proxmox)

1. **Create the container** (Debian, unprivileged, 1 core, 1 GB RAM, 8 GB disk, `nesting` and `keyctl` enabled under Options > Features so Docker works). Start it and open its console.
2. **Install Docker and git:**
   ```
   apt update && apt install -y curl git
   curl -fsSL https://get.docker.com | sh
   ```
3. **Give the container read access to this repo** with a deploy key:
   ```
   ssh-keygen -t ed25519 -N "" -f ~/.ssh/torn_games_deploy
   cat ~/.ssh/torn_games_deploy.pub
   ```
   Copy that line into GitHub: repo > Settings > Deploy keys > Add deploy key (leave "Allow write access" off). Then:
   ```
   printf 'Host github.com\n  IdentityFile ~/.ssh/torn_games_deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config
   git clone git@github.com:OWNER/REPO.git /opt/torn-games
   ```
4. **Configure:**
   ```
   cd /opt/torn-games
   cp .env.example .env
   nano .env            # set ALLOWED_FACTIONS, ADMIN_IDS, IP_SALT (openssl rand -hex 24), START_DATE
   mkdir -p data && chown 1000:1000 data
   docker compose up -d --build
   curl -s localhost:3000/api/health
   ```

## Reaching it from outside (Tailscale Funnel)

Funnel gives a public `https://NAME.TAILNET.ts.net` address without opening any ports on your router. Faction members do not need Tailscale.

```
curl -fsSL https://tailscale.com/install.sh | sh
echo 'FLAGS="--tun=userspace-networking"' >> /etc/default/tailscaled   # works in an unprivileged container
systemctl restart tailscaled
tailscale up --hostname=torn-games
```

Then in the Tailscale admin console enable **MagicDNS** and **HTTPS Certificates** (DNS page). Start the funnel:

```
tailscale funnel --bg 3000
tailscale funnel status
```

If it says Funnel is not enabled for your tailnet, open the link it prints and approve it. The status command shows your public URL; share that with the faction.

## Updating

Push changes to GitHub, then on the server:

```
cd /opt/torn-games && ./update.sh
```

## More puzzle weeks

Three weeks (21 days) are included. After the last day the content loops. To make more:

```
npm install
node scripts/build-content.js 42     # 6 weeks; earlier days stay identical
git add content && git commit -m "More puzzles" && git push
```

The same seed always gives the same puzzles, and asking for more days never changes earlier ones (do not edit `content/torn-words.json` between runs). Both Wordle answers and Unscrambler words come only from `content/torn-words.json` (147 five-letter Torn words). Wordle never repeats an answer, so it needs at least as many words as days; the Unscrambler uses 11 a day, cycles through the list, and never repeats a word within a day. Add more Torn words to that file (five letters each) before generating more than about 140 days.

## Adding games 3 and 4

Each game is one file in `server/games/` with `initialState`, `view` and `submit` (see `wordle.js`), registered in `server/games/index.js`. Scoring, ranking, logging and leaderboards are shared, so a new game only needs its own rules, content and screen in `public/app.js`.

## Notes

- Data lives in `data/torn-games.db` (SQLite). Back it up with `cp` while the app is stopped or with `sqlite3 data/torn-games.db ".backup backup.db"`.
- Torn asks apps to say how they use API keys: the login page states the key is only used to read name and faction and is never stored.
- Run the tests with `npm test`.

## Degen Center (novelty games)

Always-open fun game under **Novelty**. It never affects points or leaderboards.

- 10 opens per week of each cache (small, medium, heavy, melee), resetting Monday TCT.
- Hidden odds 100 : 10 : 1 (Yellow / Orange / Red), no pity. Yellow always has 1 bonus, Orange has a 5% chance of a second, Red 35%.
- Weapons, bonus categories and Yellow/Orange/Red value ranges come from the Torn wiki and live in `scripts/build-cache.js` (run `node scripts/build-cache.js` to rebuild `content/cache.json`). Cache weapons roll damage and accuracy up to +15 over the base minimum. The Heavy and Melee pools are best-effort from the wiki tables.
- Every pull is kept in **My pulls**. Only pulls from the current week can be displayed; others can then vote (not on their own). The most-voted display each week is Degen of the Week.
- Weapon pictures load from torn.com using item ids fetched once from the public item list at a player's login (the key is never stored).
- Each pull can roll a camo (about 60% do): 12 designed skins (Urban Ash, Woodland Rot, Desert Dust, Arctic Whiteout, Crimson Tiger, Forge Fire, Toxic Spill, Midnight Hex, Tornado Alley, Blood Moon, Gold Rush, and the rare Pampas Fox) with a CS-style wear float and tier (Factory New to Battle-Scarred). Opening plays a scrolling reel that lands on the real, server-rolled pull.
- Also in the Degen Center: Heads or Tails and Rock Paper Scissors against the house, each with best-streak, most-wins and most-played leaderboards. Nothing here affects points.

### Saving the weapon pictures (optional, recommended)

Run once on the server so the site serves its own copies instead of loading them from Torn each time:

```
cd /opt/torn_gamehub
read -rsp "Torn API key: " TORN_KEY; echo
docker run --rm -v "$PWD":/work -w /work -e TORN_KEY node:22-slim node scripts/fetch-weapon-images.js
unset TORN_KEY
docker compose up -d --build
```

Pictures land in `public/weapons/` (not committed). Any weapon without a saved picture falls back to Torn's image, then to its name.
