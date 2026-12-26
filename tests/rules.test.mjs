// Checks database.rules.json against Firebase's local emulator: the moves the app makes
// must pass, and the attacks from the break test must fail.
//
// Run (needs Java and Node 20+):
//   mkdir /tmp/fbemu && cd /tmp/fbemu && npm i firebase-tools@15 firebase@10.12.2
//   (a firebase.json with "database": {"rules": "rules.json"}, "emulators": {"database": {"port": 9000}, "auth": {"port": 9099}})
//   npx firebase emulators:start --only database,auth --project demo-x
//   load database.rules.json into the emulator, then run this file from a folder that sees
//   /tmp/fbemu/node_modules (it imports 'firebase/app', 'firebase/database', 'firebase/auth').
import * as appMod from 'firebase/app';
import * as dbMod from 'firebase/database';
import * as authMod from 'firebase/auth';
import fs from 'node:fs';
import { FirebaseDB } from '../js/db.js';
import * as E from '../js/engine.js';

const DIR = new URL('..', import.meta.url).pathname;
const players = JSON.parse(fs.readFileSync(DIR + 'data/players.json')).players;
const BY = Object.fromEntries(players.map((p) => [p.id, p]));
const CONFIG = { apiKey: 'demo-key', projectId: 'demo-x', databaseURL: 'http://127.0.0.1:9000?ns=demo-x' };
const mk = (name) => FirebaseDB.create(CONFIG, { mods: [appMod, dbMod, authMod], emulator: { db: 9000, auth: 9099 }, name });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rid = (n) => Array.from({ length: n }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');

let pass = 0, fail = 0;
const ok = async (label, p) => { try { await p; pass++; } catch (e) { fail++; console.log('FAIL (should pass):', label, '-', e.message); } };
const no = async (label, p) => { try { await p; fail++; console.log('FAIL (should be refused):', label); } catch { pass++; } };
const is = (label, cond) => { if (cond) pass++; else { fail++; console.log('FAIL:', label); } };
// Firebase may first run a transaction on an empty local copy; returning null asks it to fetch.
const txn0 = (db, path, fn) => txn(db, path, (v) => (v == null ? null : fn(v)));
const txn = async (db, path, fn) => { const r = await db.transaction(path, fn); if (!r.committed) throw new Error('not committed'); return r; };
// What the app does for a non-host change: write only the entries that changed.
const change = async (db, base, fn) => { const before = await db.get(base); const after = fn(structuredClone(before)); if (after === undefined) throw new Error('no change'); await db.apply(base, before, after); };

const host = await mk('host'), bob = await mk('bob'), cara = await mk('cara'), eve = await mk('eve');
const C = 'T' + rid(4).toUpperCase(), R = `rooms/${C}`;
const H = 't' + rid(5), B = 't' + rid(5), Cc = 't' + rid(5);
const KH = rid(10), KB = rid(10), KC = rid(10);
const settings = { ...E.DEFAULT_SETTINGS, purse: 1000, squadSize: 5, timer: 5, overseasMax: 0, mode: 'app', order: 'sets', step: 0, minRole: { WK: 0, BAT: 0, AR: 0, BOWL: 0 } };
const team = (name, i) => ({ name, color: ['#d4af37', '#4a90e2', '#e24a4a'][i], emoji: '🦁', joined: Date.now() + i });

// ---------- create and join ----------
await ok('create league', host.update('', { [`${R}/meta`]: { name: 'Test', hostTid: H, created: Date.now(), settings }, [`${R}/teams/${H}`]: team('Host XI', 0), [`${R}/secret/${H}`]: KH, [`${R}/members/${host.uid}`]: { t: H, k: KH } }));
await no('take over the league by rewriting meta', eve.set(`${R}/meta`, { name: 'Mine', hostTid: 'tevil1', created: 1, settings }));
await no('wipe the whole league', eve.set(R, null));
await ok('bob joins', bob.update('', { [`${R}/teams/${B}`]: team('Bob XI', 1), [`${R}/secret/${B}`]: KB, [`${R}/members/${bob.uid}`]: { t: B, k: KB } }));
await ok('cara joins', cara.update('', { [`${R}/teams/${Cc}`]: team('Cara XI', 2), [`${R}/secret/${Cc}`]: KC, [`${R}/members/${cara.uid}`]: { t: Cc, k: KC } }));
await no('read the host key', bob.get(`${R}/secret/${H}`));
await no('read all keys', eve.get(`${R}/secret`));
await no('read who is signed in as what', eve.get(`${R}/members`));
await ok('read own key', bob.get(`${R}/secret/${B}`));
await ok('host reads a team key (for its login link)', host.get(`${R}/secret/${B}`));
await no('sign in as the host with a wrong key', eve.set(`${R}/members/${eve.uid}`, { t: H, k: rid(10) }));
await no('sign in for another device', eve.set(`${R}/members/${bob.uid}`, { t: H, k: KH }));
await no('replace a team key', eve.set(`${R}/secret/${H}`, rid(10)));
await no('overwrite an existing team', eve.update('', { [`${R}/teams/${H}`]: team('Hacked', 0), [`${R}/secret/${H}`]: 'aaaaaaaaaa', [`${R}/members/${eve.uid}`]: { t: H, k: 'aaaaaaaaaa' } }));
await no('script in a colour', bob.set(`${R}/teams/${B}/color`, '#fff;background:url(x)'));
await no('script in a badge', bob.set(`${R}/teams/${B}/emoji`, '<img src=x onerror=alert(1)>'));
await no('script in a team id', eve.update('', { [`${R}/teams/t<b>x`]: team('X', 1) }));
await no('very long team name', eve.update('', { [`${R}/teams/tevil9`]: { ...team('x'.repeat(200), 1) }, [`${R}/secret/tevil9`]: 'bbbbbbbbbb', [`${R}/members/${eve.uid}`]: { t: 'tevil9', k: 'bbbbbbbbbb' } }));
await ok('change own colour', bob.set(`${R}/teams/${B}/color`, '#12ab34'));
await no('change someone else\'s colour', bob.set(`${R}/teams/${Cc}/color`, '#000000'));
await no('non-host changes settings', bob.set(`${R}/meta/settings/purse`, 50000));

// ---------- auction ----------
const pool = players.filter((p) => !p.overseas).slice(0, 15).map((p) => p.id);
const bases = Object.fromEntries(pool.map((p) => [p, BY[p].base]));
const ids = [H, B, Cc];
await no('non-host starts the auction', txn(bob, `${R}/state`, (st) => E.startRound(st, settings, pool, bases, ids, bob.now(), Math.random, BY)));
await ok('host starts the auction', txn(host, `${R}/state`, (st) => E.startRound(st, settings, pool, bases, ids, host.now(), Math.random, BY)));
let st = await bob.get(`${R}/state`);
const pid1 = st.cur.pid;
const bidAs = (db, tid, amt, pid = pid1) => txn0(db, `${R}/state/cur`, (c) => E.bidCur(c, settings, tid, amt, db.now(), pid));
await ok('bob bids the base price', bidAs(bob, B, st.cur.base));
st = await bob.get(`${R}/state`);
await no('cara bids the same amount', cara.set(`${R}/state/cur`, { ...st.cur, bid: st.cur.bid, bidder: Cc }));
await no('cara bids as bob', cara.set(`${R}/state/cur`, { ...st.cur, bid: st.cur.bid + 50, bidder: B, endsAt: cara.now() + 5000 }));
await no('cara bids more than her purse allows', cara.set(`${R}/state/cur`, { ...st.cur, bid: 990, bidder: Cc, endsAt: cara.now() + 5000 }));
await no('cara cuts the clock short', cara.set(`${R}/state/cur`, { ...st.cur, bid: st.cur.bid + 50, bidder: Cc, endsAt: cara.now() + 100 }));
await no('cara bids with a lot end far in the future', cara.set(`${R}/state/cur`, { ...st.cur, bid: st.cur.bid + 50, bidder: Cc, endsAt: cara.now() + 600000 }));
await no('cara closes the lot early', change(cara, `${R}/state`, (x) => { x.cur.endsAt = 0; return E.resolveCurrent(x, settings, ids, Date.now() + 99999, pid1); }));
await no('cara marks the player sold to herself', cara.set(`${R}/state/sold/${pid1}`, { t: Cc, p: 1, at: Date.now(), r: 1 }));
await no('cara adds to her purse', cara.set(`${R}/state/purse/${Cc}`, 5000));
await no('cara pauses (host only)', txn(cara, `${R}/state`, (x) => E.togglePause(x, cara.now())));
await ok('cara outbids bob', bidAs(cara, Cc, E.nextBid(st.cur, settings)));
st = await bob.get(`${R}/state`);
// Wait for the lot to end by the server's clock, then anyone can close it.
await sleep(Math.max(0, st.cur.endsAt - bob.now()) + 800);
await no('bid after the lot ended', bob.set(`${R}/state/cur`, { ...st.cur, bid: st.cur.bid + 50, bidder: B, endsAt: bob.now() + 5000 }));
const stale = structuredClone(st);
await ok('bob closes the lot after it ended', change(bob, `${R}/state`, (x) => E.resolveCurrent(x, settings, ids, bob.now(), pid1)));
st = await bob.get(`${R}/state`);
is('player sold to cara at her bid', st.sold?.[pid1]?.t === Cc && st.purse[Cc] === 1000 - st.sold[pid1].p && st.n[Cc] === 1);
is('next player is up', st.cur?.pid && st.cur.pid !== pid1);
await no('a second close of the same lot', cara.apply(`${R}/state`, stale, E.resolveCurrent(structuredClone(stale), settings, ids, cara.now(), pid1)));
await no('late bid on the old player lands on the next one', bob.set(`${R}/state/cur`, { ...st.cur, pid: pid1, bid: 200, bidder: B, endsAt: bob.now() + 5000 }));
is('late bid in the app is dropped', E.bidCur(st.cur, settings, B, st.cur.base, bob.now(), pid1) === undefined);
await no('add a SOLD player again after SOLD', cara.set(`${R}/state/sold/${pid1}`, { t: B, p: 20, at: Date.now(), r: 1 }));

// ---------- chat ----------
const post = (db, tid, m, k = `${Date.now()}-${rid(3)}`) => db.update('', { [`${R}/chat/${k}`]: { t: tid, m, at: db.ts() }, [`${R}/lastChat/${tid}`]: db.ts() });
await ok('bob chats', post(bob, B, 'hello'));
await no('bob chats again within a second', post(bob, B, 'spam'));
await sleep(800);
await no('bob chats as cara', post(bob, Cc, 'I am cara'));
await no('very long chat message', post(bob, B, 'x'.repeat(5000)));
await no('chat with a made-up time', bob.update('', { [`${R}/chat/k1`]: { t: B, m: 'hi', at: 1 }, [`${R}/lastChat/${B}`]: bob.ts() }));
await no('outsider chats', post(eve, 'tevil1', 'hi'));
// stickers and GIFs: ids only
const send = (db, tid, body) => db.update('', { [`${R}/chat/${Date.now()}-${rid(3)}`]: { t: tid, ...body, at: db.ts() }, [`${R}/lastChat/${tid}`]: db.ts() });
await ok('bob sends a sticker', send(bob, B, { s: 'six' }));
await sleep(800);
await ok('bob sends a GIPHY GIF by id', send(bob, B, { g: 'l0MYt5jPR6QX5pnqM' }));
await sleep(800);
await no('GIF as a link', send(bob, B, { g: 'https://evil.example/x.gif' }));
await no('sticker with HTML', send(bob, B, { s: '<img src=x onerror=alert(1)>' }));
await no('text and GIF in one message', send(bob, B, { m: 'hi', g: 'l0MYt5jPR6QX5pnqM' }));
await no('message with nothing in it', send(bob, B, {}));
await no('message with a picture link field', send(bob, B, { m: 'hi', img: 'https://evil.example/x.png' }));
await ok('host turns GIFs on', host.set(`${R}/meta/gif`, 'abcDEF1234567890abcdef12'));
await no('bob changes the GIF key', bob.set(`${R}/meta/gif`, 'zzzZZZ1234567890abcdef12'));
await no('GIF key with odd characters', host.set(`${R}/meta/gif`, 'abc"><script>alert(1)</script>'));
is('league members can read the GIF key', (await bob.get(`${R}/meta/gif`)) === 'abcDEF1234567890abcdef12');
await ok('host turns GIFs off', host.set(`${R}/meta/gif`, null));

// ---------- captains ----------
await ok('bob picks a captain (server time)', bob.set(`${R}/caps/${B}/k${rid(4)}`, { c: pid1, at: bob.ts() }));
await no('bob backdates a captain change', bob.set(`${R}/caps/${B}/k${rid(4)}`, { c: pid1, at: Date.now() - 86400000 }));
await no('bob sets cara\'s captain', bob.set(`${R}/caps/${Cc}/k${rid(4)}`, { c: pid1, at: bob.ts() }));

// ---------- match picks ----------
const day = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10);
const soon = host.now() + 4000, later = host.now() + 3600e3;
await no('add a match that has already started', host.set(`${R}/fixtures/old`, { date: day(host.now()), a: 'RCB', b: 'CSK', start: host.now() - 1000, rev: host.now() + 1000 }));
await no('non-host adds a match', bob.set(`${R}/fixtures/f1`, { date: day(later), a: 'RCB', b: 'CSK', start: later, rev: later + 60000 }));
await ok('host adds a match', host.set(`${R}/fixtures/f1`, { date: day(later), a: 'RCB', b: 'CSK', start: later, rev: later + 60000 }));
await ok('host adds a match starting in 4s', host.set(`${R}/fixtures/f2`, { date: day(soon), a: 'MI', b: 'GT', start: soon, rev: soon + 4000 }));
const pick = (db, tid, f, w) => db.update('', { [`${R}/preds/${f}/${tid}`]: { w, at: db.ts() }, [`${R}/predsMine/${tid}/${f}`]: { w, at: db.ts() } });
await ok('bob picks a winner', pick(bob, B, 'f1', 'RCB'));
await ok('cara picks a winner', pick(cara, Cc, 'f2', 'MI'));
await no('pick a team not playing', pick(bob, B, 'f1', 'KKR'));
await no('pick for someone else', pick(bob, Cc, 'f1', 'CSK'));
await no('read everyone\'s picks before the reveal', cara.get(`${R}/preds/f1`));
await no('read another team\'s own picks', cara.get(`${R}/predsMine/${B}`));
await ok('read your own picks', bob.get(`${R}/predsMine/${B}`));
await sleep(Math.max(0, soon - host.now()) + 300);
await no('pick after the match started', pick(bob, B, 'f2', 'GT'));
await no('change a pick after the match started', pick(cara, Cc, 'f2', 'GT'));
await sleep(Math.max(0, soon + 4000 - host.now()) + 300);
const rev = await bob.get(`${R}/preds/f2`).catch(() => 'refused');
is('picks readable after the reveal', rev?.[Cc]?.w === 'MI');

// ---------- after the auction: trades, nominations, injuries ----------
await ok('host gives bob a player (host records the sale)', txn0(host, `${R}/state`, (x) => E.hostSell({ ...x, cur: { ...x.cur, paused: false } }, { ...settings, mode: 'verbal' }, ids, B, x.cur.base, BY, host.now(), x.cur.pid)));
await ok('host finishes the auction', txn0(host, `${R}/state`, (x) => E.finish(x)));
st = await bob.get(`${R}/state`);
const bobP = Object.keys(st.sold).find((p) => st.sold[p].t === B), caraP = Object.keys(st.sold).find((p) => st.sold[p].t === Cc);
const tr = { from: B, to: Cc, give: [bobP], get: [caraP], status: 'open', at: bob.now() };
await ok('bob offers a trade', bob.set(`${R}/state/trades/tr1`, tr));
await no('bob offers a trade as cara', bob.set(`${R}/state/trades/tr2`, { ...tr, from: Cc, to: B }));
await no('bob offers 6 for 1', bob.set(`${R}/state/trades/tr3`, { ...tr, give: [bobP, 'a', 'b', 'c', 'd', 'e'] }));
const accept = (db, me) => change(db, `${R}/state`, (x) => { const t = x.trades.tr1; const n = E.applyTrade(x, { ...t }, db.now(), 'tr1'); n.trades.tr1 = { ...t, status: 'done', doneAt: db.now() }; return n; });
await no('bob accepts his own offer', accept(bob));
await ok('cara accepts', accept(cara));
st = await bob.get(`${R}/state`);
is('players swapped', st.sold[bobP].t === Cc && st.sold[caraP].t === B);
await no('move a player without a trade', bob.set(`${R}/state/sold/${bobP}/t`, B));
await ok('bob asks for an injury swap', bob.set(`${R}/state/injuries/i1`, { tid: B, out: caraP, in: pool[14], note: 'hurt', at: bob.now(), status: 'open' }));
await no('bob asks for a swap for cara', bob.set(`${R}/state/injuries/i2`, { tid: Cc, out: caraP, in: pool[14], at: bob.now(), status: 'open' }));
await no('bob approves his own swap', bob.set(`${R}/state/injuries/i1/status`, 'done'));
await ok('host reopens for unsold players', txn0(host, `${R}/state`, (x) => ({ ...x, phase: 'nominate', noms: null })));
st = await bob.get(`${R}/state`);
const uns = Object.keys(st.unsold || {})[0];
if (uns) {
  await ok('bob nominates an unsold player', change(bob, `${R}/state`, (x) => E.toggleNomination(x, uns, B)));
  await no('bob nominates for cara', bob.set(`${R}/state/noms/${uns}/${Cc}`, 1));
}
await no('bob kicks cara', bob.set(`${R}/teams/${Cc}`, null));

// ---------- the bid timer can change during the auction, by the host only ----------
await ok('host changes only the timer', host.set(`${R}/meta/settings/timer`, 25));
await no('bob changes the timer', bob.set(`${R}/meta/settings/timer`, 5));
await no('a timer of 4 seconds', host.set(`${R}/meta/settings/timer`, 4));
await no('a timer of 61 seconds', host.set(`${R}/meta/settings/timer`, 61));
await no('a timer that is text', host.set(`${R}/meta/settings/timer`, '20'));
{ const x = await host.get(`${R}/meta/settings`); is('the other settings stay', x.timer === 25 && x.purse === settings.purse && x.squadSize === settings.squadSize && x.mode === 'app'); }
await ok('host puts it back', host.set(`${R}/meta/settings/timer`, settings.timer));

await ok('the site can see that whole-purse rules are live', bob.get('ruleset/wholePurse'));
await no('nothing can be written there', host.set('ruleset/wholePurse', 1));

// ---------- who is online ----------
await ok('bob shows as online', bob.set(`${R}/online/${bob.uid}-abc`, B));
await no('bob shows as online for cara', bob.set(`${R}/online/${bob.uid}-abd`, Cc));
await no('bob writes on cara\'s line', bob.set(`${R}/online/${cara.uid}-abc`, B));
await no('an outsider shows as online', eve.set(`${R}/online/${eve.uid}-abc`, B));
await ok('cara shows as online', cara.set(`${R}/online/${cara.uid}-abc`, Cc));
await no('bob takes cara offline', bob.set(`${R}/online/${cara.uid}-abc`, null));
await no('bob clears the whole list', bob.set(`${R}/online`, null));
is('everyone sees who is online', Object.keys(await host.get(`${R}/online`)).length === 2);
await ok('bob goes offline', bob.set(`${R}/online/${bob.uid}-abc`, null));

console.log(`\nrules: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
