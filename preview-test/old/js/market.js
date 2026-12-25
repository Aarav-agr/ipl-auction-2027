// Mid-season market. Players nobody owns after the auction trade like stocks:
// their price moves after every IPL match with how they played. Everything here is
// a pure function of data/points.json, so every phone works out the same prices and
// nobody can set a price by hand.
//
// How a price is set:
// 1. Form rating = expected fantasy points per match, a weighted average of his games.
//    It starts from IPL 2026 (each game counts 1) and IPL 2025 (each game counts ½),
//    plus 4 make-believe games of 16 points, so a player with no record starts low.
// 2. Each IPL 2027 game he plays counts 2, and everything before it fades by 10%, so
//    recent form matters most. A player who suddenly starts scoring big gets expensive
//    within a game or two; a star who has a bad game drops only a little.
//    If his IPL team plays and he doesn't (dropped or injured), it counts as half a game of 0.
// 3. Price = ₹20 L + ¼ × (rating − 12)² lakh, rounded to ₹5 L, between ₹20 L and ₹15 Cr.
//    So a better game than his form always raises his price and a worse one always lowers it.

export const MARKET = { prior: 16, priorGames: 4, weight25: 0.5, newWeight: 2, fade: 0.9, benchedWeight: 0.5, floor: 20, cap: 1500 };

function startSums(hist26, hist25, k) {
  return {
    pts: (hist26?.pts || 0) + k.weight25 * (hist25?.pts || 0) + k.prior * k.priorGames,
    w: (hist26?.m || 0) + k.weight25 * (hist25?.m || 0) + k.priorGames,
  };
}
export function startRating(hist26, hist25, k = MARKET) {
  const s = startSums(hist26, hist25, k);
  return s.pts / s.w;
}

export function priceOfRating(r, k = MARKET) {
  const raw = 20 + 0.25 * Math.max(0, r - 12) ** 2;
  return clampRound(raw, k);
}

function clampRound(x, k) {
  return Math.min(k.cap, Math.max(k.floor, Math.round(x / 5) * 5));
}

// prices for the given player ids: { pid: { price, start, prev, rating, played, hist: [{ id, date, price, pts }] } }
export function marketPrices({ pids, players, points, k = MARKET }) {
  const h26 = points?.history?.['2026'] || {}, h25 = points?.history?.['2025'] || {};
  const out = {}, sums = {};
  for (const pid of pids) {
    sums[pid] = startSums(h26[pid], h25[pid], k);
    const r = sums[pid].pts / sums[pid].w, p = priceOfRating(r, k);
    out[pid] = { rating: r, price: p, start: p, prev: p, played: 0, hist: [] };
  }
  const matches = (points?.matches || []).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (Number(a.no) || 0) - (Number(b.no) || 0)));
  for (const m of matches) {
    for (const pid of pids) {
      const o = out[pid], sm = sums[pid], pl = m.players?.[pid];
      let pts, w;
      if (pl) { pts = pl.pts; w = k.newWeight; o.played += 1; }
      else if (players?.[pid]?.team && (m.teams || []).includes(players[pid].team)) { pts = 0; w = k.benchedWeight; }
      else continue;
      sm.pts = sm.pts * k.fade + pts * w;
      sm.w = sm.w * k.fade + w;
      o.rating = sm.pts / sm.w;
      o.prev = o.price; o.price = priceOfRating(o.rating, k);
      o.hist.push({ id: m.id, date: m.date, price: o.price, pts: pl ? pl.pts : null });
    }
  }
  for (const o of Object.values(out)) o.rating = Math.round(o.rating * 10) / 10;
  return out;
}
