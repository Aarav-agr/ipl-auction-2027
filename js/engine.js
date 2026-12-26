// Auction rules. Pure functions on the shared "state" object, so they can run inside
// database transactions and be tested without a browser.
//
// state = {
//   phase: 'lobby' | 'live' | 'nominate' | 'done',
//   round, queue: [playerId], idx,
//   cur: { pid, base, bid, bidder, endsAt, paused, left },   // player on the block
//   sold: { pid: { t: teamId, p: priceLakh, at: ms, r: round } },
//   unsold: { pid: 1 }, noms: { pid: { teamId: 1 } }, purse: { teamId: lakh }, seq,
//   n: { teamId: squad size }, on: { teamId: overseas count }, full: teams with a full squad,
//   nt: number of teams, os: { pid: 1 } overseas players in the pool
// }
// n, on, full, nt and os are kept so the database rules can check a bid or a closed lot
// without counting (database rules can't count).
export const TRADE_MAX = 5; // players per side in one trade (the database rules check up to 5)

export const MIN_SLOT_RESERVE = 20; // lakh a team must keep for every empty squad slot
export const REAUCTION_FLOOR = 20;

export const DEFAULT_SETTINGS = {
  purse: 13000,     // lakh (₹130 crore, same as a real IPL 2027 team)
  squadSize: 30,
  timer: 15,        // seconds, reset by every bid
  overseasMax: 10,  // per squad, 0 = no limit
  mode: 'app',      // 'app' = everyone bids on their phone, 'verbal' = host records sales
  bestN: 0,         // 0 = every player's points count; N = only a team's top N per match
  topN: 15,         // the leaderboard's second view counts only each team's top N per match
  step: 0,          // 0 = IPL-style bid steps; otherwise a fixed step in lakh
  order: 'sets',  // 'random' | 'marquee' (big base prices first) | 'role' (WK, BAT, AR, BOWL sets) | 'team' (IPL team sets)
  minRole: { WK: 0, BAT: 0, AR: 0, BOWL: 0 }, // fewest players of each role a squad must end with
  cX: 2,            // captain multiplier
  vcX: 1.5,         // vice-captain multiplier
  showNext: true,   // show the next few players coming up
  trades: true,     // teams can swap players after the auction
  predPts: 25,      // bonus points for picking a match winner right (0 = predictions off)
  injuries: true,   // mid-season: swap an injured player for one from the market, host approves
  injTopOnly: true, // only players in a team's top topN can be replaced
};

// Leagues can always have this many teams. If full squads don't fit the player pool,
// squads get smaller for everyone (see fitSquad).
export const MAX_TEAMS = 10;
export const MIN_SQUAD = 5;

// The biggest squad every team can fill, up to the league's squad size.
export function fitSquad(squadSize, teams, pool) {
  return Math.min(squadSize, teams > 0 ? Math.floor(pool / teams) : squadSize);
}
// How many teams can join: 10, or more when squads are small.
export function maxTeams(squadSize, pool) {
  return Math.min(Math.max(MAX_TEAMS, Math.floor(pool / squadSize)), Math.floor(pool / MIN_SQUAD));
}

export const ROLES = ['WK', 'BAT', 'AR', 'BOWL'];

// Settings from the database merged over defaults (Firebase drops empty values).
export function withDefaults(settings) {
  const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  s.minRole = { ...DEFAULT_SETTINGS.minRole, ...(settings?.minRole || {}) };
  return s;
}

export function increment(bid, settings) {
  if (settings?.step > 0) return settings.step;
  if (bid < 100) return 5;
  if (bid < 200) return 10;
  if (bid < 500) return 20;
  return 25;
}

export function nextBid(cur, settings) {
  if (!cur) return null;
  if (!cur.bidder) return cur.base;
  return cur.bid + increment(cur.bid, settings);
}

// Queue order for a round. Sets are shuffled inside so it still feels like an auction.
export function orderQueue(pids, settings, bases, playersById, rand = Math.random) {
  const order = settings?.order || 'random';
  if (order === 'random' || !playersById) return shuffle(pids, rand);
  const mixed = shuffle(pids, rand);
  const pos = new Map(mixed.map((p, i) => [p, i]));
  const key = {
    marquee: (p) => [-(bases?.[p] ?? 0)],
    role: (p) => [ROLES.indexOf(playersById[p]?.role), -(bases?.[p] ?? 0)],
    team: (p) => [playersById[p]?.team || '~', -(bases?.[p] ?? 0)],
    // IPL-style sets (Marquee first); players within a set come up in random order.
    sets: (p) => [playersById[p]?.set ?? 999],
  }[order];
  if (!key) return mixed;
  return mixed.slice().sort((a, b) => {
    const ka = key(a), kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
    return pos.get(a) - pos.get(b);
  });
}

export function shuffle(arr, rand = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function squadOf(state, teamId) {
  return Object.entries(state?.sold || {}).filter(([, s]) => s.t === teamId).map(([pid]) => pid);
}

export function teamCounts(state, teamId, playersById) {
  const pids = squadOf(state, teamId);
  return { count: pids.length, overseas: pids.filter((p) => playersById[p]?.overseas).length };
}

// Why a team can't bid `amount` right now, or null if it can.
export function bidBlocker(state, settings, teamId, amount, playersById, now) {
  const cur = state?.cur;
  if (!state || state.phase !== 'live' || !cur) return 'No player is up';
  if (settings.mode === 'verbal') return 'The host records bids in this room';
  if (cur.paused) return 'Auction is paused';
  if (now > cur.endsAt) return 'Time is up';
  if (cur.bidder === teamId) return 'You are the highest bidder';
  const min = nextBid(cur, settings);
  if (amount < min) return `Bid must be at least ${fmt(min)}`;
  return purseBlocker(state, settings, teamId, amount, cur.pid, playersById);
}

const ROLE_PLURAL = { WK: 'wicketkeepers', BAT: 'batters', AR: 'all-rounders', BOWL: 'bowlers' };

// Role slots still needed if this team also buys pid.
export function rolesStillNeeded(state, settings, teamId, pid, playersById) {
  const have = { WK: 0, BAT: 0, AR: 0, BOWL: 0 };
  for (const p of squadOf(state, teamId)) if (playersById[p]) have[playersById[p].role]++;
  if (pid && playersById[pid]) have[playersById[pid].role]++;
  const need = {};
  for (const r of ROLES) {
    const n = Math.max(0, (settings.minRole?.[r] || 0) - have[r]);
    if (n) need[r] = n;
  }
  return need;
}

// Most a team can bid for pid right now: its whole purse. settings.reserve (lakh kept back for every
// empty place) is only for a database still on rules from before Dec 26, which refuse anything more.
export function maxBidFor(state, settings, teamId, pid, playersById) {
  const { count } = teamCounts(state, teamId, playersById);
  const purse = state?.purse?.[teamId] ?? settings.purse;
  return Math.max(0, purse - Math.max(0, settings.squadSize - count - 1) * (settings.reserve ?? MIN_SLOT_RESERVE));
}

export function purseBlocker(state, settings, teamId, amount, pid, playersById) {
  const { count, overseas } = teamCounts(state, teamId, playersById);
  if (count >= settings.squadSize) return 'Your squad is full';
  if (settings.overseasMax > 0 && playersById[pid]?.overseas && overseas >= settings.overseasMax)
    return `You already have ${settings.overseasMax} overseas players`;
  const need = rolesStillNeeded(state, settings, teamId, pid, playersById);
  const needTotal = Object.values(need).reduce((a, b) => a + b, 0);
  if (needTotal > settings.squadSize - count - 1) {
    const list = Object.entries(need).map(([r, n]) => `${n} more ${ROLE_PLURAL[r]}`).join(' and ');
    return `You need ${list}, so you can't buy this player`;
  }
  const max = maxBidFor(state, settings, teamId, pid, playersById);
  if (amount > max)
    return settings.reserve === 0 ? (max > 0 ? `You have only ${fmt(max)} left` : 'You have no money left') : `Max you can bid is ${fmt(max)} (keeping ${fmt(MIN_SLOT_RESERVE)} per empty slot)`;
  return null;
}

// Transaction body: place a bid. Returns the new state or undefined to cancel.
// expectPid ties the bid to the player it was made for, so a bid that arrives late can't
// land on the next player.
export function applyBid(state, settings, teamId, amount, playersById, now, expectPid) {
  if (state === null) return null;
  if (expectPid && state.cur?.pid !== expectPid) return undefined;
  if (bidBlocker(state, settings, teamId, amount, playersById, now)) return undefined;
  return { ...state, cur: bidCur(state.cur, settings, teamId, amount, now, state.cur.pid) };
}

// Transaction body on the player on the block only (what the app sends to the database).
// The purse and squad checks were done before sending; the database rules check them again.
// lag = how long this phone's messages take (ms): a slow phone's bid still gives everyone the full timer.
export function bidCur(cur, settings, teamId, amount, now, expectPid, lag = 0) {
  if (!cur || cur.pid !== expectPid || cur.paused || now > cur.endsAt || cur.bidder === teamId) return undefined;
  if (amount < nextBid(cur, settings)) return undefined;
  return { ...cur, bid: amount, bidder: teamId, endsAt: Math.max(cur.endsAt, now + lag + settings.timer * 1000) };
}

function putUp(state, settings, now) {
  const queue = state.queue || [];
  let idx = state.idx ?? 0;
  const sold = state.sold || {};
  while (idx < queue.length && sold[queue[idx]]) idx++;
  if (idx >= queue.length) {
    const anyUnsold = Object.keys(state.unsold || {}).length > 0;
    return { ...state, idx, cur: null, phase: anyUnsold ? 'nominate' : 'done', noms: null };
  }
  const pid = queue[idx];
  const base = state.bases?.[pid];
  return {
    ...state, idx,
    cur: { pid, base, bid: 0, bidder: null, endsAt: now + settings.timer * 1000 + 3000, paused: false },
  };
}

export function allFull(state, settings, teamIds) {
  return teamIds.length > 0 && teamIds.every((t) => squadOf(state, t).length >= settings.squadSize);
}

// Start (or restart for a re-auction) with a list of players and their base prices.
export function startRound(state, settings, pids, bases, teamIds, now, rand, playersById) {
  if (state === null) state = {};
  const purse = state.purse || Object.fromEntries(teamIds.map((t) => [t, settings.purse]));
  const zero = () => Object.fromEntries(teamIds.map((t) => [t, 0]));
  const n = { ...zero(), ...(state.n || {}) }, on = { ...zero(), ...(state.on || {}) };
  if (!state.n) for (const s of Object.values(state.sold || {})) if (s.t in n) n[s.t]++;
  const os = { ...(state.os || {}) };
  for (const p of pids) if (playersById?.[p]?.overseas) os[p] = 1;
  const next = {
    ...state, phase: 'live', round: (state.round || 0) + 1, queue: orderQueue(pids, settings, bases, playersById, rand), idx: 0,
    bases, purse, unsold: state.phase === 'nominate' ? removeKeys(state.unsold, pids) : state.unsold || null,
    noms: null, cur: null, n, on, os: Object.keys(os).length ? os : null, nt: teamIds.length, seq: state.seq || 0,
    full: teamIds.filter((t) => n[t] >= settings.squadSize).length,
  };
  return putUp(next, settings, now);
}

function removeKeys(obj, keys) {
  const out = { ...(obj || {}) };
  for (const k of keys) delete out[k];
  return out;
}

// Transaction body: close the current player (sold to top bidder, or unsold) and move on.
// expectPid guards against two phones closing the same player twice.
export function resolveCurrent(state, settings, teamIds, now, expectPid) {
  if (state === null) return null;
  const cur = state.cur;
  if (state.phase !== 'live' || !cur || cur.pid !== expectPid) return undefined;
  if (cur.paused || now < cur.endsAt) return undefined;
  return closeAndAdvance(state, settings, teamIds, now, cur.bidder, cur.bid);
}

function closeAndAdvance(state, settings, teamIds, now, teamId, price) {
  const cur = state.cur;
  const next = { ...state, seq: (state.seq || 0) + 1 };
  if (teamId) {
    next.sold = { ...(state.sold || {}), [cur.pid]: { t: teamId, p: price, at: now, r: state.round || 1 } };
    next.purse = { ...state.purse, [teamId]: (state.purse?.[teamId] ?? settings.purse) - price };
    next.lastSold = [cur.pid, ...(state.lastSold || [])].slice(0, 4);
    const n = (state.n?.[teamId] || 0) + 1;
    next.n = { ...(state.n || {}), [teamId]: n };
    if (state.os?.[cur.pid]) next.on = { ...(state.on || {}), [teamId]: (state.on?.[teamId] || 0) + 1 };
    if (n === settings.squadSize) next.full = (state.full || 0) + 1;
  } else {
    next.unsold = { ...(state.unsold || {}), [cur.pid]: 1 };
  }
  next.idx = (state.idx || 0) + 1;
  next.cur = null;
  if (allFull(next, settings, teamIds)) return { ...next, phase: 'done' };
  return putUp(next, settings, now);
}

// Host in verbal mode: record a sale the room agreed on out loud.
export function hostSell(state, settings, teamIds, teamId, price, playersById, now, expectPid) {
  if (state === null) return null;
  const cur = state.cur;
  if (state.phase !== 'live' || !cur || cur.pid !== expectPid) return undefined;
  if (teamId) {
    if (price < cur.base) return undefined;
    if (purseBlocker(state, settings, teamId, price, cur.pid, playersById)) return undefined;
  }
  return closeAndAdvance(state, settings, teamIds, now, teamId || null, price);
}

// Host: close the current player now. Sells to the top bidder if there is one.
export function hostCloseNow(state, settings, teamIds, now, expectPid) {
  if (state === null) return null;
  const cur = state.cur;
  if (state.phase !== 'live' || !cur || cur.pid !== expectPid) return undefined;
  return closeAndAdvance(state, settings, teamIds, now, cur.bidder, cur.bid);
}

export function togglePause(state, now) {
  if (state === null) return null;
  const cur = state.cur;
  if (state.phase !== 'live' || !cur) return undefined;
  if (cur.paused) return { ...state, cur: { ...cur, paused: false, endsAt: now + (cur.left || 10000) } };
  return { ...state, cur: { ...cur, paused: true, left: Math.max(3000, cur.endsAt - now) } };
}

// Host: undo the most recent sale. The player goes back on the block next.
export function undoLastSale(state, settings, now) {
  if (state === null) return null;
  const last = (state.lastSold || [])[0];
  if (!last || !state.sold?.[last]) return undefined;
  const sale = state.sold[last];
  const sold = { ...state.sold };
  delete sold[last];
  const queue = (state.queue || []).slice();
  const idx = state.idx || 0;
  // Put the player back right where the auction is now, then the current player after it.
  const curIdx = state.cur ? idx : Math.min(idx, queue.length);
  const at = queue.indexOf(last);
  if (at !== -1) queue.splice(at, 1);
  const insertAt = Math.min(at !== -1 && at < curIdx ? curIdx - 1 : curIdx, queue.length);
  queue.splice(insertAt, 0, last);
  const n = Math.max(0, (state.n?.[sale.t] || 1) - 1);
  const next = {
    ...state, sold, queue, idx: insertAt, phase: 'live', cur: null,
    purse: { ...state.purse, [sale.t]: state.purse[sale.t] + sale.p },
    lastSold: (state.lastSold || []).slice(1),
    n: { ...(state.n || {}), [sale.t]: n },
  };
  if (state.os?.[last]) next.on = { ...(state.on || {}), [sale.t]: Math.max(0, (state.on?.[sale.t] || 1) - 1) };
  if (n === settings.squadSize - 1 && state.full) next.full = state.full - 1;
  return putUp(next, settings, now);
}

export function toggleNomination(state, pid, teamId) {
  if (state === null) return null;
  if (state.phase !== 'nominate' || !state.unsold?.[pid]) return undefined;
  const noms = { ...(state.noms || {}) };
  const forP = { ...(noms[pid] || {}) };
  if (forP[teamId]) delete forP[teamId]; else forP[teamId] = 1;
  noms[pid] = Object.keys(forP).length ? forP : null;
  if (!noms[pid]) delete noms[pid];
  return { ...state, noms };
}

// A friend whose join reached the database just as the host started: give the team its purse.
export function addLateTeams(state, settings, teamIds) {
  if (state === null) return null;
  const late = teamIds.filter((t) => state.purse?.[t] === undefined);
  if (!late.length || state.phase === 'lobby' || !state.phase) return undefined;
  const add = (o, v) => ({ ...(o || {}), ...Object.fromEntries(late.map((t) => [t, v])) });
  return { ...state, purse: add(state.purse, settings.purse), n: add(state.n, 0), on: add(state.on, 0), nt: teamIds.length };
}

export function finish(state) {
  if (state === null) return null;
  return { ...state, phase: 'done', cur: null };
}

// ---------- trades (after the auction) ----------
// trade: { from, to, give: [pids from gives], get: [pids to gives], status }
const ROLE_LABEL = { WK: 'wicketkeeper', BAT: 'batter', AR: 'all-rounder', BOWL: 'bowler' };
function squadAfter(state, teamId, out, inn) {
  return squadOf(state, teamId).filter((p) => !out.includes(p)).concat(inn);
}
export function tradeBlocker(state, settings, trade, playersById, teamNames = {}) {
  const s = withDefaults(settings);
  const { from, to } = trade || {};
  const give = trade?.give || [], get = trade?.get || [];
  if (!state || state.phase !== 'done') return 'Trades open once the auction is over';
  if (s.trades === false) return 'The host has turned trades off';
  if (!from || !to || from === to) return 'Pick another team to trade with';
  if (!give.length && !get.length) return 'Pick at least one player';
  if (!give.length || !get.length) return 'Each side has to give at least one player';
  if (give.length > TRADE_MAX || get.length > TRADE_MAX) return `A trade can move at most ${TRADE_MAX} players each way`;
  for (const p of give) if (state.sold?.[p]?.t !== from) return `${playersById[p]?.name || p} is no longer in that squad`;
  for (const p of get) if (state.sold?.[p]?.t !== to) return `${playersById[p]?.name || p} is no longer in that squad`;
  for (const [t, out, inn] of [[from, give, get], [to, get, give]]) {
    const name = teamNames[t] || 'A team';
    const before = squadOf(state, t), after = squadAfter(state, t, out, inn);
    if (after.length > s.squadSize) return `${name} would have ${after.length} players, more than ${s.squadSize}`;
    const os = (l) => l.filter((p) => playersById[p]?.overseas).length;
    if (s.overseasMax && os(after) > s.overseasMax && os(after) > os(before)) return `${name} would have ${os(after)} overseas players, more than ${s.overseasMax}`;
    for (const r of ROLES) {
      const min = s.minRole?.[r] || 0, n = (l) => l.filter((p) => playersById[p]?.role === r).length;
      if (min && n(after) < min && n(after) < n(before)) return `${name} would drop below ${min} ${ROLE_LABEL[r]}${min > 1 ? 's' : ''}`;
    }
  }
  return null;
}

// Moves the players and logs each move, so points before the trade stay with the old team.
// tradeId is stored on each moved player and log line, so the database rules can check the
// move belongs to a trade the other team is accepting.
export function applyTrade(state, trade, now, tradeId) {
  const next = structuredClone(state);
  next.moves ||= {};
  for (const [list, a, b] of [[trade.give, trade.from, trade.to], [trade.get, trade.to, trade.from]]) {
    for (const pid of list) {
      next.sold[pid] = { ...next.sold[pid], t: b, ...(tradeId ? { tr: tradeId } : {}) };
      next.moves[`${now}-${pid}`] = { pid, from: a, to: b, at: now, ...(tradeId ? { tr: tradeId } : {}) };
    }
  }
  return next;
}

// ---------- mid-season injury replacements ----------
export const OUT = '_out'; // owner of a player taken out of a squad as injured

// The team's top `n` players right now: most season points for that team, then highest price paid.
export function topPlayers(state, teamId, n, seasonPts = {}) {
  return squadOf(state, teamId)
    .sort((a, b) => (seasonPts[b] || 0) - (seasonPts[a] || 0) || (state.sold[b].p || 0) - (state.sold[a].p || 0))
    .slice(0, n);
}

// Why a replacement can't happen, or null. req = { tid, out, in }, price = the market price now.
// market = ids of players nobody owns; top = ids of the team's top players (only checked with injTopOnly).
export function replaceBlocker(state, settings, req, price, playersById, market, top) {
  const s = withDefaults(settings);
  if (!state || state.phase !== 'done') return 'Replacements open once the auction is over';
  if (s.injuries === false) return 'The host has turned injury replacements off';
  const { tid, out } = req || {}, inn = req?.in;
  if (!tid || !out || !inn) return 'Pick the injured player and a replacement';
  if (state.sold?.[out]?.t !== tid) return `${playersById[out]?.name || out} is no longer in that squad`;
  if (!market.includes(inn)) return `${playersById[inn]?.name || inn} is not on the market`;
  if (s.injTopOnly && !top.includes(out)) return `${playersById[out]?.name || out} is not in the team's top ${s.topN}, so can't be replaced`;
  const budget = (state.purse?.[tid] ?? s.purse) + (state.sold[out].p || 0);
  if (!(price >= 0)) return `${playersById[inn]?.name || inn} has no market price`;
  if (price > budget) return `${playersById[inn]?.name || inn} costs ${fmt(price)}, more than the ${fmt(budget)} available`;
  const before = squadOf(state, tid), after = squadAfter(state, tid, [out], [inn]);
  const os = (l) => l.filter((p) => playersById[p]?.overseas).length;
  if (s.overseasMax && os(after) > s.overseasMax && os(after) > os(before)) return `That would make ${os(after)} overseas players, more than ${s.overseasMax}`;
  for (const r of ROLES) {
    const min = s.minRole?.[r] || 0, n = (l) => l.filter((p) => playersById[p]?.role === r).length;
    if (min && n(after) < min && n(after) < n(before)) return `That would drop below ${min} ${ROLE_LABEL[r]}${min > 1 ? 's' : ''}`;
  }
  return null;
}

// Takes the injured player out, buys the replacement at `price`, refunds what the injured
// player cost. Moves are logged, so points before the swap stay and the new player counts from the next day.
export function applyReplacement(state, req, price, now) {
  const next = structuredClone(state);
  const { tid, out } = req, inn = req.in, paid = next.sold[out].p || 0;
  next.moves ||= {};
  next.sold[out] = { ...next.sold[out], t: OUT, outOf: tid, outAt: now };
  next.moves[`${now}-${out}`] = { pid: out, from: tid, to: OUT, at: now };
  next.sold[inn] = { t: tid, p: price, repl: now };
  next.moves[`${now}-${inn}`] = { pid: inn, from: null, to: tid, at: now };
  next.purse = { ...next.purse, [tid]: (next.purse?.[tid] ?? 0) + paid - price };
  return next;
}

export function reauctionBase(base) {
  return Math.max(REAUCTION_FLOOR, Math.round(base / 2 / 5) * 5);
}

export function fmt(lakh) {
  if (lakh == null) return '-';
  if (lakh >= 100) {
    const cr = lakh / 100;
    return `₹${Number.isInteger(cr) ? cr : cr.toFixed(2).replace(/0$/, '')} Cr`;
  }
  return `₹${lakh} L`;
}
