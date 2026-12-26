# IPL 2027 League

A private auction and fantasy league site for a group of friends, in the style of auctionroom.in.

- **Auction room:** the host creates a league and shares a 5-letter code. Friends join from their phones and bid live with a timer. The site checks purses, squad size, the overseas limit and keeps ₹20 L back for every empty slot. Unsold players can be nominated for a re-auction at half their base price. The host can pause, sell now, undo the last sale, or record bids called out loud.
- **Fantasy league:** after the auction each team picks a captain (2×) and vice-captain (1.5×). Points use the Dream11 T20 system and come from free Cricsheet scorecards. A scheduled job updates them a few times a day in the IPL season. Leaderboard, match-by-match points and every player's season total are shown to everyone.
- **Host settings:** purse, squad size, timer, overseas limit, auction order (random, big names first, role sets or IPL team sets), bid step, minimum players per role, captain and vice-captain multipliers. The host can change them in the waiting room until the auction starts.
- **Auction screen:** IPL team colours, a timer ring, SOLD and UNSOLD banners, sounds and vibration (outbid, last 3 seconds, sold), quick bids or any amount, your max bid and what your squad still needs, players coming up next, a sales log and the biggest buys.
- **League extras:** chat with quick reactions, each team's colour and emoji badge, a second leaderboard view that counts only each team's top N scorers per match (anyone can change N), rank arrows after each match day, sharing a squad on WhatsApp, and who is online (tap the count at the top).
- **Player analysis:** a fair price for every player (the money all teams have left, shared over the players still to come by the points each should score), his rank in his role, his form, and how often he scores 40+. Players can be sorted by any of these, and each squad shows where it ranks for strength. `js/analysis.js` has the formula. The points come from all his T20s since January 2025 (`scripts/build_value.py`, saved in `data/value.json`): an IPL game counts most, points from other leagues are scaled by how players who did both compare, and players with few games are pulled towards a low price. One update moves a player's points by 8% at most. The season market still uses IPL games only.
- **Highlights:** each player card shows a few lines on what stands out, good and bad, such as his rank for powerplay economy in one tournament. `scripts/build_analysis.py` works them out from every ball in Cricsheet's archive, by phase, match, tournament and season; `scripts/verify_analysis.py` recounts each one with separate code. Nothing is ranked or rated on less than 10 overs bowled or 60 balls faced in that phase (12 overs or 100 balls for a whole innings), over at least 5 innings for ranks; "how often" lines need 10 innings. The `Update player highlights` job runs both once a week. Players are matched by Cricsheet person id in `scripts/person_ids.json`; add new players there (`null` means Cricsheet has no match of theirs).

Everything runs on free services, with no card needed:

| Part | Service | Free limit |
|---|---|---|
| Website | GitHub Pages (public repo) | Unlimited for a small site |
| Live auction data | Firebase Realtime Database, Spark plan | 1 GB stored, 10 GB a month, 100 phones at once |
| Scorecards | Cricsheet (cricsheet.org) | Free ball-by-ball data |
| Missing T20 scorecards | Highlightly (highlightly.net) | Free, 100 requests a day; fetched daily by `fetch-scorecards.yml`, key in the `HIGHLIGHTLY_KEY` secret |
| Points update | GitHub Actions (public repo) | Free on public repos |

## Try it without any setup

Serve the folder and open it in a browser:

```
python3 -m http.server 8000
```

Then open http://localhost:8000. With no Firebase config the site runs in demo mode on one device. Open the league in a second tab to play as a friend.

## Put it online (about 15 minutes)

1. **Firebase:** go to console.firebase.google.com, add a project (Analytics off), then Build → Realtime Database → Create database (any location, start in locked mode). In the Rules tab paste the contents of `database.rules.json` and publish. Then Project settings → Your apps → Web app (`</>`), register it, and copy the `firebaseConfig` it shows. The Spark plan is free and asks for no card.
2. **Config:** paste that config into `js/config.js` in place of `null`. Make sure it includes `databaseURL`. This config is not a secret; it only points the site at your database.
3. **GitHub:** create a public repository and upload this folder. In Settings → Pages choose "Deploy from a branch", branch `main`, folder `/ (root)`. The site appears at `https://<your-username>.github.io/<repo>/` after a minute.
4. **Points job:** in Settings → Actions → General, set Workflow permissions to "Read and write". The job in `.github/workflows/update-points.yml` then runs on its own from March to June. You can also run it by hand from the Actions tab.

Anyone with a league code can open that league, so share codes only with your group.

## After the real IPL auction (16 Dec 2026)

`data/players.json` holds the 184 players the IPL teams retained. Add the players each team buys at the real auction to `scripts/auction_buys_2027.txt` (same format as `retained_2027.txt`, with the price paid in lakh), then run:

```
python3 scripts/build_players.py
```

The script also sorts players into IPL-style auction sets: two Marquee sets with the 16 biggest names, then batters, all-rounders, wicketkeepers, fast bowlers and spinners, then the same groups for uncapped players. Who bowls spin and who is uncapped comes from `scripts/player_tags.txt`; add new players there too. The "IPL-style sets" auction order (the default) uses these sets, in random order inside each set.

**Trades:** after the auction, any team can offer a swap to another team in the Squads tab (any number of players each way). The other team accepts or declines. Squad size, overseas and role limits still apply. Points a player scored before the trade stay with the old team; the new team gets their points from the day after. The host can turn trades off in the league settings.

**Match predictions:** in the Predict tab every team picks the winner of each IPL match before it starts (picks lock at the start time). Nobody sees other picks, or who was right, until the next day (IST). Then each right pick adds bonus points to the team's leaderboard total (25 by default, set in league settings; 0 turns predictions off). Matches come from `data/fixtures.json` (fill it once the IPL 2027 schedule is out: `id`, `date`, `time` in IST, `a`, `b` team codes), and the host can also add matches in the Predict tab. Results come from the same Cricsheet scorecards as the points.

**Mid-season market and injury swaps:** once the auction is over, every player nobody owns is on the Market tab with a price that moves like a stock. `js/market.js` works it out from `data/points.json` the same way on every phone: a form rating is a weighted average of his games, starting from IPL 2026 (weight 1), 2025 (weight ½) and 4 make-believe games of 16 points; each IPL 2027 game counts 2 and everything before it fades 10%, so recent form matters most and a breakout player gets expensive within a game or two (a match his team plays without him counts as half a game of 0). Price = ₹20 L + ¼ × (rating − 12)² lakh, between ₹20 L and ₹15 Cr. A player can't be picked while one of his team's matches (from the fixtures) is still waiting for its scorecard. If a player in a team's top X (most points for that team so far, then highest price paid; the host can allow any player instead) is injured, the team asks to swap him for a market player it can afford with purse left + what it paid for him. The host approves, the injured player leaves for good, his points so far stay, and the new player counts from the next day. Captain and vice-captain changes already count only from the next day.

Run the friends' auction after this, so the pool matches the real IPL squads. The pool has 249 players. Up to 8 teams get 30-player squads; with 9 the site lowers it to 27 and with 10 to 24 when the auction starts.

## Points

`scripts/update_points.py` downloads `ipl_json.zip` from Cricsheet, scores every IPL 2027 match and writes `data/points.json`. It also scores IPL 2026 so the auction screen can show last season's points. Players are matched by Cricsheet person id (`scripts/person_ids.json`), and only a player without an id by name inside his own team. Any name it can't match is listed under `unmatched` in `data/points.json`; add it to `data/name_overrides.json` as `{"Name|TEAM": "player-id"}` and the next run picks it up.

Cricsheet usually publishes a scorecard within a day or two of the match, so points lag by about that much.

## Tests

```
npm test
```

Runs the auction and leaderboard tests (Node) and the scoring tests (Python).

`tests/rules.test.mjs` checks the database rules, and `tests/stress/` plays whole auctions with many phones at once. Both need Firebase's local emulator (the setup is at the top of `tests/rules.test.mjs`). Never point them at the live database.

```
node tests/stress/auction.mjs --teams 10 --squad 30 --timer 5 --secs 60   # everyone spamming bids and chat
node tests/stress/faults.mjs                                              # dropped phones, slow phones, late joins, host leaving
node tests/stress/season.mjs && node tests/stress/screens.mjs             # a full season, every screen, random taps
```

After changing `scripts/build_rules.py`, run it and paste the new `database.rules.json` into the Firebase console (Realtime Database, Rules, Publish).
