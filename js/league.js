// Fantasy leaderboard. Pure functions: squads come from the auction state, points
// from data/points.json (written after each match by scripts/update_points.py).

export const CAPTAIN_X = 2;
export const VICE_X = 1.5;

// IST calendar date (YYYY-MM-DD) of a timestamp.
export function istDate(ms) {
  return new Date(ms + 330 * 60000).toISOString().slice(0, 10);
}

// Captain and vice-captain in force for a match on `matchDate`.
// A change made on day D counts from matches after day D, so nobody can switch
// captain after seeing how a match went. The day comes from `at`, which the database
// stamps with the server's clock (the entry's key is only a fallback for old entries).
export function capsFor(capHistory, matchDate) {
  let best = null;
  for (const [ts, cap] of Object.entries(capHistory || {})) {
    const t = Number(cap?.at ?? ts);
    if (!Number.isFinite(t)) continue;
    if (istDate(t) < matchDate && (!best || t > best.t)) best = { t, c: cap.c || null, vc: cap.vc || null };
  }
  return best ? { c: best.c, vc: best.vc } : { c: null, vc: null };
}

export function multiplier(pid, caps, cX = CAPTAIN_X, vcX = VICE_X) {
  if (caps.c === pid) return cX;
  if (caps.vc === pid) return vcX;
  return 1;
}

// Who owned a player for a match on `matchDate`. A trade on day D counts from matches after day D.
export function ownerAt(pid, sold, movesByPid, matchDate) {
  const moves = movesByPid[pid];
  if (!moves) return sold[pid]?.t;
  let owner = moves[0].from;
  for (const m of moves) if (istDate(m.at) < matchDate) owner = m.to;
  return owner;
}
export function movesByPlayer(moves) {
  const out = {};
  for (const m of Object.values(moves || {})) (out[m.pid] ||= []).push(m);
  for (const l of Object.values(out)) l.sort((a, b) => a.at - b.at);
  return out;
}

// Returns rows sorted by total: { tid, total, base, extra, bonus, perMatch: [{id, pts, top, scores, cap}],
// players: {pid: pts}, detail: {pid: {pts, base, extra, m, c, vc}} }.
// total = base (players' own points) + extra (captain and vice-captain) + bonus (right match picks).
export function leaderboard({ teams, sold, caps, points, bestN = 0, cX = CAPTAIN_X, vcX = VICE_X, moves = null, bonus = null }) {
  const byPid = movesByPlayer(moves);
  const squadsOn = (date) => {
    const sq = {};
    for (const tid of Object.keys(teams || {})) sq[tid] = [];
    for (const pid of Object.keys(sold || {})) { const t = ownerAt(pid, sold, byPid, date); if (sq[t]) sq[t].push(pid); }
    return sq;
  };
  const squads = squadsOn('9999-12-31');

  const rows = Object.keys(squads).map((tid) => ({ tid, total: 0, base: 0, perMatch: [], players: {}, detail: {} }));
  const matches = (points?.matches || []).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.no || 0) - (b.no || 0)));
  for (const m of matches) {
    const sq = Object.keys(byPid).length ? squadsOn(m.date) : squads;
    for (const row of rows) {
      const cap = capsFor(caps?.[row.tid], m.date);
      const scores = [];
      for (const pid of sq[row.tid] || []) {
        const p = m.players?.[pid];
        if (!p) continue;
        const x = multiplier(pid, cap, cX, vcX);
        scores.push({ pid, base: p.pts, x, pts: p.pts * x });
      }
      scores.sort((a, b) => b.pts - a.pts);
      const counted = bestN > 0 ? scores.slice(0, bestN) : scores;
      const pts = round1(counted.reduce((s, x) => s + x.pts, 0));
      row.total = round1(row.total + pts);
      for (const sc of counted) {
        row.players[sc.pid] = round1((row.players[sc.pid] || 0) + sc.pts);
        const d = (row.detail[sc.pid] ||= { pts: 0, base: 0, extra: 0, m: 0, c: 0, vc: 0 });
        d.pts = round1(d.pts + sc.pts); d.base = round1(d.base + sc.base); d.extra = round1(d.pts - d.base); d.m += 1;
        if (sc.x !== 1 && cap.c === sc.pid) d.c += 1;
        if (sc.x !== 1 && cap.vc === sc.pid) d.vc += 1;
        row.base = round1(row.base + sc.base);
      }
      if (scores.length) row.perMatch.push({ id: m.id, date: m.date, pts, top: scores[0], scores: counted, cap });
    }
  }
  for (const row of rows) { row.extra = round1(row.total - row.base); row.bonus = bonus?.[row.tid] || 0; row.total = round1(row.total + row.bonus); }
  rows.sort((a, b) => b.total - a.total || a.tid.localeCompare(b.tid));
  rows.forEach((r, i) => { r.rank = i > 0 && rows[i - 1].total === r.total ? rows[i - 1].rank : i + 1; });
  return rows;
}

// ---------- match predictions ----------
// Start time of a fixture { date: 'YYYY-MM-DD', time: 'HH:MM' } in IST, as ms.
export function fixtureStart(f) {
  if (Number.isFinite(f.start)) return f.start;
  return Date.parse(`${f.date}T${f.time || '19:30'}:00+05:30`);
}
// IST date of the match (from its start time when the league stored one).
export function fixtureDate(f) {
  return Number.isFinite(f.start) ? istDate(f.start) : f.date;
}
// When picks and results show: midnight IST after the match day.
export function revealAt(f) {
  return Date.parse(`${fixtureDate(f)}T00:00:00+05:30`) + 86400000;
}
// Picks and results stay hidden until the IST day after the match.
export function revealed(f, now) {
  return now >= (Number.isFinite(f.rev) ? f.rev : revealAt(f));
}
// The scored match for a fixture: same date, same two teams.
export function resultFor(f, points) {
  const d = fixtureDate(f);
  return (points?.matches || []).find((m) => m.date === d && m.teams?.length === 2 && m.teams.includes(f.a) && m.teams.includes(f.b)) || null;
}
// Bonus per team from right picks, counting only fixtures already revealed.
export function predictionBonus({ fixtures, preds, points, pts, now }) {
  const bonus = {};
  if (!pts) return bonus;
  for (const [fid, f] of Object.entries(fixtures || {})) {
    if (!revealed(f, now)) continue;
    const m = resultFor(f, points);
    if (!m || (m.winner !== f.a && m.winner !== f.b)) continue;
    for (const [tid, p] of Object.entries(preds?.[fid] || {})) if (p?.w === m.winner) bonus[tid] = (bonus[tid] || 0) + pts;
  }
  return bonus;
}

// Season totals for every player in the pool (for the Players tab).
export function playerTotals(points) {
  const out = {};
  for (const m of points?.matches || []) {
    for (const [pid, p] of Object.entries(m.players || {})) {
      const o = (out[pid] ||= { m: 0, pts: 0 });
      o.m += 1;
      o.pts = round1(o.pts + p.pts);
    }
  }
  return out;
}

// ---------- weekly head-to-heads (bragging rights only, never added to totals) ----------
const DAY = 86400000;
const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
function mondayOf(date) {
  const t = Date.parse(`${date}T00:00:00Z`);
  return t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
}
// Week number of a date, Monday to Sunday, counted from the season's first match week.
export function weekOf(date, start) {
  return Math.floor((mondayOf(date) - mondayOf(start)) / (7 * DAY)) + 1;
}
export function weekRange(n, start) {
  const m = mondayOf(start) + (n - 1) * 7 * DAY;
  return [isoDay(m), isoDay(m + 6 * DAY)];
}
// Round robin (circle method): every team meets every other once before any repeat.
// With an odd number of teams, one team sits out each week ([tid, null]).
export function pairings(tids, week) {
  const ids = tids.slice().sort();
  if (ids.length < 2) return [];
  if (ids.length % 2) ids.push(null);
  const n = ids.length, r = (week - 1) % (n - 1), rest = ids.slice(1);
  const arr = [ids[0], ...rest.slice(rest.length - r), ...rest.slice(0, rest.length - r)];
  const out = [];
  for (let i = 0; i < n / 2; i++) {
    const a = arr[i], b = arr[n - 1 - i];
    out.push(a === null ? [b, null] : [a, b]);
  }
  return out;
}
// Points each team made in a week, from leaderboard rows (players and captains, not match picks).
export function weekPoints(rows, week, start) {
  const out = {};
  for (const r of rows) out[r.tid] = round1(r.perMatch.filter((m) => weekOf(m.date, start) === week).reduce((s, m) => s + m.pts, 0));
  return out;
}
// Every week from 1 to `upTo`: its pairs with scores and, once the week is over, the winner.
// Standings count wins, draws and losses of finished weeks. Nothing here changes the leaderboard.
export function headToHead({ rows, start, today, upTo }) {
  const tids = rows.map((r) => r.tid), weeks = [], table = {};
  for (const t of tids) table[t] = { tid: t, w: 0, d: 0, l: 0, pf: 0 };
  if (!start || tids.length < 2) return { weeks, table: Object.values(table) };
  const last = Math.max(1, Math.min(upTo || 1, weekOf(today, start)));
  for (let w = 1; w <= last; w++) {
    const [from, to] = weekRange(w, start), done = today > to, pts = weekPoints(rows, w, start);
    const games = pairings(tids, w).map(([a, b]) => {
      const g = { a, b, pa: pts[a] || 0, pb: b ? pts[b] || 0 : null, win: null };
      if (b && done) {
        g.win = g.pa > g.pb ? a : g.pb > g.pa ? b : 'draw';
        for (const t of [a, b]) {
          const row = table[t];
          row.pf = round1(row.pf + (pts[t] || 0));
          if (g.win === 'draw') row.d += 1; else if (g.win === t) row.w += 1; else row.l += 1;
        }
      }
      return g;
    });
    weeks.push({ n: w, from, to, done, games, pts });
  }
  const list = Object.values(table).sort((x, y) => y.w - x.w || y.d - x.d || y.pf - x.pf || x.tid.localeCompare(y.tid));
  return { weeks, table: list };
}

// ---------- awards and badges (for fun, never added to totals) ----------
// rows: leaderboard rows (all players counted). sold: state.sold. Prices in lakh.
export function awards({ rows, sold, start, today, h2h = null, bonus = {} }) {
  const out = {};
  const own = [];
  for (const r of rows) for (const [pid, d] of Object.entries(r.detail || {})) own.push({ pid, tid: r.tid, ...d });
  const price = (pid) => sold?.[pid]?.p || 0;
  const played = new Set(rows.flatMap((r) => r.perMatch.map((m) => m.id))).size;
  if (!played) return out;
  // Most points for each crore paid (players bought for something).
  const value = own.filter((o) => price(o.pid) > 0).map((o) => ({ ...o, per: round1(o.base / (price(o.pid) / 100)) }));
  if (value.length) out.bestBuy = value.reduce((a, b) => (b.per > a.per ? b : a));
  // Fewest points per crore among the pricier half of the squads, once a few matches are in.
  const prices = Object.entries(sold || {}).filter(([, v]) => v?.t && v.t !== '_out' && v.p > 0).map(([, v]) => v.p).sort((a, b) => a - b);
  const mid = prices.length ? prices[Math.floor(prices.length / 2)] : 0;
  const pricey = Object.entries(sold || {}).filter(([, v]) => v?.p > 0 && v.p >= mid && !v.repl)
    .map(([pid, v]) => { const mine = own.filter((o) => o.pid === pid); const base = round1(mine.reduce((s, o) => s + o.base, 0)); return { pid, tid: mine[0]?.tid || v.outOf || v.t, base, per: round1(base / (v.p / 100)) }; });
  if (played >= 3 && pricey.length) out.worstBuy = pricey.reduce((a, b) => (b.per < a.per || (b.per === a.per && price(b.pid) > price(a.pid)) ? b : a));
  if (own.length) out.mvp = own.reduce((a, b) => (b.base > a.base ? b : a));
  // Captain's call: most extra points from captain and vice-captain picks.
  const ext = rows.filter((r) => r.extra > 0);
  if (ext.length) out.captain = ext.reduce((a, b) => (b.extra > a.extra ? b : a));
  const picks = Object.entries(bonus).filter(([, v]) => v > 0);
  if (picks.length) { const [tid, pts] = picks.reduce((a, b) => (b[1] > a[1] ? b : a)); out.oracle = { tid, pts }; }
  // Highest single-match team score and player score.
  let bestTeamGame = null, bestPlayerGame = null;
  for (const r of rows) for (const m of r.perMatch) {
    if (!bestTeamGame || m.pts > bestTeamGame.pts) bestTeamGame = { tid: r.tid, id: m.id, pts: m.pts };
    for (const sc of m.scores || []) if (!bestPlayerGame || sc.base > bestPlayerGame.base) bestPlayerGame = { tid: r.tid, id: m.id, pid: sc.pid, base: sc.base };
  }
  out.bestTeamGame = bestTeamGame; out.bestPlayerGame = bestPlayerGame;
  // Week awards: the latest week with points in it.
  if (start) {
    let w = weekOf(today, start);
    const has = (n) => rows.some((r) => r.perMatch.some((m) => weekOf(m.date, start) === n));
    while (w > 0 && !has(w)) w -= 1;
    if (w > 0) {
      const wp = weekPoints(rows, w, start);
      const [tid, pts] = Object.entries(wp).reduce((a, b) => (b[1] > a[1] ? b : a));
      const per = {};
      for (const r of rows) for (const m of r.perMatch) if (weekOf(m.date, start) === w) for (const sc of m.scores || []) {
        const k = `${r.tid}|${sc.pid}`; per[k] = round1((per[k] || 0) + sc.base);
      }
      const top = Object.entries(per).reduce((a, b) => (b[1] > a[1] ? b : a), ['', -1]);
      const [ttid, pid] = top[0].split('|');
      out.week = { n: w, range: weekRange(w, start), done: today > weekRange(w, start)[1], team: { tid, pts }, mvp: pid ? { tid: ttid, pid, base: top[1] } : null };
    }
  }
  if (h2h?.table?.some((t) => t.w > 0)) out.h2h = h2h.table[0];
  return out;
}
// Badges by team, from the awards above.
export function badges(aw, rows) {
  const out = {};
  const add = (tid, b) => { if (tid) (out[tid] ||= []).push(b); };
  if (rows?.length && rows[0].total > 0) add(rows[0].tid, { k: 'top', label: 'Top of the table' });
  if (aw.week?.team?.pts > 0) add(aw.week.team.tid, { k: 'week', label: `Team of week ${aw.week.n}` });
  if (aw.mvp) add(aw.mvp.tid, { k: 'mvp', label: 'Has the season MVP' });
  if (aw.bestBuy) add(aw.bestBuy.tid, { k: 'buy', label: 'Best buy' });
  if (aw.worstBuy) add(aw.worstBuy.tid, { k: 'flop', label: 'Worst buy' });
  if (aw.captain) add(aw.captain.tid, { k: 'cap', label: "Captain's call" });
  if (aw.oracle) add(aw.oracle.tid, { k: 'oracle', label: 'Best at picks' });
  if (aw.h2h) add(aw.h2h.tid, { k: 'h2h', label: 'Head-to-head leader' });
  return out;
}

function round1(x) {
  return Math.round(x * 10) / 10;
}
