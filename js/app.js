import { FIREBASE_CONFIG } from './config.js';
import { openDB } from './db.js';
import * as E from './engine.js';
import { leaderboard, playerTotals, capsFor, istDate } from './league.js';

const $app = document.getElementById('app');
const COLORS = ['#f5a623', '#4a90e2', '#e94e77', '#50e3c2', '#b388ff', '#7ed321', '#ff7043', '#26c6da', '#ffd54f', '#90a4ae'];
const ROLE_NAME = { BAT: 'Batter', WK: 'Wicketkeeper', AR: 'All-rounder', BOWL: 'Bowler' };
const ROLE_ORDER = ['WK', 'BAT', 'AR', 'BOWL'];

let db, PLAYERS = [], BY_ID = {}, IPL_TEAMS = {}, POINTS = { matches: [], history: {} };
let room = null, code = null, unsub = null, tab = 'auction', ui = {};

// ---------- small helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = E.fmt;
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
// In demo mode each browser tab is its own player, so identities live in sessionStorage there.
const idStore = () => (db?.mode === 'local' ? sessionStorage : localStorage);
const myRooms = () => { try { return JSON.parse(idStore().getItem('ipl-my-rooms')) || {}; } catch { return {}; } };
const me = () => myRooms()[code] || null;
const rid = (n = 6) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
const newCode = () => rid(5).toUpperCase();
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---------- boot ----------
async function boot() {
  $app.innerHTML = '<p class="muted center">Loading players…</p>';
  const pj = await (await fetch('data/players.json')).json();
  PLAYERS = pj.players; IPL_TEAMS = pj.teams;
  BY_ID = Object.fromEntries(PLAYERS.map((p) => [p.id, p]));
  await loadPoints();
  setInterval(loadPoints, 5 * 60 * 1000);
  db = await openDB(FIREBASE_CONFIG);
  window.addEventListener('hashchange', route);
  setInterval(tick, 250);
  route();
}

async function loadPoints() {
  try {
    const r = await fetch('data/points.json?v=' + Date.now());
    if (r.ok) { POINTS = await r.json(); if (room) render(); }
  } catch { /* keep last copy */ }
}

function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const m = h.match(/^r\/([A-Z0-9]+)(?:\?key=([a-z0-9]+))?/i);
  if (m) return openRoom(m[1].toUpperCase(), m[2]);
  if (unsub) { unsub(); unsub = null; }
  room = null; code = null;
  renderHome();
}

// ---------- home: create / join ----------
function renderHome() {
  const rooms = Object.entries(myRooms());
  $app.innerHTML = `
    <header class="top"><h1>🏏 IPL 2027 League</h1><p class="muted">Auction with friends, then fantasy points all season.</p></header>
    ${db.mode === 'local' ? `<div class="note">Demo mode: everything stays on this device. Open the room in a second tab to play as a friend. Add your free Firebase setup in <code>js/config.js</code> to play across phones.</div>` : ''}
    ${rooms.length ? `<section class="card"><h2>Your leagues</h2>${rooms.map(([c, r]) => `<a class="row link" href="#/r/${c}"><b>${esc(r.league || c)}</b><span class="muted">${esc(r.name)} · ${c}</span></a>`).join('')}</section>` : ''}
    <section class="card"><h2>Join a league</h2>
      <form id="join"><input name="code" placeholder="League code" maxlength="5" autocapitalize="characters" required>
      <input name="team" placeholder="Your team name" maxlength="24" required><button class="btn primary">Join</button></form></section>
    <section class="card"><h2>Start a new league</h2>
      <form id="create">
        <input name="league" placeholder="League name" maxlength="30" required>
        <input name="team" placeholder="Your team name" maxlength="24" required>
        <div class="grid2">
          <label>Purse (₹ crore)<input name="purse" type="number" min="10" max="500" value="${E.DEFAULT_SETTINGS.purse / 100}"></label>
          <label>Squad size<input name="squadSize" type="number" min="11" max="40" value="${E.DEFAULT_SETTINGS.squadSize}"></label>
          <label>Bid timer (sec)<input name="timer" type="number" min="5" max="60" value="${E.DEFAULT_SETTINGS.timer}"></label>
          <label>Max overseas<input name="overseasMax" type="number" min="0" max="40" value="${E.DEFAULT_SETTINGS.overseasMax}"></label>
          <label>Bidding<select name="mode"><option value="app">Everyone bids on phone</option><option value="verbal">Host records bids</option></select></label>
          <label>Points that count<select name="bestN"><option value="0">All players</option><option value="11">Best 11 each match</option></select></label>
        </div>
        <button class="btn primary">Create league</button></form></section>`;
  document.getElementById('join').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    await joinRoom(String(f.get('code')).trim().toUpperCase(), String(f.get('team')).trim());
  };
  document.getElementById('create').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const settings = {
      purse: Math.round(Number(f.get('purse')) * 100), squadSize: Number(f.get('squadSize')),
      timer: Number(f.get('timer')), overseasMax: Number(f.get('overseasMax')),
      mode: f.get('mode'), bestN: Number(f.get('bestN')),
    };
    let c = newCode();
    while (await db.get(`rooms/${c}/meta`)) c = newCode();
    const tid = 't' + rid(5), key = rid(10);
    await db.set(`rooms/${c}`, {
      meta: { name: String(f.get('league')).trim(), hostTid: tid, created: db.now(), settings },
      teams: { [tid]: { name: String(f.get('team')).trim(), key, color: COLORS[0], joined: db.now() } },
    });
    saveMine(c, tid, key, String(f.get('team')).trim(), String(f.get('league')).trim());
    location.hash = `#/r/${c}`;
  };
}

function saveMine(c, tid, key, name, league) {
  const r = myRooms(); r[c] = { tid, key, name, league }; idStore().setItem('ipl-my-rooms', JSON.stringify(r));
}

async function joinRoom(c, teamName) {
  const r = await db.get(`rooms/${c}`);
  if (!r?.meta) return toast('No league with that code');
  if (myRooms()[c] && r.teams?.[myRooms()[c].tid]) { location.hash = `#/r/${c}`; return; }
  if (r.state?.phase && r.state.phase !== 'lobby') return toast('This auction has already started');
  const teams = Object.values(r.teams || {});
  if (teams.some((t) => t.name.toLowerCase() === teamName.toLowerCase())) return toast('That team name is taken');
  const pool = poolIds(r).length;
  if ((teams.length + 1) * r.meta.settings.squadSize > pool)
    return toast(`League is full: ${pool} players fit ${Math.floor(pool / r.meta.settings.squadSize)} teams of ${r.meta.settings.squadSize}`);
  const tid = 't' + rid(5), key = rid(10);
  await db.set(`rooms/${c}/teams/${tid}`, { name: teamName, key, color: COLORS[teams.length % COLORS.length], joined: db.now() });
  saveMine(c, tid, key, teamName, r.meta.name);
  location.hash = `#/r/${c}`;
}

// ---------- room ----------
function openRoom(c, key) {
  if (code !== c) {
    if (unsub) unsub();
    code = c; room = null; tab = 'auction'; ui = {};
    $app.innerHTML = '<p class="muted center">Opening league…</p>';
    unsub = db.subscribe(`rooms/${c}`, (val) => {
      room = val;
      if (key && room?.teams) {
        const hit = Object.entries(room.teams).find(([, t]) => t.key === key);
        if (hit) { saveMine(c, hit[0], key, hit[1].name, room.meta?.name); toast(`Signed in as ${hit[1].name}`); }
        key = null; history.replaceState(null, '', `#/r/${c}`);
      }
      render();
    });
  }
}

const S = () => ({ ...E.DEFAULT_SETTINGS, ...(room?.meta?.settings || {}) });
const teamIds = () => Object.keys(room?.teams || {}).sort((a, b) => (room.teams[a].joined || 0) - (room.teams[b].joined || 0));
const myTid = () => (me() && room?.teams?.[me().tid] ? me().tid : null);
const isHost = () => myTid() && room.meta.hostTid === myTid();
const state = () => room?.state || null;
const phase = () => state()?.phase || 'lobby';
function poolIds(r = room) { return PLAYERS.filter((p) => !r?.removed?.[p.id]).map((p) => p.id); }
const teamName = (tid) => esc(room?.teams?.[tid]?.name || '?');
const dot = (tid) => `<i class="dot" style="background:${room?.teams?.[tid]?.color || '#888'}"></i>`;

function render() {
  if (!room) { $app.innerHTML = `<p class="center">No league with code ${esc(code)}. <a href="#/">Back</a></p>`; return; }
  const focus = document.activeElement?.id;
  const tabs = [['auction', 'Auction'], ['squads', 'Squads'], ['board', 'Leaderboard'], ['matches', 'Matches'], ['players', 'Players'], ['rules', 'Rules']];
  const views = { auction: viewAuction, squads: viewSquads, board: viewBoard, matches: viewMatches, players: viewPlayers, rules: viewRules };
  $app.innerHTML = `
    <header class="top room"><a href="#/" class="back">‹</a><div><h1>${esc(room.meta.name)}</h1>
      <p class="muted">Code <b>${esc(code)}</b>${myTid() ? ` · You are ${dot(myTid())}${teamName(myTid())}` : ' · Watching'}</p></div></header>
    <nav class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</nav>
    <main>${views[tab]()}</main>`;
  $app.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; render(); }));
  bindActions();
  if (focus) { const el = document.getElementById(focus); if (el) { el.focus(); if (el.setSelectionRange && el.value) el.setSelectionRange(el.value.length, el.value.length); } }
  tick();
}

// ---------- auction tab ----------
function viewAuction() {
  const st = state(), ph = phase(), s = S();
  if (ph === 'lobby') return viewLobby();
  const mine = myTid();
  let html = '';
  if (ph === 'live' && st.cur) {
    const cur = st.cur, p = BY_ID[cur.pid] || { name: cur.pid };
    const hist = POINTS.history?.['2026']?.[cur.pid];
    html += `<section class="card block">
      <div class="muted small">Round ${st.round} · Player ${st.idx + 1} of ${st.queue.length}${myStars()[cur.pid] ? ' · ⭐ on your list' : ''}</div>
      <h2 class="pname">${esc(p.name)}</h2>
      <div class="tags"><span>${esc(IPL_TEAMS[p.team] || p.team)}</span><span>${ROLE_NAME[p.role] || p.role}</span>${p.overseas ? '<span class="os">Overseas</span>' : ''}<span>Base ${fmt(cur.base)}</span>${hist ? `<span>IPL 2026: ${hist.pts} pts in ${hist.m}</span>` : ''}</div>
      <div class="bidline"><div><div class="muted small">${cur.bidder ? 'Highest bid' : 'Opening bid'}</div>
        <div class="big">${fmt(cur.bidder ? cur.bid : cur.base)}</div><div>${cur.bidder ? `${dot(cur.bidder)}${teamName(cur.bidder)}` : '<span class="muted">No bids yet</span>'}</div></div>
        <div class="clock" id="clock">${cur.paused ? 'Paused' : ''}</div></div>
      ${s.mode === 'app' && mine ? bidButtons(cur) : ''}
      ${s.mode === 'verbal' && isHost() ? verbalControls(cur) : ''}
      ${s.mode === 'verbal' && !isHost() ? '<p class="muted">Call your bids out loud. The host records the sale.</p>' : ''}
      ${isHost() ? `<div class="hostbar"><button class="btn" data-act="pause">${cur.paused ? 'Resume' : 'Pause'}</button>
        ${s.mode === 'app' ? `<button class="btn" data-act="closenow">${cur.bidder ? 'Sell now' : 'Mark unsold'}</button>` : ''}
        <button class="btn" data-act="undo" ${st.lastSold?.length ? '' : 'disabled'}>Undo last sale</button></div>` : ''}
    </section>`;
  }
  if (ph === 'nominate') html += viewNominate();
  if (ph === 'done') html += `<section class="card"><h2>Auction finished 🎉</h2><p>Set your captain and vice-captain in the Squads tab. Points come in after each IPL match.</p>
    ${isHost() ? '<button class="btn" data-act="reopen">Reopen re-auction</button>' : ''}</section>`;
  if (st.lastSold?.length) html += `<section class="card"><h3>Last sold</h3>${st.lastSold.map((pid) => `<div class="row"><span>${esc(BY_ID[pid]?.name || pid)}</span><span>${dot(st.sold[pid]?.t)}${teamName(st.sold[pid]?.t)} · <b>${fmt(st.sold[pid]?.p)}</b></span></div>`).join('')}</section>`;
  html += pursesCard();
  return html;
}

function bidButtons(cur) {
  const mine = myTid(), now = db.now(), st = state(), s = S();
  const min = E.nextBid(cur);
  const amounts = [...new Set(cur.bidder ? [min, cur.bid + 50, cur.bid + 100].filter((a) => a >= min) : [min])];
  const why = E.bidBlocker(st, s, mine, min, BY_ID, now);
  return `<div class="bids">${amounts.map((a) => {
    const block = E.bidBlocker(st, s, mine, a, BY_ID, now);
    return `<button class="btn primary bid" data-act="bid" data-amt="${a}" ${block ? 'disabled' : ''}>Bid ${fmt(a)}</button>`;
  }).join('')}</div>${why && why !== 'Time is up' ? `<p class="muted small">${esc(why)}</p>` : ''}`;
}

function verbalControls(cur) {
  return `<div class="verbal"><select id="vteam">${teamIds().map((t) => `<option value="${t}">${teamName(t)}</option>`).join('')}</select>
    <input id="vprice" type="number" min="${cur.base}" step="5" placeholder="Price in lakh (base ${cur.base})">
    <button class="btn primary" data-act="vsell">Sold</button><button class="btn" data-act="vunsold">Unsold</button></div>`;
}

function viewLobby() {
  const s = S(), ids = teamIds(), pool = poolIds().length, fit = Math.floor(pool / s.squadSize);
  const link = `${location.origin}${location.pathname}#/r/${code}`;
  const wa = `https://wa.me/?text=${encodeURIComponent(`Join my IPL 2027 auction "${room.meta.name}": ${link} (code ${code})`)}`;
  return `<section class="card"><h2>Waiting room</h2>
    <p>Share the code <b>${esc(code)}</b> with your friends.</p>
    <div class="hostbar"><a class="btn" href="${wa}" target="_blank" rel="noopener">Share on WhatsApp</a><button class="btn" data-act="copylink" data-link="${esc(link)}">Copy link</button></div>
    <h3>${ids.length} team${ids.length === 1 ? '' : 's'} joined</h3>
    ${ids.map((t) => `<div class="row"><span>${dot(t)}${teamName(t)}${t === room.meta.hostTid ? ' <span class="muted">(host)</span>' : ''}</span></div>`).join('')}
    <p class="muted small">${pool} players in the pool, so up to ${fit} teams of ${s.squadSize}.</p>
    ${!myTid() ? `<form id="joinhere" class="inline"><input name="team" id="jt" placeholder="Your team name" maxlength="24" required><button class="btn primary">Join</button></form>` : ''}
    ${isHost() ? `<button class="btn primary wide" data-act="start" ${ids.length < 2 ? 'disabled' : ''}>Start auction</button>
      ${ids.length < 2 ? '<p class="muted small">At least 2 teams need to join first.</p>' : ''}
      <p class="muted small">You can take players out of the pool in the Players tab before you start.</p>`
      : '<p class="muted">The host starts the auction when everyone is in.</p>'}
  </section>${pursesCard()}`;
}

function viewNominate() {
  const st = state(), mine = myTid(), noms = st.noms || {};
  const unsold = Object.keys(st.unsold || {}).filter((p) => BY_ID[p]);
  const open = teamIds().filter((t) => E.squadOf(st, t).length < S().squadSize);
  return `<section class="card"><h2>Re-auction</h2>
    <p>${unsold.length} players went unsold. Pick the ones you want back. Nominated players come up again at half their base price (min ${fmt(E.REAUCTION_FLOOR)}).</p>
    <p class="muted small">Teams still with open slots: ${open.map((t) => teamName(t)).join(', ') || 'none'}</p>
    ${isHost() ? `<div class="hostbar"><button class="btn primary" data-act="reauction" ${Object.keys(noms).length ? '' : 'disabled'}>Start re-auction (${Object.keys(noms).length})</button><button class="btn" data-act="finish">Finish auction</button></div>` : ''}
    ${unsold.sort((a, b) => BY_ID[b].base - BY_ID[a].base).map((pid) => {
      const p = BY_ID[pid], n = noms[pid] || {}, on = mine && n[mine];
      return `<div class="row"><span>${esc(p.name)} <span class="muted small">${p.team} · ${p.role}${p.overseas ? ' · OS' : ''} · ${fmt(E.reauctionBase(st.bases?.[pid] ?? p.base))}</span></span>
        <span>${Object.keys(n).map(dot).join('')}${mine ? `<button class="chip ${on ? 'on' : ''}" data-act="nom" data-pid="${pid}">${on ? 'Nominated' : 'Nominate'}</button>` : ''}</span></div>`;
    }).join('')}</section>`;
}

function pursesCard() {
  const st = state(), s = S();
  return `<section class="card"><h3>Teams</h3><table class="tbl"><tr><th>Team</th><th>Purse left</th><th>Players</th><th>OS</th></tr>
    ${teamIds().map((t) => { const c = E.teamCounts(st, t, BY_ID); return `<tr class="${t === myTid() ? 'me' : ''}"><td>${dot(t)}${teamName(t)}</td><td>${fmt(st?.purse?.[t] ?? s.purse)}</td><td>${c.count}/${s.squadSize}</td><td>${c.overseas}</td></tr>`; }).join('')}
  </table></section>`;
}

// ---------- squads tab ----------
function viewSquads() {
  const st = state(), s = S();
  const order = myTid() ? [myTid(), ...teamIds().filter((t) => t !== myTid())] : teamIds();
  const totals = playerTotals(POINTS);
  return order.map((t) => {
    const pids = E.squadOf(st, t).sort((a, b) => ROLE_ORDER.indexOf(BY_ID[a]?.role) - ROLE_ORDER.indexOf(BY_ID[b]?.role) || st.sold[b].p - st.sold[a].p);
    const capNow = capsFor(room.caps?.[t], '9999-12-31');
    const capToday = capsFor(room.caps?.[t], istDate(db.now()));
    const mineHere = t === myTid();
    return `<section class="card"><h2>${dot(t)}${teamName(t)}</h2>
      <p class="muted small">${pids.length}/${s.squadSize} players · ${fmt(st?.purse?.[t] ?? s.purse)} left</p>
      ${mineHere && pids.length ? `<div class="capform"><label>Captain (2×)<select id="capc">${opts(pids, capNow.c)}</select></label>
        <label>Vice-captain (1.5×)<select id="capvc">${opts(pids, capNow.vc)}</select></label><button class="btn primary" data-act="savecap">Save</button></div>
        <p class="muted small">A change counts from tomorrow's matches.${capToday.c ? ` Today: C ${esc(BY_ID[capToday.c]?.name)}, VC ${esc(BY_ID[capToday.vc]?.name || '-')}.` : ''}</p>` : ''}
      ${pids.map((pid) => { const p = BY_ID[pid] || { name: pid };
        return `<div class="row"><span>${esc(p.name)}${capNow.c === pid ? ' <b class="cap">C</b>' : capNow.vc === pid ? ' <b class="cap">VC</b>' : ''} <span class="muted small">${p.team} · ${p.role}${p.overseas ? ' · OS' : ''}</span></span><span>${fmt(st.sold[pid].p)}<span class="muted small"> · ${totals[pid]?.pts ?? 0} pts</span></span></div>`; }).join('') || '<p class="muted">No players yet.</p>'}
      ${mineHere ? `<p class="muted small">Playing on another phone? <button class="linkbtn" data-act="mylink">Copy your team's login link</button> and open it there. Keep it private.</p>` : ''}
    </section>`;
  }).join('');
}
const opts = (pids, sel) => `<option value="">-</option>` + pids.map((p) => `<option value="${p}" ${p === sel ? 'selected' : ''}>${esc(BY_ID[p]?.name || p)}</option>`).join('');

// ---------- leaderboard tab ----------
function board() {
  return leaderboard({ teams: room.teams, sold: state()?.sold, caps: room.caps, points: POINTS, bestN: S().bestN });
}
function viewBoard() {
  const rows = board();
  const n = POINTS.matches?.length || 0;
  return `<section class="card"><h2>Leaderboard</h2>
    <p class="muted small">${n ? `${n} match${n === 1 ? '' : 'es'} scored · updated ${POINTS.updatedAt ? new Date(POINTS.updatedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '-'}` : 'Points start with the first IPL 2027 match and update after each match.'}</p>
    ${rows.map((r) => `<details class="lb ${r.tid === myTid() ? 'me' : ''}"><summary><span class="rank">${r.rank}</span><span class="grow">${dot(r.tid)}${teamName(r.tid)}</span><b>${r.total}</b></summary>
      ${r.perMatch.slice().reverse().map((m) => `<div class="row small"><span>${matchTitle(m.id)}</span><span>${m.pts} <span class="muted">· top ${esc(BY_ID[m.top.pid]?.name)} ${m.top.pts}</span></span></div>`).join('') || '<p class="muted small">No points yet.</p>'}
    </details>`).join('')}</section>`;
}
function matchTitle(id) {
  const m = POINTS.matches.find((x) => x.id === id);
  return m ? `${m.no ? `${/^\d+$/.test(String(m.no)) ? 'M' + m.no : esc(m.no)} · ` : ''}${m.teams.join(' v ')} · ${m.date.slice(5)}` : id;
}

// ---------- matches tab ----------
function viewMatches() {
  const ms = (POINTS.matches || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
  if (!ms.length) return `<section class="card"><h2>Matches</h2><p class="muted">No IPL 2027 matches scored yet. Each match shows up here with every player's points once its scorecard is out.</p></section>`;
  const owner = Object.fromEntries(Object.entries(state()?.sold || {}).map(([p, s]) => [p, s.t]));
  const rows = board();
  return ms.map((m) => `<section class="card"><details><summary><b>${matchTitle(m.id)}</b>${m.winner ? ` <span class="muted small">· ${m.winner} won</span>` : ''}</summary>
    <table class="tbl small"><tr><th>Team</th><th>Pts</th></tr>${rows.map((r) => { const pm = r.perMatch.find((x) => x.id === m.id); return `<tr><td>${dot(r.tid)}${teamName(r.tid)}</td><td>${pm ? pm.pts : 0}</td></tr>`; }).join('')}</table>
    <table class="tbl small"><tr><th>Player</th><th>Owner</th><th>Pts</th></tr>${Object.entries(m.players).sort((a, b) => b[1].pts - a[1].pts).map(([pid, p]) => `<tr title="${esc(breakdown(p))}"><td>${esc(BY_ID[pid]?.name || pid)}<div class="muted tiny">${esc(breakdown(p))}</div></td><td>${owner[pid] ? dot(owner[pid]) + teamName(owner[pid]) : '<span class="muted">-</span>'}</td><td>${p.pts}</td></tr>`).join('')}</table>
  </details></section>`).join('');
}
function breakdown(p) {
  const out = [];
  if (p.bat) out.push(`${p.bat[0]}${p.bat[4] ? '' : '*'} (${p.bat[1]})`);
  if (p.bowl) out.push(`${p.bowl[2]}/${p.bowl[1]} in ${Math.floor(p.bowl[0] / 6)}.${p.bowl[0] % 6}`);
  if (p.field?.[0]) out.push(`${p.field[0]} ct`);
  if (p.field?.[1]) out.push(`${p.field[1]} st`);
  if (p.field?.[2]) out.push(`${p.field[2]} run-out`);
  return out.join(', ');
}

// ---------- players tab ----------
function myStars() { return store.get(`ipl-stars-${code}`, {}); }
function viewPlayers() {
  const st = state(), stars = myStars(), totals = playerTotals(POINTS), hist = POINTS.history?.['2026'] || {};
  const q = (ui.q || '').toLowerCase(), f = ui.f || 'all', team = ui.team || '';
  const canEdit = isHost() && phase() === 'lobby';
  const list = PLAYERS.filter((p) => {
    if (q && !p.name.toLowerCase().includes(q)) return false;
    if (team && p.team !== team) return false;
    const sold = st?.sold?.[p.id];
    if (f === 'star' && !stars[p.id]) return false;
    if (f === 'open' && (sold || room.removed?.[p.id])) return false;
    if (f === 'sold' && !sold) return false;
    if (f === 'unsold' && !st?.unsold?.[p.id]) return false;
    return true;
  }).sort((a, b) => b.base - a.base || a.name.localeCompare(b.name));
  return `<section class="card"><h2>Players</h2>
    <div class="filters"><input id="pq" placeholder="Search" value="${esc(ui.q || '')}">
    <select id="pteam"><option value="">All IPL teams</option>${Object.keys(IPL_TEAMS).map((t) => `<option ${t === team ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <select id="pf">${[['all', 'All'], ['open', 'Not sold'], ['sold', 'Sold'], ['unsold', 'Unsold'], ['star', '⭐ My list']].map(([k, l]) => `<option value="${k}" ${k === f ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <p class="muted small">${list.length} players. ⭐ marks your private list, only you see it.${canEdit ? ' As host you can take players out of the pool before the auction starts.' : ''}</p>
    ${list.map((p) => { const sold = st?.sold?.[p.id], out = room.removed?.[p.id];
      return `<div class="row ${out ? 'out' : ''}"><span><button class="star ${stars[p.id] ? 'on' : ''}" data-act="star" data-pid="${p.id}">${stars[p.id] ? '★' : '☆'}</button>${esc(p.name)}
        <span class="muted small">${p.team} · ${p.role}${p.overseas ? ' · OS' : ''} · base ${fmt(p.base)}${hist[p.id] ? ` · 2026: ${hist[p.id].pts}` : ''}</span></span>
        <span class="small">${sold ? `${dot(sold.t)}${fmt(sold.p)}` : st?.unsold?.[p.id] ? '<span class="muted">Unsold</span>' : ''}${totals[p.id] ? ` · <b>${totals[p.id].pts}</b>` : ''}
        ${canEdit ? `<button class="chip" data-act="remove" data-pid="${p.id}">${out ? 'Add back' : 'Remove'}</button>` : ''}</span></div>`; }).join('')}
  </section>`;
}

// ---------- rules tab ----------
function viewRules() {
  const s = S();
  return `<section class="card"><h2>League rules</h2>
    <ul><li>Purse ${fmt(s.purse)} per team, squads of ${s.squadSize}, at most ${s.overseasMax || 'any number of'} overseas players.</li>
    <li>${s.mode === 'app' ? `Bid on your phone. Each bid resets the ${s.timer}-second timer. When it runs out, the top bid wins.` : 'Bids are called out loud and the host records each sale.'}</li>
    <li>Bid steps: ₹5 L up to ₹1 Cr, ₹10 L up to ₹2 Cr, ₹20 L up to ₹5 Cr, then ₹25 L.</li>
    <li>You must keep ${fmt(E.MIN_SLOT_RESERVE)} for every empty slot in your squad, so the app stops a bid that would leave you short.</li>
    <li>Unsold players can be nominated for a re-auction at half their base price (min ${fmt(E.REAUCTION_FLOOR)}).</li>
    <li>Captain scores 2×, vice-captain 1.5×. A change counts from the next day's matches.</li>
    <li>${s.bestN ? `Only your best ${s.bestN} scores count in each match.` : 'Every player in your squad scores in every match they play.'}</li></ul>
    <h3>Fantasy points (Dream11 T20 system)</h3>
    <table class="tbl small">
    ${[['In the playing XI (or impact sub who plays)', '+4'], ['Each run', '+1'], ['Four / six', '+4 / +6'], ['25 / 50 / 75 / 100 runs', '+4 / +8 / +12 / +16 (highest only)'], ['Duck (not bowlers)', '−2'],
      ['Wicket (not run-out)', '+30'], ['Bowled or LBW bonus', '+8'], ['3 / 4 / 5 wickets', '+4 / +8 / +12'], ['Maiden over', '+12'], ['Dot ball', '+1'],
      ['Catch', '+8 (3 catches +4)'], ['Stumping', '+12'], ['Run-out direct / shared', '+12 / +6'],
      ['Economy, min 2 overs: under 5 / 5-6 / 6-7', '+6 / +4 / +2'], ['Economy 10-11 / 11-12 / over 12', '−2 / −4 / −6'],
      ['Strike rate, min 10 balls: over 170 / 150 / 130', '+6 / +4 / +2'], ['Strike rate 60-70 / 50-60 / under 50', '−2 / −4 / −6']].map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}
    </table>
    <p class="muted small">Scorecards come free from Cricsheet (cricsheet.org). Points show up once a match's scorecard is published there, usually within a day or two.</p></section>`;
}

// ---------- actions ----------
function bindActions() {
  $app.querySelectorAll('[data-act]').forEach((el) => { el.onclick = (e) => { e.preventDefault(); act(el.dataset.act, el.dataset).catch((err) => toast(err.message || String(err))); }; });
  const jh = document.getElementById('joinhere');
  if (jh) jh.onsubmit = (e) => { e.preventDefault(); joinRoom(code, new FormData(jh).get('team').trim()); };
  const pq = document.getElementById('pq');
  if (pq) pq.oninput = () => { ui.q = pq.value; render(); };
  const pt = document.getElementById('pteam');
  if (pt) pt.onchange = () => { ui.team = pt.value; render(); };
  const pf = document.getElementById('pf');
  if (pf) pf.onchange = () => { ui.f = pf.value; render(); };
}

const tx = (fn) => db.transaction(`rooms/${code}/state`, fn);

async function act(a, d) {
  const s = S(), ids = teamIds(), now = db.now(), cur = state()?.cur;
  switch (a) {
    case 'bid': {
      const amt = Number(d.amt);
      const r = await tx((st) => E.applyBid(st, s, myTid(), amt, BY_ID, db.now()));
      if (!r.committed) toast(E.bidBlocker(state(), s, myTid(), amt, BY_ID, db.now()) || 'Someone bid first, try again');
      break;
    }
    case 'start': {
      const pool = poolIds();
      if (ids.length * s.squadSize > pool.length) return toast(`Too many teams: ${pool.length} players fit ${Math.floor(pool.length / s.squadSize)} teams of ${s.squadSize}`);
      const bases = Object.fromEntries(pool.map((p) => [p, BY_ID[p].base]));
      await tx((st) => (st && st.phase && st.phase !== 'lobby' ? undefined : E.startRound(st, s, pool, bases, ids, db.now())));
      break;
    }
    case 'pause': await tx((st) => E.togglePause(st, db.now())); break;
    case 'closenow': if (cur) await tx((st) => E.hostCloseNow(st, s, ids, db.now(), cur.pid)); break;
    case 'undo': if (confirm('Undo the last sale? That player goes back up for bidding.')) await tx((st) => E.undoLastSale(st, s, db.now())); break;
    case 'vsell': {
      const t = document.getElementById('vteam').value, price = Number(document.getElementById('vprice').value);
      if (!price || price < cur.base) return toast(`Price must be at least ${fmt(cur.base)}`);
      const block = E.purseBlocker(state(), s, t, price, cur.pid, BY_ID);
      if (block) return toast(`${room.teams[t].name}: ${block}`);
      await tx((st) => E.hostSell(st, s, ids, t, price, BY_ID, db.now(), cur.pid));
      break;
    }
    case 'vunsold': if (cur) await tx((st) => E.hostSell(st, s, ids, null, 0, BY_ID, db.now(), cur.pid)); break;
    case 'nom': await tx((st) => E.toggleNomination(st, d.pid, myTid())); break;
    case 'reauction': {
      const st = state();
      const pids = Object.keys(st.noms || {});
      const bases = { ...(st.bases || {}) };
      for (const p of pids) bases[p] = E.reauctionBase(bases[p] ?? BY_ID[p].base);
      await tx((x) => (x?.phase === 'nominate' ? E.startRound(x, s, pids, bases, ids, db.now()) : undefined));
      break;
    }
    case 'finish': if (confirm('Finish the auction? Unsold players stay unsold.')) await tx((st) => E.finish(st)); break;
    case 'reopen': await tx((st) => (st?.phase === 'done' && Object.keys(st.unsold || {}).length ? { ...st, phase: 'nominate', noms: null } : undefined)); break;
    case 'savecap': {
      const c = document.getElementById('capc').value || null, vc = document.getElementById('capvc').value || null;
      if (c && c === vc) return toast('Captain and vice-captain must be different players');
      await db.set(`rooms/${code}/caps/${myTid()}/${now}`, { c, vc });
      toast('Saved. It counts from tomorrow\'s matches.');
      break;
    }
    case 'star': { const st = myStars(); if (st[d.pid]) delete st[d.pid]; else st[d.pid] = 1; store.set(`ipl-stars-${code}`, st); render(); break; }
    case 'remove': await db.set(`rooms/${code}/removed/${d.pid}`, room.removed?.[d.pid] ? null : true); break;
    case 'copylink': await copy(d.link); break;
    case 'mylink': await copy(`${location.origin}${location.pathname}#/r/${code}?key=${me().key}`); break;
  }
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Link copied'); }
  catch { prompt('Copy this link', text); }
}

// ---------- timer: countdown + closing finished lots ----------
let resolving = null;
function tick() {
  const st = state();
  if (!st?.cur || st.phase !== 'live') return;
  const now = db.now(), cur = st.cur;
  const el = document.getElementById('clock');
  if (el && S().mode === 'verbal') el.textContent = cur.paused ? 'Paused' : '';
  else if (el) {
    if (cur.paused) { el.textContent = 'Paused'; el.className = 'clock'; }
    else {
      const left = Math.max(0, Math.ceil((cur.endsAt - now) / 1000));
      el.textContent = left > 0 ? String(left) : (cur.bidder ? 'Sold!' : 'Unsold');
      el.className = 'clock' + (left <= 5 ? ' hurry' : '');
    }
  }
  // Refresh bid buttons once the time runs out, so they turn off.
  if (!cur.paused && now > cur.endsAt && document.querySelector('.bid:not([disabled])')) render();
  // Any open phone closes the lot shortly after time is up; the transaction makes sure it happens once.
  if (S().mode === 'app' && !cur.paused && now > cur.endsAt + 400 && resolving !== cur.pid + cur.endsAt) {
    resolving = cur.pid + cur.endsAt;
    const ids = teamIds(), s = S();
    tx((x) => E.resolveCurrent(x, s, ids, db.now(), cur.pid)).catch(() => { resolving = null; });
  }
}

boot().catch((e) => { $app.innerHTML = `<p class="center">Something went wrong: ${esc(e.message)}</p>`; });
