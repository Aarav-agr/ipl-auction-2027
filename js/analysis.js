// Player analysis: what a player is likely to be worth in this league, how he ranks in his role,
// and whether he is in form. Pure functions of data/points.json (last two IPL seasons) and data/value.json
// (points he should score in an IPL season, from all his T20s: scripts/build_value.py).
//
// Fair price: every team's remaining money is shared out over the players still to come, in
// proportion to how many more points each should score in a season than the last player who would
// still get picked. So it moves with the league's purse, squad size and what has been spent.
import { startRating } from './market.js?v=9';
import { MIN_SLOT_RESERVE, ROLES } from './engine.js?v=10';

const GAMES = 14; // league matches per IPL team

// Expected fantasy points in a season from IPL games alone: form rating x games he is likely to play.
// Only used when data/value.json can't be loaded.
export function expected(pid, history) {
  const a = history?.['2026']?.[pid], b = history?.['2025']?.[pid];
  const played = Math.min(1, Math.max((a?.m || 0) / GAMES, ((b?.m || 0) / GAMES) * 0.7));
  return startRating(a, b) * GAMES * (0.3 + 0.7 * played);
}

// { pid: { exp, avg, m, rank, of, form } }
export function analyse(players, history, value = null) {
  const out = {};
  const all = value && players.every((p) => Number.isFinite(value[p.id])) ? value : null;   // never mix the two scales
  for (const p of players) {
    const a = history?.['2026']?.[p.id], b = history?.['2025']?.[p.id], h = a?.m ? a : b?.m ? b : null;
    const avg = h ? h.pts / h.m : null, last = a?.last || [];
    let form = 'new';
    if (h) {
      form = 'steady';
      if (h.m < 5) form = 'few';
      else if (a && last.length >= 4) {
        const l = last.reduce((x, y) => x + y, 0) / last.length;
        if (l >= avg * 1.2) form = 'up'; else if (l <= avg * 0.8) form = 'down';
      }
    }
    out[p.id] = { exp: all ? all[p.id] : expected(p.id, history), avg, m: h?.m || 0, form };
  }
  for (const r of ROLES) {
    const l = players.filter((p) => p.role === r).sort((x, y) => out[y.id].exp - out[x.id].exp);
    l.forEach((p, i) => { out[p.id].rank = i + 1; out[p.id].of = l.length; });
  }
  return out;
}

// Fair price in lakh for every player still to be sold.
export function fairPrices({ pids, info, purses, slots }) {
  const out = {}, open = Math.max(0, Math.min(slots, pids.length));
  const sorted = pids.slice().sort((a, b) => info[b].exp - info[a].exp);
  const line = open ? info[sorted[open - 1]].exp : 0;
  const money = Math.max(0, purses - slots * MIN_SLOT_RESERVE);
  const above = (p) => Math.max(0, info[p].exp - line);
  const total = sorted.slice(0, open).reduce((a, p) => a + above(p), 0);
  for (const p of pids) {
    const v = MIN_SLOT_RESERVE + (total ? (money * above(p)) / total : 0), step = v < 100 ? 5 : v < 500 ? 10 : 25;
    out[p] = Math.max(MIN_SLOT_RESERVE, Math.round(v / step) * step);
  }
  return out;
}
export const FORM = { up: 'In form', down: 'Off form', steady: 'Steady', few: 'Few games', new: 'New' };
