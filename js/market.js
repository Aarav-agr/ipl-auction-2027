// Mid-season market. Players nobody owns after the auction trade like stocks:
// their price moves after every IPL match with how they played. Everything here is
// a pure function of data/points.json, so every phone works out the same prices and
// nobody can set a price by hand.
//
// How a price is set:
// 1. Form rating = expected fantasy points per match. It starts from the player's
//    IPL 2026 points (and half weight for 2025), pulled towards 16 points as if he
//    had played 4 average games, so one lucky game in a thin season can't inflate it.
// 2. After each IPL 2027 match he plays: rating = 80% old rating + 20% that match's points.
//    If his IPL team plays and he doesn't (dropped or injured): rating falls 5%.
// 3. Price = ₹20 L + ¼ × (rating − 12)² lakh, so good form costs more and more.
// 4. A game better than his form can only raise his price, a worse one only lower it.
//    A price moves at most 20% after one match, is rounded to ₹5 L, and stays
//    between ₹20 L and ₹15 Cr.

export const MARKET = { prior: 16, priorGames: 4, weight25: 0.5, ema: 0.2, benched: 0.95, maxMove: 0.2, floor: 20, cap: 1500 };

export function startRating(hist26, hist25, k = MARKET) {
  const pts = (hist26?.pts || 0) + k.weight25 * (hist25?.pts || 0);
  const games = (hist26?.m || 0) + k.weight25 * (hist25?.m || 0);
  return (pts + k.prior * k.priorGames) / (games + k.priorGames);
}

export function priceOfRating(r, k = MARKET) {
  const raw = 20 + 0.25 * Math.max(0, r - 12) ** 2;
  return clampRound(raw, k);
}

function clampRound(x, k) {
  return Math.min(k.cap, Math.max(k.floor, Math.round(x / 5) * 5));
}

// prices for the given player ids: { pid: { price, start, prev, rating, played, hist: [{ id, date, price }] } }
export function marketPrices({ pids, players, points, k = MARKET }) {
  const h26 = points?.history?.['2026'] || {}, h25 = points?.history?.['2025'] || {};
  const out = {};
  for (const pid of pids) {
    const r = startRating(h26[pid], h25[pid], k), p = priceOfRating(r, k);
    out[pid] = { rating: r, price: p, start: p, prev: p, played: 0, hist: [] };
  }
  const matches = (points?.matches || []).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (Number(a.no) || 0) - (Number(b.no) || 0)));
  for (const m of matches) {
    for (const pid of pids) {
      const o = out[pid], pl = m.players?.[pid];
      let up;
      if (pl) { up = pl.pts >= o.rating; o.rating = (1 - k.ema) * o.rating + k.ema * pl.pts; o.played += 1; }
      else if (players?.[pid]?.team && (m.teams || []).includes(players[pid].team)) { up = false; o.rating *= k.benched; }
      else continue;
      // A game better than his form can only raise the price, a worse one only lower it.
      const target = priceOfRating(o.rating, k);
      const moved = up ? Math.min(o.price * (1 + k.maxMove), Math.max(o.price, target)) : Math.max(o.price * (1 - k.maxMove), Math.min(o.price, target));
      const next = clampRound(moved, k);
      o.prev = o.price; o.price = next;
      o.hist.push({ id: m.id, date: m.date, price: next, pts: pl ? pl.pts : null });
    }
  }
  for (const o of Object.values(out)) o.rating = Math.round(o.rating * 10) / 10;
  return out;
}
