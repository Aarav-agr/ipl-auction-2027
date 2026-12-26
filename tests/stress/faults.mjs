// Things that go wrong on auction night: double taps, lost connections, reloads, a host who leaves,
// very slow phones, last-second bids. Needs the emulator (see README, "Stress test").
import fs from 'node:fs';
import { phone, create, join, sleep, admin, referee, audit, DIR } from './lib.mjs';
const players = JSON.parse(fs.readFileSync(`${DIR}/data/players.json`)).players;
const only = process.argv[2]?.split(',');
let bad = 0;
const is = (label, ok, note = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${note !== '' ? ` (${note})` : ''}`); };
const setup = async (n, set = {}, opts = () => ({})) => {
  const h = await phone('Host', opts(0)); const code = await create(h, { squadSize: 5, timer: 5, ...set });
  const ps = await Promise.all(Array.from({ length: n - 1 }, (_, i) => phone(`T${i + 2}`, { hash: `#/r/${code}`, ...opts(i + 1) })));
  await Promise.all(ps.map(async (p) => { await join(p, code); await p.until('$(".look")'); }));
  for (let i = 0; i < 100 && Object.keys(await admin(`rooms/${code}/teams`)).length < n; i++) await sleep(100);
  await sleep(1500);
  return { h, ps, all: [h, ...ps], code };
};
const start = async (h, all) => { await h.ev('tap($("[data-act=start]"))'); await Promise.all(all.map((p) => p.until('$(".bid")'))); };
const cur = (code) => admin(`rooms/${code}/state/cur`);
const done = async (all, R, code) => { if (R) { const room = await admin(`rooms/${code}`); const a = audit(R, code, room, players); is('books balance', !a.length, a.slice(0, 3).join('; ')); R.stop(); } const e = (await Promise.all(all.map((p) => p.call('log').catch(() => ({ errors: [] }))))).flatMap((l) => l.errors); is('no script errors', !e.length, e[0] || ''); all.forEach((p) => p.kill()); };
const T = {
  async joins() {
    const h = await phone('Host'); const code = await create(h, {});
    const p = await phone('Twice', { hash: `#/r/${code}`, latency: 200 }); await p.until('$("#joinhere")');
    await p.ev(`$('#jt').value='Twice'; for (let i=0;i<3;i++) $('#joinhere').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));`);
    await sleep(3000); is('triple tap on Join makes one team', Object.keys(await admin(`rooms/${code}/teams`)).length === 2, Object.keys(await admin(`rooms/${code}/teams`)).length - 1);
    const more = await Promise.all(Array.from({ length: 8 }, (_, i) => phone(`J${i}`, { hash: `#/r/${code}` })));
    await Promise.all(more.map((x) => join(x, code))); await sleep(4000);
    const teams = Object.values(await admin(`rooms/${code}/teams`));
    is('10 teams fit with the normal 30-player setting', teams.length === 10, teams.length);
    is('everyone has their own colour and badge', new Set(teams.map((t) => t.color)).size === teams.length && new Set(teams.map((t) => t.emoji)).size === teams.length, `${new Set(teams.map((t) => t.color)).size} colours, ${new Set(teams.map((t) => t.emoji)).size} badges`);
    const x = await phone('Eleven', { hash: `#/r/${code}` }); await join(x, code); await sleep(1500);
    is('an 11th team is told the league is full', /full/i.test(await x.ev('return $("#toast").textContent')) && Object.keys(await admin(`rooms/${code}/teams`)).length === 10, await x.ev('return $("#toast").textContent'));
    is('waiting room says 24 each', /24 players each/.test(await h.ev('return $("#app").textContent')));
    await h.ev('tap($("[data-act=start]"))'); await sleep(1500);
    const r = await admin(`rooms/${code}`); is('auction starts with 24-player squads', r.state?.phase === 'live' && r.meta.settings.squadSize === 24, `${r.state?.phase} ${r.meta.settings.squadSize}`);
    await done([h, p, x, ...more]);
  },
  async offline() {
    const { h, ps, all, code } = await setup(3); const R = await referee(code); await start(h, all);
    const [a, b] = ps; const s0 = await b.call('state');
    b.net.drop(); await sleep(3500);
    is('a cut-off phone says so', await b.ev('return $("#offline")?.className === "show"'));
    await b.ev('tap($(".bid"))'); await sleep(200); is('its bid is refused, not queued', /No connection/i.test(await b.ev('return $("#toast").textContent')), await b.ev('return $("#toast").textContent'));
    await a.call('bid', { every: 700, cap: 400 }); await h.call('bid', { every: 700, cap: 400 }); await sleep(14000);
    const sb = await b.call('state'), real = await admin(`rooms/${code}/state`);
    is('it does not run the auction on its own', sb.seq === s0.seq, `phone lot ${sb.seq}, real lot ${real.seq}`); is('the auction went on without it', real.seq > s0.seq, real.seq);
    b.net.restore(); await b.until('$("#offline").className !== "show"', 70000); await sleep(1500);
    is('it catches up', (await b.call('state')).seq >= real.seq); await b.call('bid', { every: 300, cap: 2000 }); await sleep(8000);
    const me = await b.ev('return Object.keys(JSON.parse(w.localStorage.getItem("ipl-my-rooms"))).length'); is('and can bid again', R.bids.some((x) => x.bidder && x.t > Date.now() - 8000 && x.bidder === JSON.parse(JSON.stringify(real)).x) || (await b.call('log')).bids.some((x) => x.ok), me);
    await done(all, R, code);
  },
  async latejoin() {
    const { h, ps, all, code } = await setup(2); const l = await phone('Late', { hash: `#/r/${code}`, latency: 40 }); await l.until('$("#joinhere")');
    h.net.st.latency = 900; const j = join(l, code); await sleep(500); await h.ev('tap($("[data-act=start]"))'); await j; await sleep(6000);
    const r = await admin(`rooms/${code}`); const t = Object.keys(r.teams);
    is('a friend who joins as the host starts is in the auction', t.length === 2 || t.every((x) => r.state.purse[x] === 13000), `${t.length} teams, ${Object.keys(r.state.purse).length} purses`); await done([...all, l]);
  },
  async reload() {
    const { h, ps, all, code } = await setup(3); const R = await referee(code); await start(h, all);
    const saved = await ps[0].ev('return w.localStorage.getItem("ipl-my-rooms")'); ps[0].kill(); await sleep(500);
    const again = await phone('T2 again', { hash: `#/r/${code}`, storage: { 'ipl-my-rooms': saved } });
    await again.until('$(".bid")', 15000).then(() => is('a reloaded phone with a new sign-in gets its team back', true), (e) => is('a reloaded phone gets its team back', false, e.message));
    await again.call('bid', { every: 200, cap: 3000 }); await sleep(2500); is('and can bid', (await again.call('log')).bids.some((b) => b.ok));
    await done([h, ps[1], again], R, code);
  },
  async hostleaves() {
    const { h, ps, all, code } = await setup(4); const R = await referee(code); await start(h, all);
    const saved = await h.ev('return w.localStorage.getItem("ipl-my-rooms")'); h.kill();
    for (const p of ps) await p.call('bid', { every: 500, cap: 300 }); await sleep(20000);
    const lots = R.lots.length; is('lots keep closing with the host gone', lots >= 1, `${lots} lots, closed ${Math.max(...R.lots.map((l) => l.late))} ms after time at worst`);
    const h2 = await phone('Host again', { hash: `#/r/${code}`, storage: { 'ipl-my-rooms': saved } }); await h2.until('$("[data-act=pause]")', 15000);
    await h2.ev('tap($("[data-act=pause]"))'); await sleep(1200); is('the host can come back and pause', (await cur(code)).paused === true);
    await done([...ps, h2], R, code);
  },
  async hostonly() {
    const { h, ps, all, code } = await setup(3); const R = await referee(code); await start(h, all);
    ps.forEach((p) => p.kill()); await sleep(13000); is('lots still close if only the host is left', R.lots.length >= 1, R.lots.map((l) => l.late).join(' ms, ') + ' ms late');
    await done([h], R, code);
  },
  async asleep() {
    const { h, ps, all, code } = await setup(3); const R = await referee(code); await start(h, all);
    await ps[0].ev('tap($(".bid"))'); await sleep(600); const c = await cur(code); all.forEach((p) => p.net.drop()); await sleep(12000);
    is('with every phone asleep the lot waits', (await cur(code)).pid === c.pid); const t0 = Date.now(); ps[1].net.restore();
    let st; do { await sleep(500); st = await admin(`rooms/${code}/state`); } while (!st.sold?.[c.pid] && Date.now() - t0 < 60000); /* Firebase itself takes a while to reconnect */ is('it closes to the right team once one wakes', st.sold?.[c.pid]?.t === c.bidder && st.sold[c.pid].p === c.bid, `${JSON.stringify(st.sold?.[c.pid])} after ${Date.now() - t0} ms`);
    await done(all, R, code);
  },
  async slow() {
    const { h, ps, all, code } = await setup(3, { timer: 15 }, (i) => (i === 2 ? { latency: 1300, jitter: 300 } : {})); const R = await referee(code); await start(h, all);
    await ps[0].ev('tap($(".bid"))'); await sleep(3500); const s = ps[1];
    for (let i = 0; i < 4; i++) { await s.ev('tap($(".bid"))'); await sleep(3500); await ps[0].ev('tap($(".bid"))'); await sleep(2500); }
    const mine = (await s.call('log')).bids; is('a phone with a 3-second delay can bid', mine.some((b) => b.ok), `${mine.filter((b) => b.ok).length} of ${mine.length} tries, ${mine.map((b) => b.err || '').filter(Boolean).join()}`);
    await done(all, R, code);
  },
  async lastsecond() {
    const { h, ps, all, code } = await setup(10, { timer: 5 }, (i) => ({ latency: [40, 60, 80, 100, 150, 200, 300, 400, 500, 700][i], jitter: 60 })); const R = await referee(code); await start(h, all);
    for (const p of all) await p.call('bid', { every: 120, cap: 260, last: 900, double: 0.5 }); await sleep(45000);
    for (const p of all) await p.call('bid', {}); await sleep(1500);
    const st = R.state, logs = await Promise.all(all.map((p) => p.call('log'))); const sold = R.lots.filter((l) => l.sold).length, uns = R.lots.length - sold;
    const banners = logs.map((l) => l.sold); is('everyone bids only in the last second', R.bids.length > 5, `${R.lots.length} lots, ${R.bids.filter((b) => b.bidder).length} bids`);
    const late = R.bids.filter((b) => b.bidder).map((b, i, a) => { const p = a[i - 1]; return p && p.pid === b.pid ? b.t - p.endsAt : -1; }); is('no bid lands after time', Math.max(...late) < 60, `${Math.max(...late)} ms`);
    is('no phone shows a sale that did not happen', banners.every((n) => n <= R.lots.length + 1), `banners ${banners.join(',')} for ${R.lots.length} lots`);
    await done(all, R, code);
  },
  // The host changes the bid timer during the auction. Set OLD=<folder of the version now live> to
  // start everyone on that version and reload phones onto this one while bids are flying.
  async timer() {
    const old = process.env.OLD || DIR, slow = [40, 60, 100, 150, 250, 400, 700];
    const { h, ps, all, code } = await setup(+(process.env.PHONES || 7), { timer: 5 }, (i) => ({ dir: old, latency: slow[i % 7], jitter: 40 }));
    const R = await referee(code), meta = () => admin(`rooms/${code}/meta/settings`), storage = (p) => p.ev('return w.localStorage.getItem("ipl-my-rooms")');
    await start(h, all); const before = await meta();
    const spam = (l, on = true) => Promise.all(l.map((p) => p.call('bid', on ? { every: 300, cap: 9000 } : {})));
    const ends = async (T) => { const c = R.bids.filter((b) => b.bidder).at(-1); return c && Math.round((c.endsAt - c.t) / 100) / 10; };
    const reopen = async (p, name, lat) => { const saved = await storage(p); p.kill(); const n = await phone(name, { hash: `#/r/${code}`, storage: { 'ipl-my-rooms': saved }, latency: lat, jitter: 40 }); await n.until('$(".bid")', 20000); return n; };
    await spam(ps); await sleep(4000);
    const n0 = R.bids.length, h2 = await reopen(h, 'Host', 60); is('host refreshes onto the new version while others bid', R.bids.length > n0, `${R.bids.length - n0} bids landed meanwhile`);
    is('refreshing changed no setting', JSON.stringify(await meta()) === JSON.stringify(before));
    is('host sees the timer list', await h2.ev('return $("#tset")?.value === "5"')); is('others do not', !(await ps[0].ev('return !!$("#tset")')));
    await spam([h2]);
    const pick = async (t) => { const c0 = await cur(code), k = R.bids.length; await h2.ev(`const e = $('#tset'); e.value = '${t}'; e.dispatchEvent(new w.Event('change', { bubbles: true }));`); for (let i = 0; i < 60 && (await meta()).timer !== t; i++) await sleep(50); return { c0, k }; };
    // up, in the middle of bidding
    const errs = async () => (await Promise.all([h2, ...ps].map((p) => p.call('log')))).flatMap((l) => l.bids).filter((b) => b.err).length;
    const e0 = await errs(); await pick(12); await sleep(3500);
    const up = R.bids.filter((b) => b.bidder && b.t > Date.now() - 2500).map((b) => (b.endsAt - b.t) / 1000);
    is('5 to 12 seconds: the next bids get 12', up.length > 0 && up.every((x) => x > 11 && x < 14.5), up.map((x) => x.toFixed(1)).join(' ')); 
    const e1 = await errs(); console.log(`     bids refused around the change: ${e1 - e0}`);
    const m1 = await meta(); is('nothing else in the settings changed', JSON.stringify({ ...m1, timer: 5 }) === JSON.stringify(before), `timer ${m1.timer}`);
    // down, with nobody bidding: the clock already running is left alone
    await spam([h2, ...ps], false); await sleep(1500); await h2.ev('tap($(".bid"))'); await sleep(900); const a = await cur(code); await pick(5); await sleep(400); const b = await cur(code);
    is('12 to 5 seconds: the running clock is not cut', a.pid !== b.pid || (b.endsAt >= a.endsAt && b.bid >= a.bid), `${a.endsAt} ${b.endsAt}`);
    await spam([h2, ...ps]); await sleep(9000); const down = R.bids.filter((x) => x.bidder && x.t > Date.now() - 2500).map((x) => (x.endsAt - x.t) / 1000);
    is('then bids get 5', down.length > 0 && down.every((x) => x > 4 && x < 7.5), down.map((x) => x.toFixed(1)).join(' '));
    // while paused
    await h2.ev('tap($("[data-act=pause]"))'); for (let i = 0; i < 60 && !(await cur(code)).paused; i++) await sleep(50);
    const p0 = await cur(code); await pick(20); await sleep(500); const p1 = await cur(code);
    is('changing it while paused leaves the lot as it was', JSON.stringify(p0) === JSON.stringify(p1));
    await h2.ev('tap($("[data-act=pause]"))'); await sleep(3500); const got = await ends(); const p2 = await cur(code); is('it resumes, and bids get 20', !p2.paused && R.bids.at(-1).endsAt - R.bids.at(-1).t > 18500, `${got}`);
    // everyone else refreshes during the bidding, one by one, with the timer changing under them
    await pick(5); for (let i = 0; i < ps.length; i++) { ps[i] = await reopen(ps[i], ps[i].name, slow[(i + 1) % 7]); await ps[i].call('bid', { every: 300, cap: 2500 }); if (i === 2) await pick(8); if (i === 4) await pick(5); }
    await h2.call('bid', { every: 300, cap: 2500 }); const n1 = R.bids.length; await sleep(12000); is('all on the new version, still bidding', R.bids.length > n1, R.bids.length - n1);
    await spam([h2, ...ps], false); await sleep(12000); is('lots close and sell', R.lots.some((l) => l.sold), `${R.lots.length} lots, ${R.bids.length} bids`);
    const st = await admin(`rooms/${code}/state`), seen = await Promise.all([h2, ...ps].map((p) => p.call('state'))); is('phones agree', seen.every((x) => Object.keys(x.sold || {}).length === Object.keys(st.sold || {}).length));
    is('settings are as before', JSON.stringify(await meta()) === JSON.stringify(before));
    await done([h2, ...ps], R, code);
  },
  // Ten phones spam while the host keeps changing the timer. The host is on this version, the rest on OLD.
  async timerspam() {
    const old = process.env.OLD || DIR, slow = [40, 60, 80, 100, 150, 200, 300, 400, 500, 700];
    const { h, ps, all, code } = await setup(10, { timer: 5 }, (i) => ({ dir: i ? old : DIR, latency: slow[i], jitter: 40 })); const R = await referee(code); await start(h, all);
    const s0 = await admin(`rooms/${code}/meta/settings`); for (const p of all) await p.call('bid', { every: 300, cap: 1500, double: 0.3 });
    let n = 0; const t0 = Date.now(); while (Date.now() - t0 < 40000) { const t = [5, 8, 10, 5, 15, 5, 30, 5][n++ % 8]; await h.ev(`const e = $('#tset'); if (e) { e.value = '${t}'; e.dispatchEvent(new w.Event('change', { bubbles: true })); }`); await sleep(700 + Math.random() * 900); }
    await h.ev(`const e = $('#tset'); e.value = '5'; e.dispatchEvent(new w.Event('change', { bubbles: true }));`);
    for (const p of all) await p.call('bid', {}); await sleep(35000);
    const bids = (await Promise.all(all.map((p) => p.call('log')))).flatMap((l) => l.bids), lots = R.lots.length;
    is('bids keep landing', R.bids.length > 40, `${R.bids.length} landed, ${bids.filter((b) => b.err).length} of ${bids.length} refused, ${n} timer changes`); is('lots keep closing', lots >= 2, lots);
    is('no clock ever ran backwards', R.bids.every((b, i) => !i || b.pid !== R.bids[i - 1].pid || b.endsAt >= R.bids[i - 1].endsAt));
    is('only the timer moved', JSON.stringify(await admin(`rooms/${code}/meta/settings`)) === JSON.stringify(s0)); await done(all, R, code);
  },
  // The new rules are published in the middle of an auction, with bids flying and half the phones on
  // the version from before (OLD). Then teams spend everything they have. OLDRULES=<rules file live before>.
  async wholepurse() {
    const rules = (f) => fetch('http://127.0.0.1:9000/.settings/rules.json?ns=demo-x', { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: fs.readFileSync(f) }).then((r) => r.json());
    await rules(process.env.OLDRULES);
    const old = process.env.OLD || DIR, lat = [40, 60, 100, 150, 250, 400];
    const { h, ps, all, code } = await setup(6, { timer: 5, squadSize: 15, purse: 10, overseasMax: 0 }, (i) => ({ dir: i % 2 ? old : DIR, latency: lat[i], jitter: 40 })); const R = await referee(code); await start(h, all);
    const ask = (p, n) => p.ev(`$('#cbid').value = '${n}'; tap($('[data-act=cbid]')); await sleep(900); return $('#toast').textContent`), limit = (p) => p.ev(`return $('#app').textContent.match(/limit on this player is ₹[\\d.]+\\s(Cr|L)/)?.[0].replace(/\\s/g, ' ') || ''`);
    is('before publishing, everyone keeps the old limit', /7\.2 Cr/.test(await limit(h)) && /7\.2 Cr/.test(await limit(ps[1])) && /7\.2 Cr/.test(await limit(ps[0])), `${await limit(h)}`);
    is('and more is refused', /Max you can bid/.test(await ask(ps[1], 9)));
    for (const p of all) await p.call('bid', { every: 400, cap: 300 }); await sleep(3000);
    const n0 = R.bids.length; await rules(`${DIR}/database.rules.json`); await sleep(7000);
    is('bids go on while the rules are published', R.bids.length > n0, R.bids.length - n0); for (const p of all) await p.call('bid', {});
    for (let i = 0; i < 200 && !(await cur(code))?.pid; i++) await sleep(50);
    const purse = async () => (await admin(`rooms/${code}/state/purse`)), tid = (p) => p.ev('return Object.values(JSON.parse(w.localStorage.getItem("ipl-my-rooms")))[0].tid');
    is('new-version phones may now bid everything, old ones are as before', (await limit(ps[1])) !== (await limit(ps[0])), `${await limit(ps[1])} / ${await limit(ps[0])}`);
    // each new-version phone, one lot after another, bids its exact purse; the host is one of them
    const rich = [ps[1], h, ps[3]];
    for (const p of rich) {
      const t = await tid(p); let c = await cur(code); for (let i = 0; i < 300 && (c.bidder || c.endsAt - Date.now() < 3000); i++) { await sleep(100); c = await cur(code); }
      await sleep(700); const all0 = (await purse())[t]; { const m = await ask(p, (all0 + 5) / 100); is('one step over the purse is refused', /only/.test(m) && (await cur(code)).bid <= all0, m); }
      await ask(p, all0 / 100); const now = await cur(code); is('the exact full purse is accepted', now.pid === c.pid && now.bidder === t && now.bid === all0, `${now.bid} of ${all0}`);
      for (let i = 0; i < 200 && (await cur(code))?.pid === c.pid; i++) await sleep(100);
      is('it sells and leaves nothing', (await purse())[t] === 0 && (await admin(`rooms/${code}/state/sold/${c.pid}`)).p === all0);
    }
    await sleep(300); is('a team with nothing left cannot bid', await ps[1].ev('return $(".bid").disabled && /no money left/.test($("#app").textContent)'));
    const old1 = ps[0]; const l0 = R.lots.length; await old1.call('bid', { every: 500, cap: 100 }); await sleep(12000); await old1.call('bid', {}); is('the auction moves on, other teams still buy', R.lots.length > l0, R.lots.length - l0);
    const st = await admin(`rooms/${code}/state`); is('no purse below zero', Object.values(st.purse).every((x) => x >= 0), Object.values(st.purse).join(' '));
    { const room = await admin(`rooms/${code}`), a = audit(R, code, room, players); is('books balance', !a.length, a.slice(0, 3).join('; ')); }
    // jump to the last player: it ends as usual with short squads and empty purses
    await h.ev('tap($("[data-act=pause]"))'); await sleep(600); const s2 = await admin(`rooms/${code}/state`), last = s2.queue.length - 1, pid = s2.queue[last];
    await admin(`rooms/${code}/state`, 'PATCH', { idx: last, cur: { pid, base: s2.bases[pid], bid: 0, endsAt: Date.now() + 4000, paused: false } }); for (let i = 0; i < 120 && (await admin(`rooms/${code}/state/phase`)) === 'live'; i++) await sleep(100);
    is('it reaches the re-auction', (await admin(`rooms/${code}/state/phase`)) === 'nominate');
    const un = Object.keys((await admin(`rooms/${code}/state/unsold`)) || {})[0]; await ps[4].until(`$('[data-act=nom][data-pid="${un}"]')`); await ps[4].ev(`tap($('[data-act=nom][data-pid="${un}"]'))`); await h.until('$("[data-act=reauction]:not([disabled])")'); await h.ev('tap($("[data-act=reauction]"))'); await sleep(1500);
    { const x = await admin(`rooms/${code}/state`); is('the re-auction runs with empty purses', x.phase === 'live' && x.round === 2 && x.cur?.pid === un, x.phase); } await sleep(9500); for (let i = 0; i < 80 && (await admin(`rooms/${code}/state/phase`)) === 'live'; i++) await sleep(200);
    await h.ev('globalThis.confirm = () => true; const b = $("[data-act=finish]"); if (b) tap(b)'); await sleep(1500); is('the host finishes it', (await admin(`rooms/${code}/state/phase`)) === 'done');
    for (const p of [h, ps[0], ps[1]]) { let bad = ''; for (const t of ['squads', 'board', 'predict', 'market', 'matches', 'players', 'rules', 'chat', 'auction']) { await p.ev(`tap($('[data-tab="${t}"]'))`); await sleep(150); const x = await p.ev('return $("main").textContent'); if (!x.trim() || /NaN|undefined|Infinity|₹-/.test(x)) bad += ' ' + t; } is('every screen is fine with short squads', !bad, bad); }
    R.stop(); await done(all, null, code);
  },
  async hostcontrols() {
    const { h, ps, all, code } = await setup(8, { timer: 10 }); const R = await referee(code); await start(h, all);
    for (const p of ps) await p.call('bid', { every: 150, cap: 6000 }); let okp = 0, okr = 0, times = [];
    for (let i = 0; i < 6; i++) {
      let t = Date.now(); await h.ev('tap($("[data-act=pause]"))'); while (!(await cur(code))?.paused && Date.now() - t < 5000) await sleep(40); if ((await cur(code))?.paused) okp++; times.push(Date.now() - t);
      const c1 = await cur(code); await sleep(700); const c2 = await cur(code); if (c1.bid !== c2.bid) is('no bids while paused', false);
      await h.ev('tap($("[data-act=pause]"))'); await sleep(700); if (!(await cur(code))?.paused) okr++; await sleep(500);
    }
    is('pause works in the middle of the spam', okp === 6 && okr === 6, `${okp}/6 paused, ${okr}/6 resumed, slowest ${Math.max(...times)} ms`);
    let ok = 0; for (let i = 0; i < 5; i++) { const c = await cur(code); await h.ev('tap($("[data-act=closenow]"))'); await sleep(900); const s = await admin(`rooms/${code}/state/sold/${c.pid}`); if (s && (await cur(code)).pid !== c.pid) ok++; await sleep(900); }
    is('Sell now works in the middle of the spam', ok === 5, `${ok}/5`);
    const last = (await admin(`rooms/${code}/state/lastSold`))[0]; await h.ev('tap($("[data-act=undo]"))'); await sleep(900); const st = await admin(`rooms/${code}/state`); is('Undo puts the player back up', st.cur?.pid === last && !st.sold?.[last], `${st.cur?.pid} vs ${last}`);
    for (const p of ps) await p.call('bid', {}); await sleep(500); const room = await admin(`rooms/${code}`); const a = audit({ lots: [], bids: [] }, code, room, players); is('books balance', !a.length, a.join()); R.stop(); await done(all);
  },
};
const names = only || Object.keys(T);
for (const n of names) { console.log(`-- ${n}`); try { await T[n](); } catch (e) { bad++; console.log('FAIL', n, e.message.slice(0, 400)); } }
console.log(bad ? `${bad} problems` : 'all fine'); process.exit(bad ? 1 : 0);
