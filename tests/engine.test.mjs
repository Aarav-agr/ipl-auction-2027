import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../js/engine.js';
import { leaderboard, capsFor, istDate, predictionBonus, revealed, fixtureStart, headToHead, pairings, awards, badges, weekOf } from '../js/league.js';
import { LocalDB } from '../js/db.js';
import { analyse, fairPrices } from '../js/analysis.js';

const P = {
  a: { id: 'a', base: 200, overseas: false }, b: { id: 'b', base: 50, overseas: true },
  c: { id: 'c', base: 30, overseas: true }, d: { id: 'd', base: 100, overseas: false },
};
const S = { ...E.DEFAULT_SETTINGS, purse: 1000, squadSize: 3, timer: 10, overseasMax: 1 };
const T = ['t1', 't2'];
const bases = Object.fromEntries(Object.values(P).map((p) => [p.id, p.base]));
const fixedOrder = () => 0.999; // shuffle keeps order with this rand

function started(now = 0) {
  return E.startRound(null, S, ['a', 'b', 'c', 'd'], bases, T, now, fixedOrder);
}

test('increments and formatting', () => {
  assert.equal(E.nextBid({ base: 200, bid: 0, bidder: null }), 200);
  assert.equal(E.nextBid({ base: 50, bid: 95, bidder: 't1' }), 100);
  assert.equal(E.nextBid({ base: 50, bid: 150, bidder: 't1' }), 160);
  assert.equal(E.nextBid({ base: 50, bid: 480, bidder: 't1' }), 500);
  assert.equal(E.nextBid({ base: 50, bid: 500, bidder: 't1' }), 525);
  assert.equal(E.fmt(1325), '₹13.25 Cr');
  assert.equal(E.fmt(1300), '₹13 Cr');
  assert.equal(E.fmt(1350), '₹13.5 Cr');
  assert.equal(E.fmt(75), '₹75 L');
  assert.equal(E.reauctionBase(30), 20);
  assert.equal(E.reauctionBase(200), 100);
});

test('bidding, timer reset, sale and purse', () => {
  let st = started(0);
  assert.equal(st.phase, 'live');
  assert.equal(st.cur.pid, 'a');
  assert.equal(st.purse.t1, 1000);
  assert.equal(E.applyBid(st, S, 't1', 150, P, 1000), undefined, 'below base');
  st = E.applyBid(st, S, 't1', 200, P, 1000);
  assert.equal(st.cur.bidder, 't1');
  assert.equal(E.applyBid(st, S, 't1', 220, P, 1500), undefined, 'cannot outbid yourself');
  assert.equal(E.applyBid(st, S, 't2', 210, P, 1500), undefined, 'step above 2 Cr is 20 L');
  st = E.applyBid(st, S, 't2', 220, P, 12000);
  assert.equal(st.cur.endsAt, 22000, 'timer reset by bid');
  assert.equal(E.resolveCurrent(st, S, T, 21000, 'a'), undefined, 'not over yet');
  assert.equal(E.resolveCurrent(st, S, T, 23000, 'zzz'), undefined, 'guard on player id');
  st = E.resolveCurrent(st, S, T, 23000, 'a');
  assert.deepEqual(st.sold.a, { t: 't2', p: 220, at: 23000, r: 1 });
  assert.equal(st.purse.t2, 780);
  assert.equal(st.cur.pid, 'b');
  assert.deepEqual(st.lastSold, ['a']);
});

test('reserve rule and overseas cap', () => {
  let st = started(0);
  // t1 has 1000, squad 3: buying first player must keep 2*20 = 40 back.
  assert.match(E.bidBlocker(st, S, 't1', 970, P, 1), /Max you can bid is ₹9.6 Cr/);
  st = E.applyBid(st, S, 't1', 200, P, 1);
  st = E.resolveCurrent(st, S, T, 99999, 'a'); // t1 buys a
  st = E.applyBid(st, S, 't1', 50, P, 100000);
  st = E.resolveCurrent(st, S, T, 200000, 'b'); // t1 buys overseas b
  assert.equal(st.cur.pid, 'c');
  assert.match(E.bidBlocker(st, S, 't1', 30, P, 200001), /overseas/);
  assert.equal(E.bidBlocker(st, S, 't2', 30, P, 200001), null);
});

test('unsold, nominations, re-auction at half base, then done', () => {
  let st = started(0);
  for (const pid of ['a', 'b', 'c', 'd']) st = E.resolveCurrent(st, S, T, 1e9 + st.cur.endsAt, pid);
  assert.equal(st.phase, 'nominate');
  assert.deepEqual(Object.keys(st.unsold).sort(), ['a', 'b', 'c', 'd']);
  st = E.toggleNomination(st, 'd', 't1');
  st = E.toggleNomination(st, 'c', 't2');
  st = E.toggleNomination(st, 'c', 't2'); // un-nominate
  assert.deepEqual(Object.keys(st.noms), ['d']);
  const nb = { ...st.bases, d: E.reauctionBase(st.bases.d) };
  st = E.startRound(st, S, Object.keys(st.noms), nb, T, 5e9, fixedOrder);
  assert.equal(st.round, 2);
  assert.equal(st.cur.pid, 'd');
  assert.equal(st.cur.base, 50);
  assert.ok(!st.unsold.d && st.unsold.a);
  st = E.applyBid(st, S, 't1', 50, P, 5e9 + 1);
  st = E.resolveCurrent(st, S, T, 6e9, 'd');
  assert.equal(st.sold.d.r, 2);
  assert.equal(st.phase, 'nominate', 'others still unsold');
  st = E.finish(st);
  assert.equal(st.phase, 'done');
});

test('undo last sale puts the player back up and refunds', () => {
  let st = started(0);
  st = E.applyBid(st, S, 't1', 200, P, 1);
  st = E.resolveCurrent(st, S, T, 99999, 'a');
  assert.equal(st.cur.pid, 'b');
  st = E.undoLastSale(st, S, 100000);
  assert.equal(st.cur.pid, 'a');
  assert.equal(st.purse.t1, 1000);
  assert.ok(!st.sold.a);
  st = E.resolveCurrent(st, S, T, 1e9, 'a'); // nobody bids this time
  assert.equal(st.cur.pid, 'b', 'b comes next after the undone player');
  assert.ok(st.unsold.a);
});

test('pause stops the clock; verbal sale checks purse', () => {
  let st = started(0);
  st = E.togglePause(st, 5000);
  assert.ok(st.cur.paused);
  assert.equal(E.resolveCurrent(st, S, T, 1e9, 'a'), undefined);
  assert.equal(E.applyBid(st, S, 't1', 200, P, 6000), undefined);
  st = E.togglePause(st, 100000);
  assert.ok(!st.cur.paused && st.cur.endsAt === 100000 + st.cur.left);
  assert.equal(E.hostSell(st, S, T, 't1', 990, P, 1, 'a'), undefined, 'over reserve');
  st = E.hostSell(st, S, T, 't1', 300, P, 1, 'a');
  assert.equal(st.sold.a.p, 300);
  st = E.hostSell(st, S, T, null, 0, P, 2, 'b');
  assert.ok(st.unsold.b);
});

test('auction ends when every squad is full', () => {
  const S2 = { ...S, squadSize: 1, overseasMax: 0 };
  let st = E.startRound(null, S2, ['a', 'b', 'c', 'd'], bases, T, 0, fixedOrder);
  st = E.applyBid(st, S2, 't1', 200, P, 1); st = E.resolveCurrent(st, S2, T, 1e9, 'a');
  st = E.applyBid(st, S2, 't2', 50, P, 1e9 + 1); st = E.resolveCurrent(st, S2, T, 2e9, 'b');
  assert.equal(st.phase, 'done');
  assert.match(E.bidBlocker({ ...st, phase: 'live', cur: { pid: 'c', base: 30, bid: 0, endsAt: 9e9 } }, S2, 't1', 30, P, 2e9), /squad is full/);
});

test('captain choice applies from the next day (IST)', () => {
  const day1 = Date.parse('2027-03-25T20:00:00+05:30');
  const day2 = Date.parse('2027-03-26T10:00:00+05:30');
  assert.equal(istDate(Date.parse('2027-03-25T23:00:00Z')), '2027-03-26');
  const hist = { [day1]: { c: 'a', vc: 'b' }, [day2]: { c: 'b', vc: 'a' } };
  assert.deepEqual(capsFor(hist, '2027-03-25'), { c: null, vc: null });
  assert.deepEqual(capsFor(hist, '2027-03-26'), { c: 'a', vc: 'b' });
  assert.deepEqual(capsFor(hist, '2027-03-27'), { c: 'b', vc: 'a' });
});

test('leaderboard totals, multipliers, best N', () => {
  const teams = { t1: {}, t2: {} };
  const sold = { a: { t: 't1', p: 1 }, b: { t: 't1', p: 1 }, c: { t: 't2', p: 1 } };
  const caps = { t1: { [Date.parse('2027-03-20T12:00:00+05:30')]: { c: 'a', vc: 'b' } } };
  const points = { matches: [
    { id: 'm1', date: '2027-03-26', players: { a: { pts: 50 }, b: { pts: 10 }, c: { pts: 100 }, d: { pts: 999 } } },
    { id: 'm2', date: '2027-03-27', players: { b: { pts: 20 }, c: { pts: -2 } } },
  ] };
  const rows = leaderboard({ teams, sold, caps, points });
  const t1 = rows.find((r) => r.tid === 't1'), t2 = rows.find((r) => r.tid === 't2');
  assert.equal(t1.total, 50 * 2 + 10 * 1.5 + 20 * 1.5);
  assert.equal(t2.total, 98);
  assert.equal(rows[0].tid, 't1');
  assert.equal(rows[0].rank, 1);
  const best1 = leaderboard({ teams, sold, caps, points, bestN: 1 });
  assert.equal(best1.find((r) => r.tid === 't1').total, 100 + 30);
});

test('LocalDB transactions and subscriptions', async () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const db = new LocalDB(storage, 'test-db');
  const seen = [];
  const off = db.subscribe('rooms/ABCDE', (v) => seen.push(v));
  await db.set('rooms/ABCDE/meta', { name: 'x', empty: {} });
  const r1 = await db.transaction('rooms/ABCDE/state', (st) => E.startRound(st, S, ['a', 'b'], bases, T, 0, fixedOrder));
  assert.ok(r1.committed);
  const r2 = await db.transaction('rooms/ABCDE/state', () => undefined);
  assert.ok(!r2.committed);
  const room = await db.get('rooms/ABCDE');
  assert.equal(room.meta.empty, undefined, 'empty objects dropped like Firebase');
  assert.equal(room.state.cur.pid, 'a');
  assert.ok(seen.length >= 2);
  off();
  db.channel?.close?.();
});

test('fixed bid step and defaults', () => {
  assert.equal(E.nextBid({ base: 50, bid: 500, bidder: 't1' }, { step: 10 }), 510);
  const s = E.withDefaults({ purse: 500, minRole: { WK: 2 } });
  assert.equal(s.minRole.WK, 2);
  assert.equal(s.minRole.BOWL, 0);
  assert.equal(s.cX, 2);
});

test('auction order: marquee, role and team sets', () => {
  const PP = {
    w: { id: 'w', role: 'WK', team: 'MI' }, x: { id: 'x', role: 'BOWL', team: 'CSK' },
    y: { id: 'y', role: 'BAT', team: 'RCB' }, z: { id: 'z', role: 'BOWL', team: 'MI' },
  };
  const b = { w: 50, x: 200, y: 100, z: 150 };
  const ids = ['w', 'x', 'y', 'z'];
  assert.deepEqual(E.orderQueue(ids, { order: 'marquee' }, b, PP, fixedOrder), ['x', 'z', 'y', 'w']);
  assert.deepEqual(E.orderQueue(ids, { order: 'role' }, b, PP, fixedOrder), ['w', 'y', 'x', 'z']);
  assert.deepEqual(E.orderQueue(ids, { order: 'team' }, b, PP, fixedOrder), ['x', 'z', 'w', 'y']);
  const PS = { w: { ...PP.w, set: 1 }, x: { ...PP.x, set: 2 }, y: { ...PP.y, set: 0 }, z: { ...PP.z, set: 1 } };
  assert.deepEqual(E.orderQueue(ids, { order: 'sets' }, b, PS, fixedOrder), ['y', 'w', 'z', 'x']);
  const st = E.startRound(null, { ...S, order: 'marquee' }, ids, b, T, 0, fixedOrder, PP);
  assert.equal(st.cur.pid, 'x');
});

test('role minimums block buys that would leave no room', () => {
  const PP = {
    a: { id: 'a', role: 'BAT', overseas: false }, b: { id: 'b', role: 'BAT', overseas: false },
    c: { id: 'c', role: 'WK', overseas: false },
  };
  const s = { ...S, squadSize: 2, overseasMax: 0, minRole: { WK: 1, BAT: 0, AR: 0, BOWL: 0 } };
  let st = { phase: 'live', sold: { a: { t: 't1', p: 50 } }, purse: { t1: 950, t2: 1000 }, cur: { pid: 'b', base: 50, bid: 0, bidder: null, endsAt: 1e9 } };
  assert.match(E.purseBlocker(st, s, 't1', 50, 'b', PP), /1 more wicketkeepers/);
  assert.equal(E.purseBlocker(st, s, 't1', 50, 'c', PP), null);
  assert.equal(E.purseBlocker(st, s, 't2', 50, 'b', PP), null);
  assert.equal(E.maxBidFor(st, s, 't1', 'c', PP), 950);
  assert.equal(E.maxBidFor(st, s, 't2', 'c', PP), 980);
});

test('custom captain multipliers', () => {
  const teams = { t1: { name: 'A' } };
  const sold = { a: { t: 't1', p: 100 } };
  const caps = { t1: { 1: { c: 'a', vc: null } } };
  const points = { matches: [{ id: 'm1', date: '2027-04-01', players: { a: { pts: 10 } } }] };
  assert.equal(leaderboard({ teams, sold, caps, points, cX: 3 })[0].total, 30);
});

test('trades check squads and move points by date', () => {
  const PP = {
    a: { id: 'a', name: 'A', role: 'BAT', overseas: false }, b: { id: 'b', name: 'B', role: 'BOWL', overseas: true },
    c: { id: 'c', name: 'C', role: 'WK', overseas: true }, d: { id: 'd', name: 'D', role: 'AR', overseas: false },
  };
  const st = { phase: 'done', sold: { a: { t: 't1', p: 100 }, b: { t: 't1', p: 50 }, c: { t: 't2', p: 80 }, d: { t: 't2', p: 60 } } };
  const set = { ...E.DEFAULT_SETTINGS, squadSize: 3, overseasMax: 1 };
  const tr = { from: 't1', to: 't2', give: ['a'], get: ['d'] };
  assert.equal(E.tradeBlocker(st, set, tr, PP), null);
  assert.match(E.tradeBlocker({ ...st, phase: 'live' }, set, tr, PP), /once the auction is over/);
  assert.match(E.tradeBlocker(st, set, { ...tr, get: [] }, PP), /at least one player/);
  assert.match(E.tradeBlocker(st, set, { ...tr, get: ['c'] }, PP, { t1: 'Lions' }), /Lions would have 2 overseas/);
  assert.match(E.tradeBlocker(st, { ...set, minRole: { WK: 1, BAT: 0, AR: 0, BOWL: 0 } }, { from: 't2', to: 't1', give: ['c'], get: ['a'] }, PP), /below 1 wicketkeeper/);
  assert.match(E.tradeBlocker(st, set, { ...tr, give: ['c'] }, PP), /no longer in that squad/);
  assert.match(E.tradeBlocker(st, { ...set, trades: false }, tr, PP), /turned trades off/);

  // Trade on 3 Apr (IST): the 2 Apr match stays with t1, the 5 Apr match goes to t2.
  const at = Date.parse('2027-04-03T06:00:00Z');
  const after = E.applyTrade(st, tr, at);
  assert.equal(after.sold.a.t, 't2'); assert.equal(after.sold.d.t, 't1'); assert.equal(st.sold.a.t, 't1');
  const points = { matches: [
    { id: 'm1', date: '2027-04-02', players: { a: { pts: 10 } } },
    { id: 'm2', date: '2027-04-03', players: { a: { pts: 7 } } },
    { id: 'm3', date: '2027-04-05', players: { a: { pts: 20 }, d: { pts: 5 } } },
  ] };
  const rows = leaderboard({ teams: { t1: {}, t2: {} }, sold: after.sold, caps: {}, points, moves: after.moves });
  const tot = Object.fromEntries(rows.map((r) => [r.tid, r.total]));
  assert.deepEqual(tot, { t1: 22, t2: 20 });
});

test('match picks stay hidden until the next IST day and add bonus', () => {
  const fixtures = { f1: { id: 'f1', date: '2027-04-01', time: '19:30', a: 'CSK', b: 'MI' }, f2: { id: 'f2', date: '2027-04-02', time: '15:30', a: 'RCB', b: 'KKR' } };
  const preds = { f1: { t1: { w: 'CSK' }, t2: { w: 'MI' } }, f2: { t1: { w: 'RCB' }, t2: { w: 'RCB' } } };
  const points = { matches: [
    { id: 'm1', date: '2027-04-01', teams: ['MI', 'CSK'], winner: 'CSK', players: {} },
    { id: 'm2', date: '2027-04-02', teams: ['RCB', 'KKR'], winner: 'RCB', players: {} },
  ] };
  assert.equal(fixtureStart(fixtures.f1), Date.parse('2027-04-01T14:00:00Z'));
  const lateSameDay = Date.parse('2027-04-01T18:00:00Z'); // 11:30 PM IST, still Apr 1
  assert.equal(revealed(fixtures.f1, lateSameDay), false);
  assert.deepEqual(predictionBonus({ fixtures, preds, points, pts: 25, now: lateSameDay }), {});
  const nextMorning = Date.parse('2027-04-01T19:00:00Z'); // 12:30 AM IST Apr 2
  assert.deepEqual(predictionBonus({ fixtures, preds, points, pts: 25, now: nextMorning }), { t1: 25 });
  const later = Date.parse('2027-04-03T02:00:00Z');
  assert.deepEqual(predictionBonus({ fixtures, preds, points, pts: 25, now: later }), { t1: 50, t2: 25 });
  assert.deepEqual(predictionBonus({ fixtures, preds, points, pts: 0, now: later }), {});
  const rows = leaderboard({ teams: { t1: {}, t2: {} }, sold: {}, caps: {}, points, bonus: { t2: 25 } });
  assert.equal(rows[0].tid, 't2');
  assert.equal(rows[0].total, 25);
});

test('market prices follow form, and a breakout player gets expensive fast', async () => {
  const { marketPrices, priceOfRating, startRating } = await import('../js/market.js');
  assert.equal(priceOfRating(12), 20);
  assert.equal(priceOfRating(30), 100);
  assert.equal(Math.round(startRating(undefined, undefined)), 16); // no history: starts low
  const players = { x: { team: 'CSK' }, y: { team: 'CSK' }, z: { team: 'MI' }, n: { team: 'CSK' } };
  const points = { history: { '2026': { x: { m: 10, pts: 300 }, y: { m: 10, pts: 300 } } }, matches: [
    { id: '1', date: '2027-03-26', teams: ['CSK', 'RCB'], players: { x: { pts: 120 }, n: { pts: 85 } } },
    { id: '2', date: '2027-03-28', teams: ['CSK', 'MI'], players: { x: { pts: 0 }, n: { pts: 95 } } },
  ] };
  const pr = marketPrices({ pids: ['x', 'y', 'z', 'n'], players, points });
  assert.equal(pr.x.start, pr.y.start);
  assert.ok(pr.x.hist[0].price > pr.x.start, 'big game raises price');
  assert.ok(pr.x.price < pr.x.hist[0].price, 'duck lowers price');
  assert.ok(pr.y.price < pr.y.start, 'player left out falls');
  assert.equal(pr.z.hist.length, 1);
  assert.equal(pr.n.start, 25);
  assert.ok(pr.n.price >= 400, `breakout player costs ${pr.n.price} L after two big games`);
  assert.deepEqual(marketPrices({ pids: ['x', 'y', 'z', 'n'], players, points }), pr); // same on every phone
});

test('injury replacement checks budget and top players, keeps old points', () => {
  const PB = { a: { id: 'a', role: 'BAT' }, b: { id: 'b', role: 'BOWL' }, c: { id: 'c', role: 'BAT' }, m: { id: 'm', role: 'BAT' }, n: { id: 'n', role: 'BAT', overseas: true } };
  const st = { phase: 'done', sold: { a: { t: 't1', p: 300 }, b: { t: 't1', p: 50 }, c: { t: 't2', p: 100 } }, purse: { t1: 200, t2: 500 } };
  const s = { ...E.DEFAULT_SETTINGS, topN: 1, overseasMax: 0 };
  const top = E.topPlayers(st, 't1', 1, {});
  assert.deepEqual(top, ['a']);
  assert.deepEqual(E.topPlayers(st, 't1', 1, { b: 40 }), ['b']);
  const req = { tid: 't1', out: 'a', in: 'm' };
  assert.equal(E.replaceBlocker(st, s, req, 500, PB, ['m', 'n'], top), null);
  assert.match(E.replaceBlocker(st, s, req, 505, PB, ['m', 'n'], top), /more than/);
  assert.match(E.replaceBlocker(st, s, { tid: 't1', out: 'b', in: 'm' }, 10, PB, ['m'], top), /top 1/);
  assert.match(E.replaceBlocker(st, s, { tid: 't1', out: 'a', in: 'c' }, 10, PB, ['m'], top), /not on the market/);
  const at = Date.parse('2027-03-27T10:00:00Z');
  const next = E.applyReplacement(st, req, 450, at);
  assert.equal(next.purse.t1, 50);
  assert.deepEqual(E.squadOf(next, 't1').sort(), ['b', 'm']);
  const points = { matches: [
    { id: '1', date: '2027-03-27', players: { a: { pts: 30 }, m: { pts: 70 } } },
    { id: '2', date: '2027-03-28', players: { a: { pts: 40 }, m: { pts: 5 } } },
  ] };
  const rows = leaderboard({ teams: { t1: {}, t2: {} }, sold: next.sold, moves: next.moves, caps: {}, points });
  assert.equal(rows.find((r) => r.tid === 't1').total, 35); // a's 30 on swap day, m's 5 after
});

test('points breakdown adds up: players + captain extra + picks = total', () => {
  const teams = { t1: {}, t2: {} };
  const sold = { a: { t: 't1', p: 200 }, b: { t: 't1', p: 50 }, c: { t: 't2', p: 100 }, d: { t: 't2', p: 400 } };
  const caps = { t1: { k: { c: 'a', vc: 'b', at: Date.parse('2027-03-20T10:00:00+05:30') } } };
  const points = { matches: [
    { id: '1', date: '2027-03-27', players: { a: { pts: 10 }, b: { pts: 20 }, c: { pts: 30 }, d: { pts: 1 } } },
    { id: '2', date: '2027-03-29', players: { a: { pts: 5 }, c: { pts: 40 }, d: { pts: 2 } } },
  ] };
  const rows = leaderboard({ teams, sold, caps, points, bonus: { t1: 25 } });
  const t1 = rows.find((r) => r.tid === 't1');
  assert.equal(t1.base, 35);
  assert.equal(t1.extra, 25); // a: 15 extra as captain twice, b: 10 extra as vice once
  assert.equal(t1.bonus, 25);
  assert.equal(t1.total, t1.base + t1.extra + t1.bonus);
  assert.deepEqual(t1.detail.a, { pts: 30, base: 15, extra: 15, m: 2, c: 2, vc: 0 });
  assert.deepEqual(t1.detail.b, { pts: 30, base: 20, extra: 10, m: 1, c: 0, vc: 1 });
  for (const r of rows) assert.equal(Math.round((Object.values(r.detail).reduce((s, d) => s + d.pts, 0) + r.bonus) * 10) / 10, r.total);
});

test('head-to-heads: round robin, weekly winners, never change totals', () => {
  const ids = ['ta1', 'tb1', 'tc1', 'td1', 'te1'];
  const met = new Set();
  for (let w = 1; w <= 5; w++) for (const [a, b] of pairings(ids, w)) if (b) met.add([a, b].sort().join());
  assert.equal(met.size, 10);
  assert.equal(weekOf('2027-04-04', '2027-03-26'), 2); // Sunday after the first full week
  const teams = { ta1: {}, tb1: {}, tc1: {}, td1: {} };
  const sold = { a: { t: 'ta1', p: 100 }, b: { t: 'tb1', p: 100 }, c: { t: 'tc1', p: 100 }, d: { t: 'td1', p: 100 } };
  const points = { matches: [
    { id: '1', date: '2027-03-26', players: { a: { pts: 50 }, b: { pts: 10 }, c: { pts: 30 }, d: { pts: 30 } } },
    { id: '2', date: '2027-03-30', players: { a: { pts: 1 }, b: { pts: 90 }, c: { pts: 5 }, d: { pts: 6 } } },
  ] };
  const rows = leaderboard({ teams, sold, caps: {}, points });
  const before = rows.map((r) => r.total).join();
  const h = headToHead({ rows, start: '2027-03-26', today: '2027-04-01', upTo: 2 });
  assert.equal(h.weeks.length, 2);
  assert.equal(h.weeks[0].done, true);
  assert.equal(h.weeks[1].done, false); // week 2 still running on Apr 1
  const g1 = h.weeks[0].games;
  assert.deepEqual(g1.map((g) => [g.a, g.b, g.win]), [['ta1', 'td1', 'ta1'], ['tb1', 'tc1', 'tc1']]);
  assert.equal(h.table[0].tid, 'ta1'); // win with most points for
  assert.equal(h.table.reduce((s, t) => s + t.w + t.d + t.l, 0), 4);
  assert.equal(rows.map((r) => r.total).join(), before);
  const h2 = headToHead({ rows, start: '2027-03-26', today: '2027-04-05', upTo: 2 });
  assert.equal(h2.weeks[1].done, true);
});

test('awards and badges', () => {
  const teams = { t1: {}, t2: {} };
  const sold = { a: { t: 't1', p: 1000 }, b: { t: 't1', p: 25 }, c: { t: 't2', p: 500 }, d: { t: 't2', p: 30 } };
  const mk = (id, date, pts) => ({ id, date, players: pts });
  const points = { matches: [
    mk('1', '2027-03-26', { a: { pts: 5 }, b: { pts: 40 }, c: { pts: 60 }, d: { pts: 10 } }),
    mk('2', '2027-03-27', { a: { pts: 0 }, b: { pts: 30 }, c: { pts: 80 }, d: { pts: 10 } }),
    mk('3', '2027-03-30', { a: { pts: 2 }, b: { pts: 10 }, c: { pts: 20 }, d: { pts: 99 } }),
  ] };
  const rows = leaderboard({ teams, sold, caps: {}, points, bonus: { t1: 25 } });
  const aw = awards({ rows, sold, start: '2027-03-26', today: '2027-03-31', bonus: { t1: 25 } });
  assert.equal(aw.bestBuy.pid, 'd'); // 119 pts for 0.3 crore
  assert.equal(aw.worstBuy.pid, 'a'); // 7 pts for 10 crore
  assert.equal(aw.mvp.pid, 'c');
  assert.equal(aw.oracle.tid, 't1');
  assert.equal(aw.week.n, 2);
  assert.equal(aw.week.mvp.pid, 'd');
  assert.equal(aw.bestPlayerGame.pid, 'd');
  const bd = badges(aw, rows);
  assert.ok(bd.t2.some((b) => b.k === 'top'));
  assert.ok(bd.t1.some((b) => b.k === 'flop'));
  assert.equal(rows.find((r) => r.tid === 't1').total, 87 + 25); // awards add nothing
  assert.deepEqual(awards({ rows: leaderboard({ teams, sold, caps: {}, points: { matches: [] } }), sold, start: null, today: '2027-03-01' }), {});
});

test('whole purse: no money is kept back for empty places', () => {
  const s = { ...S, purse: 1000, squadSize: 5, overseasMax: 0, reserve: 0 }, st = E.startRound(null, s, ['a', 'b', 'c', 'd'], bases, T, 0, fixedOrder);
  assert.equal(E.maxBidFor(st, s, 't1', 'a', P), 1000);
  assert.equal(E.bidBlocker(st, s, 't1', 1000, P, 1), null);
  assert.match(E.bidBlocker(st, s, 't1', 1005, P, 1), /only ₹10 Cr left/);
  const b = { ...st, cur: E.bidCur(st.cur, s, 't1', 1000, 1, 'a') };
  let n = E.resolveCurrent(b, { ...S, squadSize: 5 }, T, b.cur.endsAt + 1, 'a'); // closed by a phone that still has the old limit
  assert.equal(n.purse.t1, 0); assert.equal(n.sold.a.p, 1000); assert.equal(n.cur.pid, 'b');
  assert.match(E.bidBlocker(n, s, 't1', 50, P, n.cur.endsAt - 1), /no money left/);
  for (const p of ['b', 'c', 'd']) n = E.resolveCurrent(n, s, T, n.cur.endsAt + 1, p); // nobody can or wants to bid
  assert.equal(n.phase, 'nominate');
  assert.equal(E.finish(n).phase, 'done');
  assert.equal(E.maxBidFor(st, { ...s, reserve: undefined }, 't1', 'a', P), 920); // old databases keep the old limit
  const v = { ...s, mode: 'verbal' };
  assert.equal(E.hostSell(st, v, T, 't1', 1000, P, 1, 'a').purse.t1, 0);
  assert.equal(E.hostSell(st, v, T, 't1', 1001, P, 1, 'a'), undefined);
});

test('ten teams: squads shrink to what the pool can fill', () => {
  assert.equal(E.fitSquad(30, 8, 249), 30);
  assert.equal(E.fitSquad(30, 9, 249), 27);
  assert.equal(E.fitSquad(30, 10, 249), 24);
  assert.equal(E.fitSquad(20, 10, 249), 20);
  assert.equal(E.maxTeams(30, 249), 10);
  assert.equal(E.maxTeams(15, 249), 16);
  assert.equal(E.maxTeams(30, 40), 8); // never below 5 players each
});

test('a team that joined as the auction started gets a purse, once', () => {
  const st = started();
  const n = E.addLateTeams(st, S, ['t1', 't2', 't3']);
  assert.equal(n.purse.t3, S.purse);
  assert.equal(n.nt, 3);
  assert.equal(n.purse.t1, st.purse.t1);
  assert.equal(E.addLateTeams(n, S, ['t1', 't2', 't3']), undefined);
  assert.equal(E.addLateTeams(null, S, T), null);
});

test('a slow phone keeps the full timer after its bid', () => {
  const st = started(0), pid = st.cur.pid;
  const c = E.bidCur(st.cur, S, 't1', 500, 5000, pid, 1500);
  assert.equal(c.endsAt, 5000 + 1500 + S.timer * 1000);
  assert.equal(E.bidCur(c, S, 't1', 600, 5100, pid), undefined); // already leading
  assert.equal(E.bidCur(c, S, 't2', 600, 5100, 'other'), undefined); // that lot has gone
  assert.equal(E.bidCur(c, S, 't2', 600, c.endsAt + 1, pid, 9000), undefined); // too late however slow
});

test('player analysis: rank, form and fair price', () => {
  const pl = [['x', 'BAT'], ['y', 'BAT'], ['z', 'BOWL'], ['n', 'BAT']].map(([id, role]) => ({ id, role }));
  const h = { 2026: { x: { m: 14, pts: 840, last: [90, 90, 90, 80, 100] }, y: { m: 14, pts: 420, last: [30, 30, 30, 30, 30] }, z: { m: 3, pts: 90, last: [30, 30, 30] } }, 2025: {} };
  const a = analyse(pl, h);
  assert.equal(a.x.avg, 60); assert.equal(a.x.rank, 1); assert.equal(a.x.of, 3);
  assert.deepEqual([a.x.form, a.y.form, a.z.form, a.n.form], ['up', 'steady', 'few', 'new']);
  const f = fairPrices({ pids: ['x', 'y', 'z', 'n'], info: a, purses: 2000, slots: 3 });
  assert.ok(f.x > f.y && f.y >= 20);
  assert.equal(f.n, 20); // the one who misses out is worth the minimum
  assert.ok(Math.abs(f.x + f.y + f.z - 2000) < 60); // together they use up the money left
  assert.deepEqual(fairPrices({ pids: [], info: a, purses: 100, slots: 2 }), {});
});

test('fair price uses all-T20 values when every player has one, else IPL games alone', () => {
  const players = [{ id: 'x', role: 'BAT' }, { id: 'y', role: 'BAT' }], h = { 2026: { x: { m: 14, pts: 700 } } };
  assert.equal(analyse(players, h, { x: 300, y: 500 }).y.exp, 500);
  assert.equal(analyse(players, h, { x: 300, y: 500 }).y.rank, 1);
  assert.deepEqual(analyse(players, h, { x: 300 }), analyse(players, h));
  assert.deepEqual(analyse(players, h, null), analyse(players, h));
});
