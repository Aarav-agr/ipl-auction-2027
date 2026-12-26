import { fork } from 'node:child_process';
import { link } from './proxy.mjs';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const DIR = process.env.SITE || new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
export const NS = process.env.NS || 'demo-x';
const A = { Authorization: 'Bearer owner' };
export const admin = async (path, method = 'GET', body) => (await fetch(`http://127.0.0.1:9000/${path}.json?ns=${NS}`, { method, headers: A, body: body === undefined ? undefined : JSON.stringify(body) })).json();
export async function phone(name, { raw = false, latency = 60, jitter = 40, hash, storage, files, search, dir = DIR } = {}) {
  const net = await link({ target: 9000, latency, jitter });
  const p = fork(new URL('./phone.mjs', import.meta.url), [], { env: { ...process.env, PHONE: JSON.stringify({ port: net.port, ns: NS, dir, hash: raw ? hash : undefined, storage, files, search }) }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  let n = 0; const wait = new Map();
  await new Promise((res, rej) => { p.once('message', res); p.once('exit', () => rej(new Error(name + ' died'))); });
  p.on('message', (m) => { const w = wait.get(m.id); if (!w) return; wait.delete(m.id); m.err ? w[1](new Error(name + ': ' + m.err)) : w[0](m.res); });
  const call = (cmd, arg) => new Promise((res, rej) => { const id = ++n; wait.set(id, [res, rej]); p.send({ id, cmd, arg }); });
  const ph = { name, net, p, call, ev: (c) => call('ev', c), kill() { p.kill(); net.close(); }, async until(cond, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if (await ph.ev(`return !!(${cond})`)) return true; await sleep(80); } throw new Error(`${name}: timed out waiting for ${cond}\n` + JSON.stringify((await call('log')).toasts) + (await ph.ev('return $("#toast").textContent + "|" + $("#app").textContent.slice(0,300)'))); } };
  // The emulator (unlike the real service) can answer a read before it has checked the sign-in
  // sent just ahead of it, so give it a moment before opening a league.
  if (!raw) { await ph.until('$("[data-home=create]")'); await sleep(500 + latency * 4); if (hash) await ph.ev(`w.location.hash = ${JSON.stringify(hash)}`); }
  return ph;
}
export async function create(ph, set = {}) {
  await ph.until('$("[data-home=create]")');
  await ph.ev(`tap($('[data-home=create]')); $('[name=league]').value='Stress'; $('[name=team]').value=${JSON.stringify(ph.name)};
    for (const [k,v] of Object.entries(${JSON.stringify(set)})) { const e=$('[name='+k+']'); if (e.type==='checkbox') e.checked=v; else e.value=v; }
    $('#create').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));`);
  await ph.until('w.location.hash.startsWith("#/r/") && $("[data-act=start]")');
  return (await ph.ev('return w.location.hash')).slice(4);
}
export async function join(ph, code) {
  await ph.until('$("#joinhere")');
  await ph.ev(`$('#jt').value=${JSON.stringify(ph.name)}; $('#joinhere').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));`);
}
export const pct = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };

// Watches the database itself: every bid, in order, and every sale. This is the referee.
export async function referee(code) {
  const [app, dbm] = await Promise.all([import('firebase/app'), import('firebase/database')]);
  const a = app.initializeApp({ projectId: 'demo-x', databaseURL: `http://127.0.0.1:9000?ns=${NS}` }, 'ref' + Math.random());
  const db = dbm.getDatabase(a); dbm.connectDatabaseEmulator(db, '127.0.0.1', 9000, { mockUserToken: { sub: 'referee', user_id: 'referee' } });
  const R = { bids: [], lots: [], state: null, off: null };
  let prev = null;
  R.off = dbm.onValue(dbm.ref(db, `rooms/${code}/state`), (s) => {
    const v = s.val(), t = Date.now(); R.state = v; const c = v?.cur, p = prev?.cur;
    if (c && (!p || p.pid !== c.pid || p.bid !== c.bid || p.bidder !== c.bidder)) R.bids.push({ t, pid: c.pid, bid: c.bid, bidder: c.bidder || null, endsAt: c.endsAt, seq: v.seq });
    if (p && (!c || c.pid !== p.pid)) R.lots.push({ t, pid: p.pid, bid: p.bid, bidder: p.bidder || null, endsAt: p.endsAt, late: t - p.endsAt, sold: v.sold?.[p.pid] || null, unsold: !!v.unsold?.[p.pid] });
    prev = v;
  });
  R.stop = () => { R.off(); app.deleteApp(a); };
  return R;
}
export function audit(R, code, room, players) {
  const bad = [], st = room.state, s = room.meta.settings, T = Object.keys(room.teams), BY = Object.fromEntries(players.map((p) => [p.id, p]));
  const seen = new Set();
  for (const l of R.lots) {
    if (seen.has(l.pid + l.endsAt)) bad.push(`${l.pid} closed twice`); seen.add(l.pid + l.endsAt);
    const mine = R.bids.filter((b) => b.pid === l.pid && b.bidder);
    if (l.bidder) { if (!l.sold || l.sold.t !== l.bidder || l.sold.p !== l.bid) bad.push(`${l.pid}: top bid ${l.bidder} ${l.bid}, sold ${JSON.stringify(l.sold)}`); }
    else if (l.sold || !l.unsold) bad.push(`${l.pid}: no bid but ${JSON.stringify(l.sold)}`);
    for (let i = 1; i < mine.length; i++) if (mine[i].bid <= mine[i - 1].bid && mine[i].seq === mine[i - 1].seq) bad.push(`${l.pid}: bid went down ${mine[i - 1].bid} to ${mine[i].bid}`);
  }
  for (const t of T) {
    const sq = Object.entries(st.sold || {}).filter(([, x]) => x.t === t), spent = sq.reduce((a, [, x]) => a + x.p, 0), os = sq.filter(([p]) => BY[p].overseas).length;
    if (st.purse[t] !== s.purse - spent) bad.push(`${t}: purse ${st.purse[t]}, should be ${s.purse - spent}`);
    if (st.purse[t] < 0) bad.push(`${t}: negative purse`);
    if ((st.n?.[t] || 0) !== sq.length) bad.push(`${t}: n ${st.n?.[t]} vs ${sq.length}`);
    if ((st.on?.[t] || 0) !== os) bad.push(`${t}: overseas ${st.on?.[t]} vs ${os}`);
    if (sq.length > s.squadSize) bad.push(`${t}: squad ${sq.length} > ${s.squadSize}`);
    if (s.overseasMax && os > s.overseasMax) bad.push(`${t}: overseas ${os} > ${s.overseasMax}`);
  }
  for (const p of Object.keys(st.unsold || {})) if (st.sold?.[p]) bad.push(`${p} both sold and unsold`);
  return bad;
}
