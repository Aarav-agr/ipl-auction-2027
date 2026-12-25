// A live auction with N simulated phones, all spamming. Needs the emulator (see README, "Stress test").
//   node tests/stress/auction.mjs --teams 10 --squad 24 --timer 5 --secs 60 --every 250 --chat 900
import fs from 'node:fs';
import { phone, create, join, sleep, admin, referee, audit, pct, DIR } from './lib.mjs';
const arg = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((x) => { const [k, ...v] = x.trim().split(' '); return [k, v.join(' ') || '1']; }));
const N = +(arg.teams || 10), squad = +(arg.squad || 24), timer = +(arg.timer || 5), secs = +(arg.secs || 60), every = +(arg.every || 250), chat = +(arg.chat || 900);
const players = JSON.parse(fs.readFileSync(`${DIR}/data/players.json`)).players;
// home wifi, 4G, busy 4G and one very slow phone (one-way delay in ms)
const LAT = [40, 45, 60, 60, 80, 80, 120, 150, 250, +(arg.slow || 600)];
const phones = [];
const host = await phone('Host', { latency: LAT[0] }); phones.push(host);
const code = await create(host, { squadSize: squad, timer });
const rest = await Promise.all(Array.from({ length: N - 1 }, (_, i) => phone(`Team ${i + 2}`, { latency: LAT[(i + 1) % LAT.length], jitter: LAT[(i + 1) % LAT.length] / 2, hash: `#/r/${code}` })));
phones.push(...rest);
if (arg.together) await Promise.all(rest.map((p) => join(p, code))); else for (const p of rest) { await join(p, code); await p.until('$(".look")'); }
await sleep(1500);
let room = await admin(`rooms/${code}`);
const teams = Object.values(room.teams);
console.log(`joined ${teams.length}/${N}, colours ${new Set(teams.map((t) => t.color)).size}, badges ${new Set(teams.map((t) => t.emoji)).size}, squad ${room.meta.settings.squadSize}`);
if (arg.fast) await admin(`rooms/${code}/meta/settings/timer`, 'PUT', +arg.fast); // quicker lots than the site allows, to get through a whole auction
await sleep(500);
const R = await referee(code);
const errs0 = phones.map((p) => p.net.st.down);
await host.ev('tap($("[data-act=start]"))'); await sleep(1500);
if (!R.state) { console.log('did not start:', await host.ev('return JSON.stringify(log.toasts)')); process.exit(1); }
for (const p of phones) { await p.call('bid', { every, cap: +(arg.cap || 400), double: 0.3 }); if (chat) await p.call('chat', { every: chat * (0.7 + Math.random() * 0.6) }); }
const t0 = Date.now(); let lastSeq = -1, lastAt = t0, stuck = 0;
while (Date.now() - t0 < secs * 1000) {
  await sleep(500);
  const s = R.state; const k = `${s.seq}|${s.cur?.bid}|${s.phase}`;
  if (k !== lastSeq) { lastSeq = k; lastAt = Date.now(); }
  if (Date.now() - lastAt > (timer + 12) * 1000 && s.phase === 'live') { stuck++; console.log('STUCK', k, JSON.stringify(s.cur)); lastAt = Date.now(); }
  if (s.phase !== 'live') break;
}
const el = (Date.now() - t0) / 1000;
const bytes = phones.map((p, i) => p.net.st.down - errs0[i]);
for (const p of phones) { await p.call('bid', {}); await p.call('chat', {}); }
await sleep(2500);
room = await admin(`rooms/${code}`);
const logs = await Promise.all(phones.map((p) => p.call('log')));
const bids = logs.flatMap((l) => l.bids.filter((b) => b.k === 'cur'));
const okb = bids.filter((b) => b.ok), hostTx = logs[0].bids.filter((b) => b.k === 'state');
// how long after the database took a bid each other phone showed it
const seenLag = []; for (const b of R.bids) for (const l of logs) { const x = l.seen.find(([t, k]) => k === `${b.pid}:${b.bid}:${b.bidder || ''}` && t > b.t - 2000); if (x) seenLag.push(x[0] - b.t); }
const wins = {}; for (const b of R.bids) if (b.bidder) wins[room.teams[b.bidder].name] = (wins[room.teams[b.bidder].name] || 0) + 1;
const rep = {
  secs: Math.round(el), phase: room.state.phase, lots: R.lots.length, sold: Object.keys(room.state.sold || {}).length, taps: logs.reduce((a, l) => a + (l.taps || 0), 0), tapsPerSec: +(logs.reduce((a, l) => a + (l.taps || 0), 0) / el).toFixed(1),
  fingerUps: logs.reduce((a, l) => a + (l.ups || 0), 0), lostTaps: logs.reduce((a, l) => a + (l.lostTaps || 0), 0), bidsLanded: R.bids.filter((b) => b.bidder).length, bidTries: bids.length, bidMs: [0.5, 0.95, 0.99, 1].map((p) => pct(okb.map((b) => b.ms), p === 1 ? 0.9999 : p)), maxRuns: Math.max(...bids.map((b) => b.runs)), bidErrs: bids.filter((b) => b.err).reduce((a, b) => (a[b.err] = (a[b.err] || 0) + 1, a), {}),
  seenByOthersMs: [0.5, 0.95, 0.99].map((p) => pct(seenLag, p)), closeLateMs: [0.5, 0.95, 0.9999].map((p) => pct(R.lots.map((l) => l.late), p)), minLate: pct(R.lots.map((l) => l.late), 0),
  hostTx: { n: hostTx.length, ok: hostTx.filter((x) => x.ok).length, maxRuns: Math.max(0, ...hostTx.map((x) => x.runs)), maxMs: Math.max(0, ...hostTx.map((x) => x.ms)), errs: [...new Set(hostTx.map((x) => x.err).filter(Boolean))] },
  stuck, chatStored: Object.keys(room.chat || {}).length, downKBperPhone: Math.round(bytes.reduce((a, b) => a + b, 0) / bytes.length / 1024), downKBhost: Math.round(bytes[0] / 1024), downMBall: +(bytes.reduce((a, b) => a + b, 0) / 1048576).toFixed(2), roomKB: Math.round(JSON.stringify(room).length / 1024),
  bidsByTeam: wins, soldBanners: logs.map((l) => l.sold), errors: [...new Set(logs.flatMap((l) => l.errors))].slice(0, 6),
  toasts: logs.reduce((a, l) => { for (const [k, v] of Object.entries(l.toasts)) { const kk = k.replace(/^(?!warn)[^:]{1,24}: .*/, 'chat message').replace(/₹[\d.]+ (L|Cr)/g, '₹#'); a[kk] = (a[kk] || 0) + v; } return a; }, {}),
};
// do all phones end up showing the same thing?
const same = await Promise.all(phones.map(async (p) => JSON.stringify(await p.call('state')))); rep.phonesAgree = new Set(same).size === 1;
rep.AUDIT = audit(R, code, room, players);
console.log(JSON.stringify(rep, null, 1));
if (arg.dump) fs.writeFileSync(arg.dump, JSON.stringify({ code, room, lots: R.lots, bids: R.bids, logs }));
for (const p of phones) p.kill(); R.stop(); process.exit(rep.AUDIT.length || rep.errors.length || stuck ? 1 : 0);
