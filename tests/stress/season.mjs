// Builds a finished 10-team league plus a whole made-up IPL 2027 season: used to test every
// season screen at full size. node tests/stress/season.mjs OUTDIR
import fs from 'node:fs';
import * as E from '../../js/engine.js';
import { istDate, revealAt, fixtureStart } from '../../js/league.js';
const DIR = new URL('../..', import.meta.url).pathname, OUT = process.argv[2] || '/tmp/season';
const pj = JSON.parse(fs.readFileSync(DIR + 'data/players.json')), players = pj.players, BY = Object.fromEntries(players.map((p) => [p.id, p]));
const real = JSON.parse(fs.readFileSync(DIR + 'data/points.json'));
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const NAMES = ['Bilaspur Blasters United', 'Raipur Rhinos', 'Mumbai Masala XI', 'The Royal Challengers 11', 'Kohli Fan Club', 'Dhoni Finishes Off', 'Super Over Specialists', 'Yorker Kings', 'No Ball No Problem', 'Powerplay Panthers WWWWW'];
const COL = ['#f5a623', '#4a90e2', '#e94e77', '#50e3c2', '#b388ff', '#7ed321', '#ff7043', '#26c6da', '#ffd54f', '#90a4ae'], EM = ['🦁', '🐯', '🦅', '🐺', '🦈', '🐉', '🔥', '⚡', '👑', '🚀'];
export function build({ nTeams = 10, now = Date.now() } = {}) {
  const tids = Array.from({ length: nTeams }, (_, i) => 'tteam' + 'abcdefghij'[i]);
  const settings = E.withDefaults({ squadSize: E.fitSquad(30, nTeams, players.length) });
  const start = now - 75 * 86400000, teams = Object.fromEntries(tids.map((t, i) => [t, { name: NAMES[i], color: COL[i], emoji: EM[i], joined: start + i }]));
  const pool = players.map((p) => p.id), bases = Object.fromEntries(players.map((p) => [p.id, p.base]));
  let t = start, st = E.startRound(null, settings, pool, bases, tids, t, rnd, BY), mid = null, nom = null;
  for (let g = 0; st.phase !== 'done' && g < 4000; g++) {
    if (st.phase === 'nominate') { nom ||= structuredClone(st); const un = Object.keys(st.unsold); if (st.round > 5) { st = E.finish(st); break; } st = E.startRound(st, settings, un, { ...bases, ...Object.fromEntries(un.map((p) => [p, E.reauctionBase(st.bases[p])])) }, tids, t, rnd, BY); continue; }
    const want = Math.pow(rnd(), 3) * BY[st.cur.pid].base * 4 + st.cur.base;
    const pass = st.round === 1 && rnd() < 0.12;
    for (let k = 0; k < 40 && !pass; k++) { const bid = E.nextBid(st.cur, settings), who = tids[ri(0, nTeams - 1)]; if (bid > want && st.cur.bidder) break; const nx = E.applyBid(st, settings, who, bid, BY, t, st.cur.pid); if (nx) st = nx; t += 900; }
    if (st.seq === 60 && !mid) mid = structuredClone(st);
    t = st.cur.endsAt + 1; st = E.resolveCurrent(st, settings, tids, t, st.cur.pid);
  }
  // season: 74 matches, two on some days, the last 6 days still to come
  const codes = Object.keys(pj.teams), matches = [], fixtures = {}, preds = {}, day0 = now - 62 * 86400000;
  for (let n = 1; n <= 74; n++) {
    const date = istDate(day0 + Math.floor((n - 1) * 0.92) * 86400000); let a = codes[ri(0, 9)], b; do { b = codes[ri(0, 9)]; } while (b === a);
    const f = { id: `m${n}`, date, time: '19:30', a, b }, s0 = fixtureStart(f); fixtures[f.id] = { ...f, start: s0, rev: revealAt(f) };
    preds[f.id] = Object.fromEntries(tids.filter(() => rnd() < 0.85).map((x) => [x, { w: rnd() < 0.5 ? a : b, at: s0 - 3600000 }]));
    if (s0 > now - 5 * 3600000) continue;
    const pl = {};
    for (const c of [a, b]) for (const p of players.filter((x) => x.team === c).sort(() => rnd() - 0.5).slice(0, 12)) {
      const bat = p.role !== 'BOWL' || rnd() < 0.3 ? [ri(0, 90), ri(4, 50), ri(0, 8), ri(0, 5), rnd() < 0.8 ? 1 : 0] : null, bowl = p.role === 'BOWL' || (p.role === 'AR' && rnd() < 0.8) ? [24, ri(14, 58), ri(0, 4)] : null;
      pl[p.id] = { pts: 4 + (bat ? bat[0] + bat[2] * 4 + bat[3] * 6 : 0) + (bowl ? bowl[2] * 30 + ri(0, 10) : 0), ...(bat ? { bat } : {}), ...(bowl ? { bowl } : {}), field: [rnd() < 0.3 ? 1 : 0, 0, 0] };
    }
    matches.push({ id: f.id, no: n, date, teams: [a, b], winner: rnd() < 0.5 ? a : b, players: pl });
  }
  const caps = Object.fromEntries(tids.map((x) => { const sq = E.squadOf(st, x); return [x, { a: { c: sq[0], vc: sq[1], at: start + 86400000 }, b: { c: sq[2], vc: sq[3], at: now - 20 * 86400000 } }]; }));
  st.trades = {}; const sq = tids.map((x) => E.squadOf(st, x));
  st.trades.tr1 = { from: tids[1], to: tids[0], give: [sq[1][0], sq[1][1]], get: [sq[0][4]], at: now - 86400000, status: 'open' };
  st.trades.tr2 = { from: tids[0], to: tids[3], give: [sq[0][5]], get: [sq[3][5], sq[3][6]], at: now - 3600000, status: 'open' };
  const mk = players.filter((p) => !st.sold[p.id]).map((p) => p.id);
  st.injuries = { i1: { tid: tids[2], out: E.topPlayers(st, tids[2], 15)[0], in: mk[0], note: 'ruled out of the season with a hamstring injury', at: now - 7200000, status: 'open' }, i2: { tid: tids[4], out: sq[4][1], in: mk[1] || mk[0], note: '', at: now - 9000000, status: 'declined' } };
  const LINES = ['🔥', 'Bhai itna paisa kyu diya usko 😂😂', 'sold!!', 'No way, that is the steal of the auction and nobody even bid against him, wake up everyone', 'gg', 'Supercalifragilisticexpialidociousandaverylongwordwithoutspaces'];
  const chat = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`${now - (60 - i) * 60000}-ab${i}`, { t: tids[i % nTeams], ...(i % 13 === 5 ? { s: 'six' } : { m: LINES[i % LINES.length] }), at: now - (60 - i) * 60000 }]));
  const meta = { name: 'Sunday Night IPL Gang 2027', hostTid: tids[0], created: start, settings };
  return { tids, room: { meta, teams, state: st, chat, caps, fixtures, preds }, mid, nom, points: { ...real, updatedAt: new Date(now).toISOString(), matches }, fixtures: Object.values(fixtures) };
}
if (process.argv[1] === new URL(import.meta.url).pathname) {
  const b = build(); fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(OUT + '/points.json', JSON.stringify(b.points)); fs.writeFileSync(OUT + '/fixtures.json', JSON.stringify({ fixtures: b.fixtures.map(({ start, rev, ...f }) => f) })); fs.writeFileSync(OUT + '/room.json', JSON.stringify({ room: b.room, mid: b.mid, nom: b.nom, tids: b.tids }));
  const sizes = Object.values(b.room.state.sold).reduce((a, x) => (a[x.t] = (a[x.t] || 0) + 1, a), {}); console.log('squads', Object.values(sizes).join(','), 'matches', b.points.matches.length, 'points.json KB', Math.round(fs.statSync(OUT + '/points.json').size / 1024), 'league KB', Math.round(JSON.stringify(b.room).length / 1024));
}
