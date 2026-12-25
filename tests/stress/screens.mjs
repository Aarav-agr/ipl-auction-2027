// Opens every screen of a full 10-team league with a whole season in it, times each redraw, then
// taps around at random on several phones at once and checks nothing breaks. Needs the emulator.
import fs from 'node:fs';
import { phone, sleep, admin } from './lib.mjs';
import { build } from './season.mjs';
const b = build(); fs.mkdirSync('/tmp/season-run', { recursive: true });
fs.writeFileSync('/tmp/season-run/points.json', JSON.stringify(b.points)); fs.writeFileSync('/tmp/season-run/fixtures.json', JSON.stringify({ fixtures: b.fixtures.map(({ start, rev, ...f }) => f) }));
const files = { 'data/points.json': '/tmp/season-run/points.json', 'data/fixtures.json': '/tmp/season-run/fixtures.json' };
const K = 'abcdefghjk', rid = () => 'S' + Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, 'X');
const mk = async (state, extra = {}) => { const code = rid(); await admin(`rooms/${code}`, 'PUT', JSON.parse(JSON.stringify({ ...b.room, state, secret: Object.fromEntries(b.tids.map((t) => [t, K])), ...extra }))); return code; };
const open = (code, i, o = {}) => phone(`P${i}`, { hash: `#/r/${code}?key=${b.tids[i]}.${K}`, files, latency: 20, jitter: 10, ...o });
let bad = 0; const is = (l, ok, n = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${l}${n !== '' ? ` (${n})` : ''}`); };
const SECS = +(process.argv[2] || 20);
const live = structuredClone(b.mid); live.cur.endsAt = Date.now() + 60000;
const codes = { lobby: await mk(null, { caps: null }), live: await mk(live, { caps: null }), nominate: await mk(b.nom, { caps: null }), done: await mk(b.room.state) };
for (const [ph, code] of Object.entries(codes)) {
  if (process.argv[3] && !process.argv[3].split(',').includes(ph)) continue;
  const ps = await Promise.all([0, 1, 2].map((i) => open(code, i))); await Promise.all(ps.map((p) => p.until('$(".dock")'))); await sleep(500);
  const out = {};
  for (const t of ['auction', 'chat', 'squads', 'board', 'predict', 'market', 'matches', 'players', 'rules']) {
    const r = await ps[1].ev(`const el=$('[data-tab="${t}"]'); if(!el) return null; const t0=performance.now(); tap(el); const a=performance.now()-t0; const t1=performance.now(); tap(el); return [Math.round(a), Math.round(performance.now()-t1), $('main').textContent.length, /undefined|NaN|\\[object/.test($('main').textContent)]`);
    if (r) { out[t] = r.slice(0, 2).join('/'); if (r[3]) is(`${ph} ${t} shows a broken value`, false, await ps[1].ev(`return $('main').textContent.match(/.{0,40}(undefined|NaN|\\[object).{0,40}/)[0]`)); }
  }
  console.log(`   ${ph}: first draw / redraw ms`, JSON.stringify(out));
  // random taps: every button there is, every select, every form
  for (const p of ps) p.ev(`globalThis.__m = setInterval(() => { const all=[...w.document.querySelectorAll('#app button, #app select, #app summary')].filter((e)=>!e.disabled && !['copylink','sound'].includes(e.dataset.act)); const e=all[Math.floor(Math.random()*all.length)]; if(!e) return; if(e.tagName==='SELECT'){ e.selectedIndex=Math.floor(Math.random()*e.options.length); e.dispatchEvent(new w.Event('change',{bubbles:true})); } else { log.done=(log.done||{}); log.done[e.dataset.act||e.dataset.tab||e.className||e.tagName]=1; tap(e); } if(!w.location.hash.startsWith('#/r/')) w.location.hash='#/r/${code}'; }, 60)`);
  await sleep(SECS * 1000);
  for (const p of ps) await p.ev('clearInterval(globalThis.__m)');
  await sleep(700);
  const logs = await Promise.all(ps.map((p) => p.call('log'))), errs = [...new Set(logs.flatMap((l) => l.errors))];
  is(`${ph}: random taps on 3 phones cause no script errors`, !errs.length, errs[0] || `${new Set(logs.flatMap((l) => Object.keys(l.done || {}))).size} different buttons`);
  const broken = await Promise.all(ps.map((p) => p.ev(`return /undefined|NaN|\\[object|Something went wrong/.test($('#app').textContent) ? $('#app').textContent.match(/.{0,40}(undefined|NaN|\\[object|Something went wrong).{0,40}/)[0] : ''`)));
  is(`${ph}: no broken text on screen afterwards`, broken.every((x) => !x), broken.find(Boolean) || '');
  const odd = [...new Set(logs.flatMap((l) => Object.keys(l.toasts)))].filter((t) => /not allowed|undefined|TypeError|did not go through/.test(t)); if (odd.length) console.log('   messages to look at:', odd.join(' | '));
  const st = await admin(`rooms/${code}/state`), room = await admin(`rooms/${code}`);
  for (const t of Object.keys(room.teams)) { const spent = Object.values(st?.sold || {}).filter((x) => x.t === t).reduce((a, x) => a + x.p, 0); if (st?.n && ph !== 'done' && st.purse[t] !== room.meta.settings.purse - spent) is(`${ph}: purse of ${t}`, false, `${st.purse[t]} vs ${room.meta.settings.purse - spent}`); }
  ps.forEach((p) => p.kill());
}
console.log(bad ? `${bad} problems` : 'all fine'); process.exit(bad ? 1 : 0);
