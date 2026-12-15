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

// Returns rows sorted by total: { tid, total, played: matches with points, perMatch: [{id, pts, top}], best }
export function leaderboard({ teams, sold, caps, points, bestN = 0, cX = CAPTAIN_X, vcX = VICE_X, moves = null, bonus = null }) {
  const byPid = movesByPlayer(moves);
  const squadsOn = (date) => {
    const sq = {};
    for (const tid of Object.keys(teams || {})) sq[tid] = [];
    for (const pid of Object.keys(sold || {})) { const t = ownerAt(pid, sold, byPid, date); if (sq[t]) sq[t].push(pid); }
    return sq;
  };
  const squads = squadsOn('9999-12-31');

  const rows = Object.keys(squads).map((tid) => ({ tid, total: 0, perMatch: [], players: {} }));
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
      for (const sc of counted) row.players[sc.pid] = round1((row.players[sc.pid] || 0) + sc.pts);
      if (scores.length) row.perMatch.push({ id: m.id, date: m.date, pts, top: scores[0], scores: counted, cap });
    }
  }
  for (const row of rows) { row.bonus = bonus?.[row.tid] || 0; row.total = round1(row.total + row.bonus); }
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

function round1(x) {
  return Math.round(x * 10) / 10;
}
