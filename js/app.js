import { FIREBASE_CONFIG } from './config.js';
import { morph } from './morph.js?v=9';
import { analyse, fairPrices, FORM } from './analysis.js?v=11';
import { marketPrices } from './market.js?v=9';
import { openDB } from './db.js?v=9';
import * as E from './engine.js?v=10';
import { EMOJI, STICKERS, STICKER_RE, GIF_RE, GIF_KEY_RE, bigEmoji, stickerSrc, gifSrc, searchGifs } from './chatkit.js?v=9';
import { leaderboard, playerTotals, capsFor, istDate, fixtureStart, fixtureDate, revealed, revealAt, resultFor, predictionBonus, headToHead, awards, badges, weekOf } from './league.js?v=9';

const $app = document.getElementById('app');
const COLORS = ['#f5a623', '#4a90e2', '#e94e77', '#50e3c2', '#b388ff', '#7ed321', '#ff7043', '#26c6da', '#ffd54f', '#90a4ae'];
const ROLE_NAME = { BAT: 'Batter', WK: 'Wicketkeeper', AR: 'All-rounder', BOWL: 'Bowler' };
const ROLE_ORDER = ['WK', 'BAT', 'AR', 'BOWL'];
const ROLE_ICON = { WK: 'WK', BAT: 'BAT', AR: 'AR', BOWL: 'BWL' };
const pill = (r) => `<span class="rp r-${r}">${ROLE_ICON[r] || r}</span>`;
const setName = (pid) => SETS[BY_ID[pid]?.set] || '';
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const IPL_COLORS = { CSK: '#f9cd05', MI: '#004ba0', RCB: '#d1171b', KKR: '#3a225d', DC: '#17479e', PBKS: '#dd1f2d', RR: '#ea1a85', SRH: '#f26522', GT: '#1b2133', LSG: '#2ab5c6' };
const EMOJIS = ['🦁', '🐯', '🦅', '🐺', '🦈', '🐉', '🔥', '⚡', '👑', '🚀', '💎', '🌪️', '🐍', '🦏', '🏏', '⭐'];
const STEPS = [[0, 'IPL style (₹5 L to ₹25 L)'], [5, '₹5 L every time'], [10, '₹10 L every time'], [25, '₹25 L every time'], [50, '₹50 L every time']];
const ORDERS = [['sets', 'IPL-style sets (Marquee first)'], ['random', 'Random'], ['marquee', 'Big names first'], ['role', 'By role (WK, BAT, AR, BOWL)'], ['team', 'By IPL team']];

let db, PLAYERS = [], BY_ID = {}, IPL_TEAMS = {}, SETS = [], POINTS = { matches: [], history: {} }, FIXTURES = {}, DEEP = null;
let prevChat = null;
let room = null, code = null, unsub = null, tab = 'auction', ui = {};
let parts = {}, loaded = new Set(), roomSubs = [], predSubs = {}, secretSub = null, secretFor = null;

// ---------- small helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (x) => E.fmt(x).replace(' ', '\u00a0'); // never split a price over two lines
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
// In demo mode each browser tab is its own player, so identities live in sessionStorage there.
const idStore = () => (db?.mode === 'local' ? sessionStorage : localStorage);
const myRooms = () => { try { return JSON.parse(idStore().getItem('ipl-my-rooms')) || {}; } catch { return {}; } };
const TID_RE = /^t[a-z0-9]{3,10}$/, COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const safeColor = (c) => (COLOR_RE.test(c || '') ? c : '#888888');
const safeEmoji = (e) => String(e || '').replace(/[<>"'&;:=(){}\\/`]/g, '').slice(0, 8);
const rid = (n = 6) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
const newCode = () => rid(5).toUpperCase();
const ICON = {
  auction: '<path d="M14 4l6 6-3 3-6-6zM11 7l-7 7 3 3 7-7M3 21h10"/>',
  board: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM17 6h3v1a3 3 0 0 1-3 3M7 6H4v1a3 3 0 0 0 3 3"/>',
  squads: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.5a3 3 0 0 1 0 6M18 14c2 .6 3 2.8 3 6"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  predict: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/>',
  players: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  soundOn: '<path d="M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
  soundOff: '<path d="M4 9h4l5-4v14l-5-4H4zM17 9.5l5 5M22 9.5l-5 5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
};
const icon = (k) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICON[k] || ''}</svg>`;
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---------- sound and vibration ----------
let actx = null;
const soundOn = () => store.get('ipl-sound', true);
window.addEventListener('pointerdown', () => {
  try { actx ||= new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch { /* no audio */ }
}, { passive: true });
function beep(freq, ms = 90, delay = 0, vol = 0.08) {
  if (!soundOn() || !actx) return;
  try {
    const t = actx.currentTime + delay / 1000, o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = freq; o.type = 'triangle';
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + ms / 1000 + 0.02);
  } catch { /* ignore */ }
}
const buzz = (p) => { if (soundOn() && navigator.vibrate) navigator.vibrate(p); };
const sfx = {
  bid: () => beep(660, 70),
  outbid: () => { beep(520, 110); beep(390, 160, 120); buzz([120, 60, 120]); },
  tick: () => beep(880, 40, 0, 0.05),
  sold: () => { beep(523, 120); beep(659, 120, 110); beep(784, 220, 220); },
  won: () => { beep(659, 120); beep(784, 120, 110); beep(1047, 300, 220); buzz([60, 40, 200]); },
  unsold: () => beep(300, 200),
};

// ---------- boot ----------
async function boot() {
  $app.innerHTML = '<p class="muted center">Loading players…</p>';
  const pj = await (await fetch('data/players.json')).json();
  PLAYERS = pj.players; IPL_TEAMS = pj.teams; SETS = pj.sets || [];
  BY_ID = Object.fromEntries(PLAYERS.map((p) => [p.id, p]));
  loadDeep();
  await Promise.all([loadPoints(), loadValue()]);
  setInterval(loadPoints, 5 * 60 * 1000);
  // ?demo keeps everything on this device, so you can try things without touching the real league.
  const slow = setTimeout(() => { $app.innerHTML = '<p class="center">Still connecting. Check your internet, then reload the page.</p>'; }, 15000);
  db = await openDB(new URLSearchParams(location.search).has('demo') ? null : FIREBASE_CONFIG);
  clearTimeout(slow);
  db.onOnline = () => { setTimeout(showOnline, 1600); showOnline(); };
  $app.addEventListener('pointerdown', pressStart, { passive: true });
  $app.addEventListener('click', onClick);
  window.addEventListener('hashchange', route);
  setInterval(tick, 250);
  setInterval(checkRules, 5000);
  setInterval(() => { if (room && Date.now() - (stayAwake.no || 0) > 60000) stayAwake(); }, 3000);
  parallax();
  route();
}

// Keeps the screen on while the auction is live, so nobody misses a player.
let wake = null;
async function stayAwake() {
  const want = phase() === 'live' && document.visibilityState === 'visible' && myTid();
  if (want && !wake && navigator.wakeLock) {
    wake = 'asking';
    try { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } catch { wake = null; stayAwake.no = Date.now(); }
  } else if (!want && wake?.release) { wake.release().catch(() => {}); wake = null; }
}

// Background layers drift with the scroll (cheap: one CSS variable, set once per frame).
function parallax() {
  let queued = false;
  const set = () => {
    queued = false;
    const y = window.scrollY, max = document.documentElement.scrollHeight - window.innerHeight;
    document.documentElement.style.setProperty('--sy', String(Math.round(y)));
    document.documentElement.style.setProperty('--sp', max > 40 ? (Math.min(1, y / max)).toFixed(3) : '0');
  };
  parallax.update = () => { if (!queued) { queued = true; requestAnimationFrame(set); } };
  window.addEventListener('scroll', parallax.update, { passive: true });
  window.addEventListener('resize', parallax.update, { passive: true });
  set();
}

// Highlights from every ball Cricsheet has (scripts/build_analysis.py). The page works without them.
async function loadDeep() {
  try { const r = await fetch('data/analysis.json', { cache: 'no-cache' }); if (r.ok) { DEEP = await r.json(); if (room) schedule(); } } catch { /* shown without highlights */ }
}
// Points each player should score, for the fair price. Read once, so prices don't shift under an open page.
let VALUE = null;
async function loadValue() {
  try { const r = await fetch('data/value.json', { cache: 'no-cache', signal: AbortSignal.timeout?.(8000) }); if (r.ok) VALUE = (await r.json()).players || null; } catch { /* IPL games alone */ }
}
async function loadPoints() {
  try {
    const r = await fetch('data/points.json', { cache: 'no-cache' });
    if (r.ok) { const p = await r.json(); const fresh = p.updatedAt !== POINTS.updatedAt || p.matches?.length !== POINTS.matches?.length || !POINTS.history; POINTS = p; if (room && fresh) schedule(); }
  } catch { /* keep last copy */ }
  try {
    const r = await fetch('data/fixtures.json', { cache: 'no-cache' });
    if (r.ok) { const fx = (await r.json()).fixtures || []; FIXTURES = Object.fromEntries(fx.filter((f) => f.id && f.date && f.a && f.b).map((f) => [f.id, f])); if (room) schedule(); }
  } catch { /* keep last copy */ }
}

function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const m = h.match(/^r\/([A-Z0-9]+)(?:\?key=([a-z0-9.]+))?/i);
  if (m) return openRoom(m[1].toUpperCase(), m[2]);
  closeRoom();
  room = null; code = null;
  renderHome();
}

// ---------- home: create / join ----------
function tickerHtml() {
  const top = PLAYERS.slice().sort((a, b) => b.base - a.base).slice(0, 14);
  if (!top.length) return '';
  const items = top.map((p) => `<span>${pill(p.role)}${esc(p.name)} <b>${fmt(p.base)}</b></span>`).join('');
  return `<div class="ticker" aria-hidden="true"><div class="track">${items}${items}</div></div>`;
}
function renderHome() {
  const rooms = Object.entries(myRooms());
  const mode = ui.home || (rooms.length ? 'join' : 'create');
  const teams = Object.keys(IPL_TEAMS).length;
  $app.innerHTML = `
    <header class="hero">
      <div class="brand"><i class="ball"></i><b>Friends League</b><span>IPL 2027</span></div>
      <h1>Run your own IPL auction.<br><em>Then play it out all season.</em></h1>
      ${tickerHtml()}
      <div class="facts"><div><b>${PLAYERS.length}</b><span>players</span></div><div><b>${teams}</b><span>IPL teams</span></div><div><b>${fmt(E.DEFAULT_SETTINGS.purse)}</b><span>purse each</span></div></div>
    </header>
    ${db.mode === 'local' ? `<div class="note">Demo: nothing is saved online. Add practice teams in the waiting room.</div>` : ''}
    ${rooms.length ? `<section class="mine"><h2 class="label">Your leagues</h2>${rooms.map(([c, r]) => `<a class="league" href="#/r/${c}"><div><b>${esc(r.league || c)}</b><span>${esc(r.name)}</span></div><code>${c}</code></a>`).join('')}</section>` : ''}
    <section class="card start">
      <div class="seg"><button class="${mode === 'join' ? 'on' : ''}" data-home="join">Join a league</button><button class="${mode === 'create' ? 'on' : ''}" data-home="create">Start a league</button></div>
      ${mode === 'join' ? `<form id="join">
        <label>League code<input class="codebox" name="code" placeholder="ABCDE" maxlength="5" autocapitalize="characters" autocomplete="off" required></label>
        <label>Your team name<input name="team" placeholder="e.g. Bandra Blasters" maxlength="24" required></label>
        <button class="btn primary wide">Join</button></form>`
      : `<form id="create">
        <div class="grid2"><label>League name<input name="league" placeholder="e.g. Sunday Gang" maxlength="30" required></label>
        <label>Your team name<input name="team" placeholder="e.g. Bandra Blasters" maxlength="24" required></label></div>
        <details class="setup"><summary>Rules and purse <span class="muted small">${fmt(E.DEFAULT_SETTINGS.purse)} · ${E.DEFAULT_SETTINGS.squadSize} players · ${E.DEFAULT_SETTINGS.timer}s timer</span></summary>${settingsFields(E.withDefaults({}))}</details>
        <button class="btn primary wide">Create league</button></form>`}
    </section>
    <footer class="foot muted tiny">Scorecards from Cricsheet</footer>`;
  $app.querySelectorAll('[data-home]').forEach((b) => (b.onclick = () => { ui.home = b.dataset.home; renderHome(); }));
  if (!document.getElementById('join')) { bindCreate(); return; }
  document.getElementById('join').onsubmit = once(async (e) => {
    const f = new FormData(e.target);
    await joinRoom(String(f.get('code')).trim().toUpperCase(), String(f.get('team')).trim());
  });
}

function bindCreate() {
  document.getElementById('create').onsubmit = once(async (e) => {
    const f = new FormData(e.target);
    if (!String(f.get('league')).trim() || !String(f.get('team')).trim()) return toast('Type a league name and a team name');
    let settings;
    try { settings = readSettings(e.target); } catch (err) { return toast(err.message); }
    try {
      let c = newCode();
      while (await db.get(`rooms/${c}/meta`)) c = newCode();
      const tid = 't' + rid(5), key = rid(10), team = String(f.get('team')).trim().slice(0, 24), league = String(f.get('league')).trim().slice(0, 30);
      await twice(() => db.update('', {
        [`rooms/${c}/meta`]: { name: league, hostTid: tid, created: db.now(), settings },
        [`rooms/${c}/teams/${tid}`]: { name: team, color: COLORS[0], emoji: EMOJIS[0], joined: db.now() },
        [`rooms/${c}/secret/${tid}`]: key,
        [`rooms/${c}/members/${db.uid}`]: { t: tid, k: key },
      }));
      saveMine(c, tid, key, team, league);
      location.hash = `#/r/${c}`;
    } catch (err) { toast(writeError(err)); }
  });
}
// A write sent just after signing in can be refused once, so try again before giving up.
const twice = (write) => write().catch(() => new Promise((res) => setTimeout(res, 800)).then(write));
// A form that ignores extra taps while the first one is still being sent.
function once(fn) {
  let busy = false;
  return async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    const btn = e.target.querySelector?.('button.primary');
    btn?.classList.add('busy');
    try { await fn(e); } finally { busy = false; btn?.classList.remove('busy'); }
  };
}

function settingsFields(s) {
  const num = (name, label, val, min, max, step = 1) => `<label>${label}<input class="keep" id="set-${name}" name="${name}" type="number" min="${min}" max="${max}" step="${step}" value="${val}"></label>`;
  const sel = (name, label, list, val) => `<label>${label}<select class="keep" id="set-${name}" name="${name}">${list.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
  return `<div class="grid2">
      ${num('purse', 'Purse (₹ crore)', s.purse / 100, 10, 500, 0.5)}
      ${num('squadSize', 'Squad size', s.squadSize, 5, 40)}
      ${num('timer', 'Bid timer (sec)', s.timer, 5, 60)}
      ${num('overseasMax', 'Max overseas', s.overseasMax, 0, 40)}
      ${sel('mode', 'Bidding', [['app', 'Everyone bids on phone'], ['verbal', 'Host records bids']], s.mode)}
      ${num('topN', 'Top players view', s.topN, 1, 40)}
      ${num('predPts', 'Points per right pick', s.predPts ?? 0, 0, 200)}
    </div>
    <details class="adv"><summary>More options</summary>
      <div class="grid2">
        ${sel('order', 'Auction order', ORDERS, s.order)}
        ${sel('step', 'Bid step', STEPS, s.step)}
        ${num('cX', 'Captain points ×', s.cX, 1, 5, 0.5)}
        ${num('vcX', 'Vice-captain points ×', s.vcX, 1, 5, 0.5)}
      </div>
      <p class="label">Fewest per squad</p>
      <div class="grid4">${E.ROLES.map((r) => num('min' + r, ROLE_NAME[r], s.minRole[r] || 0, 0, 15)).join('')}</div>
      <label class="check"><input type="checkbox" class="keep" id="set-showNext" name="showNext" ${s.showNext ? 'checked' : ''}> Show the next 3 players</label>
      <label class="check"><input type="checkbox" class="keep" id="set-trades" name="trades" ${s.trades !== false ? 'checked' : ''}> Trades after the auction</label>
      <label class="check"><input type="checkbox" class="keep" id="set-injuries" name="injuries" ${s.injuries !== false ? 'checked' : ''}> Injury replacements (host approves)</label>
      <label class="check"><input type="checkbox" class="keep" id="set-injTopOnly" name="injTopOnly" ${s.injTopOnly !== false ? 'checked' : ''}> Only a team's top ${s.topN} can be replaced</label>
    </details>`;
}

function readSettings(form) {
  const f = new FormData(form), n = (k, d) => (f.get(k) === null || f.get(k) === '' ? d : Number(f.get(k)));
  const d = E.DEFAULT_SETTINGS;
  const s = {
    purse: Math.round(n('purse', d.purse / 100) * 100), squadSize: n('squadSize', d.squadSize),
    timer: n('timer', d.timer), overseasMax: n('overseasMax', d.overseasMax), mode: f.get('mode') || d.mode,
    bestN: 0, topN: n('topN', d.topN), order: f.get('order') || d.order, step: n('step', 0),
    cX: n('cX', d.cX), vcX: n('vcX', d.vcX), showNext: f.get('showNext') === 'on', trades: f.get('trades') === 'on', injuries: f.get('injuries') === 'on', injTopOnly: f.get('injTopOnly') === 'on', predPts: n('predPts', d.predPts),
    minRole: Object.fromEntries(E.ROLES.map((r) => [r, n('min' + r, 0)])),
  };
  const check = (v, lo, hi, label) => { if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`${label} must be between ${lo} and ${hi}`); };
  check(s.purse / 100, 10, 500, 'Purse (₹ crore)'); check(s.squadSize, 5, 40, 'Squad size'); check(s.timer, 5, 60, 'Bid timer');
  check(s.overseasMax, 0, 40, 'Max overseas'); check(s.topN, 1, 40, 'Top players view'); check(s.predPts, 0, 200, 'Match pick points');
  check(s.cX, 1, 5, 'Captain points'); check(s.vcX, 1, 5, 'Vice-captain points');
  for (const r of E.ROLES) check(s.minRole[r], 0, 15, `Fewest ${ROLE_NAME[r].toLowerCase()}s`);
  s.squadSize = Math.round(s.squadSize); s.timer = Math.round(s.timer); s.overseasMax = Math.round(s.overseasMax); s.topN = Math.round(s.topN);
  const roleSum = Object.values(s.minRole).reduce((a, b) => a + b, 0);
  if (roleSum > s.squadSize) throw new Error(`Role minimums add up to ${roleSum}, more than the squad size of ${s.squadSize}`);
  if (s.purse < s.squadSize * E.MIN_SLOT_RESERVE) throw new Error(`Purse must be at least ${fmt(s.squadSize * E.MIN_SLOT_RESERVE)} for ${s.squadSize} players`);
  return s;
}

function saveMine(c, tid, key, name, league) {
  const r = myRooms(); r[c] = { tid, key, name, league }; idStore().setItem('ipl-my-rooms', JSON.stringify(r));
}

let joining = false;
async function joinRoom(c, teamName) {
  if (joining) return; // a second tap must not make a second team
  joining = true;
  try { await joinOnce(c, teamName); } finally { joining = false; }
  for (const ms of [0, 1500, 4000, 8000]) setTimeout(settleLook, ms);
}
async function joinOnce(c, teamName) {
  if (!teamName) return toast('Type a team name');
  if (!/^[A-Z0-9]{5}$/.test(c)) return toast('League codes are 5 letters or numbers');
  const [meta, teamsNow, ph, mem] = await Promise.all([db.get(`rooms/${c}/meta`), db.get(`rooms/${c}/teams`), db.get(`rooms/${c}/state/phase`), db.get(`rooms/${c}/members/${db.uid}`)]).catch((err) => [err]);
  if (meta instanceof Error) return toast(db.online === false ? 'No connection. Check your internet and try again.' : 'Could not reach the league. Try again.');
  if (!meta) return toast('No league with that code');
  const r = { meta, teams: cleanTeams(teamsNow), removed: await db.get(`rooms/${c}/removed`).catch(() => null) };
  if (mem?.t && r.teams[mem.t]) { location.hash = `#/r/${c}`; return; }
  if (ph && ph !== 'lobby') return toast('This auction has already started. Ask your team for its login link.');
  const teams = Object.values(r.teams || {});
  if (teams.some((t) => t.name.toLowerCase() === teamName.toLowerCase())) return toast('That team name is taken');
  const pool = poolIds(r).length;
  const most = E.maxTeams(r.meta.settings.squadSize, pool);
  if (teams.length >= most) return toast(`League is full: it can have ${most} teams`);
  const tid = 't' + rid(5), key = rid(10);
  teamName = teamName.slice(0, 24);
  try {
    await twice(() => db.update('', {
      [`rooms/${c}/teams/${tid}`]: { name: teamName, color: unused(COLORS, teams.map((t) => t.color)), emoji: unused(EMOJIS, teams.map((t) => t.emoji)), joined: db.now() },
      [`rooms/${c}/secret/${tid}`]: key,
      [`rooms/${c}/members/${db.uid}`]: { t: tid, k: key },
    }));
  } catch (err) { return toast(writeError(err)); }
  saveMine(c, tid, key, teamName, r.meta.name);
  location.hash = `#/r/${c}`;
}

// The first colour or badge nobody has yet.
function unused(list, taken) {
  const t = new Set(taken);
  return list.find((x) => !t.has(x)) || list[taken.length % list.length];
}
// Friends who join at the same moment get the same colour and badge. Every phone works out the
// same fair split (first to join keeps theirs) and changes only its own team, just after joining.
function settleLook() {
  const me = room?.member?.t, mine = room?.teams?.[me];
  if (joining || !mine || phase() !== 'lobby' || !(db.now() - mine.joined < 30000)) return;
  for (const [k, list] of [['color', COLORS], ['emoji', EMOJIS]]) {
    const ids = Object.keys(room.teams).sort((a, b) => room.teams[a].joined - room.teams[b].joined || (a < b ? -1 : 1));
    const all = ids.map((t) => room.teams[t][k]), used = new Set();
    for (const t of ids) {
      let v = room.teams[t][k];
      if (used.has(v)) v = unused(list, [...used, ...all]);
      used.add(v);
      if (t === me && v !== mine[k]) db.set(`rooms/${code}/teams/${me}/${k}`, v).catch(() => {});
    }
  }
}

// ---------- room ----------
// Firebase's own message is technical; say what it means.
function writeError(err) {
  const m = String(err?.message || err || '');
  if (db.online === false) return 'No connection. Try again once you are back online.';
  if (/permission/i.test(m)) return 'That change was not allowed. The page may be out of date, so try again.';
  if (/maxretry|disconnect/i.test(m)) return 'That did not go through. Try again.';
  return m || 'Something went wrong, try again';
}

function closeRoom() {
  for (const off of roomSubs) try { off(); } catch { /* gone */ }
  for (const off of Object.values(predSubs)) try { off(); } catch { /* gone */ }
  if (secretSub) try { secretSub(); } catch { /* gone */ }
  holdState = null; trips = [];
  roomSubs = []; predSubs = {}; secretSub = null; secretFor = null; parts = {}; loaded = new Set();
}

const CHAT_KEEP = 150; // newest messages each phone loads
const CONN = rid(4); // this open page, so two pages of one team count once
const ROOM_PARTS = ['meta', 'teams', 'state', 'chat', 'caps', 'removed', 'fixtures'];
function openRoom(c, key) {
  if (code === c) { if (key) claim(c, key); return; }
  closeRoom();
  code = c; room = null; tab = 'auction'; ui = {};
  $app.innerHTML = '<p class="muted center">Opening league…</p>';
  for (const k of ROOM_PARTS) {
    roomSubs.push(db.subscribe(`rooms/${c}/${k}`, (v) => { if (code === c) gotPart(k, v); }, () => { if (code === c) gotPart(k, null); }, { retry: 5, last: k === 'chat' ? CHAT_KEEP : 0 }));
  }
  roomSubs.push(db.subscribe(`rooms/${c}/online`, (v) => { if (code === c) { parts.online = v || {}; if (room) schedule(); } }, () => { if (code === c) parts.online = null; }));
  roomSubs.push(db.subscribe(`rooms/${c}/members/${db.uid}`, (v) => { if (code === c) gotPart('member', v); }, () => { if (code === c) gotPart('member', null); }, { retry: 5 }));
  if (key) claim(c, key);
}

// A team's login link: #/r/CODE?key=TEAMID.SECRET. The database checks the secret.
async function claim(c, key) {
  history.replaceState(null, '', `#/r/${c}`);
  const [tid, k] = String(key).split('.');
  if (!TID_RE.test(tid || '') || !/^[a-z0-9]{10}$/.test(k || '')) return toast('That login link is old or broken. Ask for a new one.');
  try {
    // On the real database the rules check the key; the demo has no rules, so check it here.
    if (db.mode === 'local' && (await db.get(`rooms/${c}/secret/${tid}`)) !== k) throw new Error('bad key');
    await db.set(`rooms/${c}/members/${db.uid}`, { t: tid, k });
    const t = await db.get(`rooms/${c}/teams/${tid}`), meta = await db.get(`rooms/${c}/meta`);
    saveMine(c, tid, k, t?.name || '', meta?.name || c);
    toast(`Signed in as ${t?.name || 'your team'}`);
  } catch { toast('That login link didn\'t work. Ask for a new one.'); }
}

// While this phone is closing a lot, its own guess isn't shown until the database has answered:
// a last-second bid may have beaten it.
let holdState = null;
function releaseState(c) {
  const h = holdState; holdState = null;
  if (h && 'v' in h && code === c) gotPart('state', h.v);
}

function gotPart(k, v) {
  if (k === 'state' && holdState) { holdState.v = v; return; }
  const before = parts.state, chatBefore = parts.chat;
  parts[k] = v; loaded.add(k);
  if (k === 'member') {
    const t = v?.t || null;
    if (t !== secretFor) {
      if (secretSub) try { secretSub(); } catch { /* gone */ }
      secretSub = null; secretFor = t; parts.secret = null; parts.mine = null;
      if (t) {
        const c = code, subs = [
          db.presence(`rooms/${c}/online/${db.uid}-${CONN}`, t),
          db.subscribe(`rooms/${c}/secret/${t}`, (x) => { if (code === c) { parts.secret = x; rebuild(); } }, () => {}),
          db.subscribe(`rooms/${c}/predsMine/${t}`, (x) => { if (code === c) { parts.mine = x; rebuild(); } }, () => {}),
        ];
        secretSub = () => subs.forEach((off) => off());
      }
    }
    // This device was in the league before but its sign-in was reset: use the saved key.
    const saved = myRooms()[code];
    if (!v && saved?.tid && saved?.key && !gotPart.tried?.[code]) { (gotPart.tried ||= {})[code] = 1; claim(code, `${saved.tid}.${saved.key}`); }
  }
  if (k === 'fixtures') watchPicks();
  if (!ROOM_PARTS.every((p) => loaded.has(p)) || !loaded.has('member')) return;
  const had = !!room;
  if (k === 'chat' && chatBefore) dropOld(chatBefore, v);
  rebuild(true);
  if (k === 'teams' || k === 'member') settleLook();
  if ((k === 'teams' || k === 'state') && isHost() && phase() === 'live' && teamIds().some((t) => state().purse?.[t] === undefined)) tx((st) => E.addLateTeams(st, S(), teamIds())).catch(() => {});
  if (had && k === 'state' && before) events(before, parts.state);
  if (had && k === 'chat') chatEvents(chatBefore, parts.chat);
  if (k === 'fixtures' || k === 'member') syncFixtures();
}

// Other teams' picks can only be read from the day after the match.
function watchPicks() {
  const now = db.now(), c = code;
  for (const [fid, f] of Object.entries(parts.fixtures || {})) {
    if (predSubs[fid] || !(now >= f?.rev)) continue;
    predSubs[fid] = db.subscribe(`rooms/${c}/preds/${fid}`, (x) => { if (code === c) { parts.preds = { ...parts.preds, [fid]: x }; rebuild(); } }, () => {});
  }
}

// Teams and other values other people wrote: only allow what the app itself writes.
function cleanTeams(teams) {
  const out = {};
  for (const [tid, t] of Object.entries(teams || {})) {
    if (!TID_RE.test(tid) || !t || typeof t !== 'object' || !t.name) continue; // a join that never finished has no name
    out[tid] = { name: String(t.name ?? '?').slice(0, 24), color: safeColor(t.color), emoji: safeEmoji(t.emoji), joined: Number(t.joined) || 0 };
  }
  return out;
}

function rebuild(soon) {
  if (!ROOM_PARTS.every((p) => loaded.has(p)) || !loaded.has('member')) return;
  if (!parts.meta) { room = null; render(); return; }
  const preds = {};
  for (const [fid, x] of Object.entries(parts.preds || {})) if (x) preds[fid] = { ...x };
  const t = parts.member?.t;
  if (t) for (const [fid, x] of Object.entries(parts.mine || {})) (preds[fid] ||= {})[t] = x;
  room = {
    meta: parts.meta, teams: cleanTeams(parts.teams), state: parts.state, chat: parts.chat, caps: parts.caps,
    removed: parts.removed, fixtures: parts.fixtures, preds, member: parts.member, secret: parts.secret,
  };
  if (soon && render.drawn === code) schedule(); else render();
}

const S = () => { const s = E.withDefaults(room?.meta?.settings); return { ...s, reserve: wholePurse || db?.mode === 'local' || s.mode === 'verbal' ? 0 : E.MIN_SLOT_RESERVE }; };
// Teams may bid their whole purse. The database checks every bid too, so the old limit (money kept
// back for empty places) goes for everyone at the same moment: when the new rules are published.
let wholePurse = false;
async function checkRules() {
  if (wholePurse || !room || !db || db.mode === 'local' || db.online === false) return;
  try { await db.get('ruleset/wholePurse'); wholePurse = true; schedule(); } catch { /* still on the old rules */ }
}
const teamIds = () => Object.keys(room?.teams || {}).sort((a, b) => (room.teams[a].joined || 0) - (room.teams[b].joined || 0));
const myTid = () => { const t = room?.member?.t; return t && room?.teams?.[t] ? t : null; };
const isHost = () => myTid() && room.meta.hostTid === myTid();
const state = () => room?.state || null;
const phase = () => state()?.phase || 'lobby';
function poolIds(r = room) { return PLAYERS.filter((p) => !r?.removed?.[p.id]).map((p) => p.id); }
const teamName = (tid) => esc(room?.teams?.[tid]?.name || '?');
// Teams with the site open right now. null when the database doesn't share it.
const onlineTeams = () => (parts.online ? new Set(Object.values(parts.online).filter((t) => room?.teams?.[t])) : null);
const here = (tid) => { const o = onlineTeams(); return o ? `<i class="here ${o.has(tid) ? 'on' : ''}" title="${o.has(tid) ? 'Online' : 'Away'}"></i>` : ''; };
const dot = (tid) => {
  const t = room?.teams?.[tid];
  return t?.emoji ? `<i class="badge" style="background:${safeColor(t.color)}">${esc(safeEmoji(t.emoji))}</i>` : `<i class="dot" style="background:${safeColor(t?.color)}"></i>`;
};

// Sounds, vibration and the SOLD banner when the shared state changes.
function events(a, b) {
  if (!a || !b) return;
  if (b.phase === 'live' && b.cur && b.cur.pid !== a.cur?.pid) {
    const stars = myStars(), next = (b.queue || []).slice((b.idx || 0) + 1).find((p) => !b.sold?.[p]);
    const hit = stars[b.cur.pid] ? `⭐ ${BY_ID[b.cur.pid]?.name} is up now` : stars[next] ? `⭐ ${BY_ID[next]?.name} is next` : '';
    if (hit) { toast(hit); beep(1175, 160); buzz([80, 60, 80]); }
  }
  const mine = myTid(), ca = a.cur, cb = b.cur;
  if (ca && (!cb || cb.pid !== ca.pid) && a.phase === 'live') {
    const sale = b.sold?.[ca.pid], p = BY_ID[ca.pid];
    if (sale && (!a.sold || !a.sold[ca.pid])) {
      banner(`SOLD`, `${esc(p?.name || ca.pid)} to ${dot(sale.t)}${teamName(sale.t)}`, fmt(sale.p), room.teams?.[sale.t]?.color);
      sale.t === mine ? sfx.won() : sfx.sold();
    } else if (b.unsold?.[ca.pid]) { banner('UNSOLD', esc(p?.name || ca.pid), '', '#555'); sfx.unsold(); }
  }
  if (ca && cb && ca.pid === cb.pid && cb.bidder && cb.bidder !== ca.bidder) {
    if (ca.bidder === mine && mine) sfx.outbid();
    else if (cb.bidder !== mine) sfx.bid();
  }
}
function banner(title, line, price, color) {
  let el = document.getElementById('banner');
  if (!el) { el = document.createElement('div'); el.id = 'banner'; document.body.appendChild(el); }
  el.innerHTML = `<div class="bn ${title === 'SOLD' ? 'sold' : 'unsold'}"><div class="bt">${title}</div><div>${line}</div>${price ? `<div class="bp">${price}</div>` : ''}</div>`;
  el.className = '';
  void el.offsetWidth;
  el.className = 'show';
  clearTimeout(banner.t); banner.t = setTimeout(() => (el.className = ''), 2600);
}

// Updates from other phones can arrive many times a second. Draw at most about 8 times a second.
function schedule() {
  if (schedule.t) return;
  schedule.t = setTimeout(render, Math.max(0, 120 - (performance.now() - (render.at || 0))));
}

// "No connection" bar, shown when this phone has been cut off for a moment.
const offline = () => db.online === false && db.wasOnline;
function showOnline() {
  const off = offline() && (showOnline.since ||= Date.now()) && Date.now() - showOnline.since > 1500;
  if (!offline()) showOnline.since = 0;
  let el = document.getElementById('offline');
  if (!el) { el = document.createElement('div'); el.id = 'offline'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  const msg = off ? 'No connection. Trying again…' : '';
  if (el.textContent !== msg) { el.textContent = msg; el.className = msg ? 'show' : ''; }
}

function render() {
  clearTimeout(schedule.t); schedule.t = 0; render.at = performance.now(); render.drawn = code;
  if (!room) { $app.innerHTML = `<p class="center">No league with code ${esc(code)}. <a href="#/">Back</a></p>`; return; }
  const focus = document.activeElement?.id;
  const kept = {};
  const wasList = document.getElementById('chatlist');
  const stick = !wasList || wasList.scrollHeight - wasList.scrollTop - wasList.clientHeight < 80;
  $app.querySelectorAll('.keep[id]').forEach((el) => { kept[el.id] = el.type === 'checkbox' ? el.checked : el.value; });
  const openAdv = $app.querySelector('details.adv')?.open;
  if (tab === 'chat') markRead();
  const unread = unreadCount();
  const tabs = ['auction', 'chat', 'squads', 'board', ...(S().predPts > 0 ? ['predict'] : []), ...(marketOn() ? ['market'] : []), 'matches', 'players', 'rules'].map((k) => [k]);
  const views = { auction: viewAuction, chat: viewChat, squads: viewSquads, board: viewBoard, predict: viewPredict, market: viewMarket, matches: viewMatches, players: viewPlayers, rules: viewRules };
  if (!ui.tabSet) { ui.tabSet = true; if (phase() === 'done' && tab === 'auction') tab = 'board'; }
  if (!views[tab] || (tab === 'predict' && !(S().predPts > 0)) || (tab === 'market' && !marketOn())) tab = 'auction';
  const ph = phase(), live = ph === 'live';
  const main = ph === 'done'
    ? ['board', 'squads', S().predPts > 0 ? 'predict' : 'matches', 'chat']
    : ['auction', 'chat', 'squads', 'players'];
  const LABEL = { auction: ph === 'done' ? 'Auction' : 'Live', chat: 'Chat', squads: 'Squads', board: 'Table', predict: 'Predict', market: 'Market', matches: 'Matches', players: 'Players', rules: 'Rules' };
  const badge = { chat: unread, squads: openTradesForMe(), predict: S().predPts > 0 ? openPicks() : 0, market: marketOn() ? openReqsForMe() : 0 };
  const avail = tabs.map(([k]) => k), extra = avail.filter((k) => !main.includes(k));
  const extraBadge = extra.some((k) => badge[k]) || extra.includes(tab);
  const b = (k) => (badge[k] ? `<b class="unread">${badge[k]}</b>` : '');
  const viewKey = `${tab}|${ph}`, entering = viewKey !== render.lastView;
  render.lastView = viewKey;
  if (entering && ui.more) ui.more = false;
  if (!$app.querySelector('header.room')) $app.innerHTML = '';
  const view = views[tab](), mainKey = `${code}|${viewKey}|${view}`, idle = !entering && render.main === mainKey && $app.querySelector('main');
  render.main = mainKey;
  morph($app, `
    <header class="top room"><a href="#/" class="back" aria-label="All leagues">${icon('back')}</a><div class="grow">
      <h1><span class="ttl">${esc(room.meta.name)}</span></h1>
      <p class="muted small"><span class="tn">${myTid() ? `${dot(myTid())}${teamName(myTid())}` : 'Watching'}</span></p></div>
      ${onlineTeams()?.size ? `<button class="online" data-act="online" aria-label="${onlineTeams().size} of ${teamIds().length} teams online"><i class="here on"></i>${onlineTeams().size}/${teamIds().length}</button>` : ''}
      <span class="roll" aria-hidden="true"><i></i></span>
      <span class="over" aria-hidden="true">${[0, 1, 2, 3, 4, 5].map((i) => `<i style="--i:${i}"></i>`).join('')}</span>
      <button class="sound" data-act="sound" title="Sound and vibration" aria-label="Sound ${soundOn() ? 'on' : 'off'}">${icon(soundOn() ? 'soundOn' : 'soundOff')}</button></header>
    ${idle ? `<main data-rk="${viewKey}" data-same></main>` : `<main data-rk="${viewKey}" class="${entering && !reduceMotion() ? 'enter' : ''}">${view}</main>`}
    <nav class="dock" aria-label="Sections">
      ${main.filter((k) => avail.includes(k)).map((k) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${icon(k === 'matches' ? 'board' : k)}<span>${LABEL[k]}</span>${b(k)}</button>`).join('')}
      <button data-act="more" class="${extra.includes(tab) || ui.more ? 'on' : ''}" aria-expanded="${ui.more ? 'true' : 'false'}">${icon('more')}<span>More</span>${extraBadge && !extra.includes(tab) ? '<b class="unread dotonly"></b>' : ''}</button>
    </nav>
    <div class="sheet ${ui.more ? 'open' : ''}" ${ui.more ? '' : 'aria-hidden="true"'}><div class="sheetbg" data-act="more"></div><div class="sheetbody">
      ${extra.map((k) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${LABEL[k]}${b(k)}</button>`).join('')}</div></div>`);
  if (entering && !reduceMotion()) countUp();
  parallax.update?.();
  for (const [id, v] of Object.entries(kept)) { const el = document.getElementById(id); if (el) { if (el.type === 'checkbox') el.checked = v; else if (el.value !== v) el.value = v; } }
  if (openAdv) { const d = $app.querySelector('details.adv'); if (d) d.open = true; }
  bindActions();
  $app.querySelectorAll('details[data-k]').forEach((el) => (el.ontoggle = () => { if (!!ui.open?.[el.dataset.k] === el.open) return; (ui.open ||= {})[el.dataset.k] = el.open; render(); }));
  const cl = document.getElementById('chatlist'); if (cl && (stick || cl !== wasList)) cl.scrollTop = cl.scrollHeight;
  if (focus && document.activeElement?.id !== focus) { const el = document.getElementById(focus); if (el) { el.focus(); try { if (el.setSelectionRange && el.value) el.setSelectionRange(el.value.length, el.value.length); } catch { /* number inputs */ } } }
  tick();
}

// A short pop on the price whenever a new bid lands.
function bidPop(cur) {
  const k = `${cur.pid}:${cur.bid}:${cur.bidder || ''}`, prev = ui.bidKey;
  ui.bidKey = k;
  if (prev && prev !== k && prev.split(':')[0] === cur.pid) ui.popAt = Date.now();
  return Date.now() - (ui.popAt || 0) < 500 && !reduceMotion() ? 'pop' : '';
}
// Numbers count up from zero when a view opens.
function countUp() {
  const els = [...$app.querySelectorAll('[data-count]')];
  if (!els.length) return;
  const t0 = performance.now(), dur = 700;
  const step = (t) => {
    const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    for (const el of els) { if (!el.isConnected) continue; const v = Number(el.dataset.count); el.textContent = k < 1 ? String(Math.round(v * e)) : el.dataset.count; }
    if (k < 1 && els[0].isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---------- auction tab ----------
function viewAuction() {
  const st = state(), ph = phase(), s = S();
  if (ph === 'lobby') return viewLobby();
  const mine = myTid();
  let html = '';
  if (ph === 'live' && st.cur) {
    const cur = st.cur, p = BY_ID[cur.pid] || { name: cur.pid };
    const tc = IPL_COLORS[p.team] || '#444';
    const lead = cur.bidder && cur.bidder === mine;
    html += `<section class="card block" data-key="b-${cur.pid}" style="--tc:${tc}">
      <div class="lotline small"><span>${myStars()[cur.pid] ? '⭐ ' : ''}${st.round > 1 ? 'Re-auction' : s.order === 'sets' && setName(cur.pid) ? esc(setName(cur.pid)) : 'Lot'} · ${st.idx + 1}/${st.queue.length}</span><span class="muted">${timeLeft(st)}</span></div>
      <div class="phead"><div class="avatar">${initials(p.name)}</div><div><h2 class="pname">${esc(p.name)}</h2>
        <div class="tags"><span class="ipl">${esc(p.team)}</span><span>${ROLE_NAME[p.role] || p.role}</span>${p.overseas ? '<span class="os">Overseas</span>' : ''}</div></div></div>
      ${statsPanel(cur.pid, true)}
      <div class="bidline"><div><div class="muted small">${cur.bidder ? 'Highest bid' : 'Opening bid'}</div>
        <div class="big ${lead ? 'lead' : ''} ${bidPop(cur)}" data-rk="${cur.pid}${cur.bid}">${fmt(cur.bidder ? cur.bid : cur.base)}</div><div>${cur.bidder ? `${dot(cur.bidder)}${teamName(cur.bidder)}${lead ? ' <b class="you">You lead</b>' : ''}` : '<span class="muted">No bids yet</span>'}</div></div>
        ${s.mode === 'app' ? `<div class="ringwrap"><svg viewBox="0 0 100 100" class="ring"><circle cx="50" cy="50" r="44" class="trk"/><circle cx="50" cy="50" r="44" class="fg" id="ringfg"/></svg><div class="clock" id="clock">${cur.paused ? 'II' : ''}</div></div>` : '<div class="clock" id="clock"></div>'}</div>
      ${s.mode === 'app' && mine ? bidButtons(cur) : ''}
      ${s.mode === 'verbal' && isHost() ? verbalControls(cur) : ''}
      ${s.mode === 'verbal' && !isHost() ? '<p class="muted">Bid out loud. The host records the sale.</p>' : ''}
      ${isHost() ? `<div class="hostbar three"><button class="btn" data-act="pause">${cur.paused ? 'Resume' : 'Pause'}</button>
        ${s.mode === 'app' ? `<button class="btn" data-act="closenow">${cur.bidder ? 'Sell now' : 'Mark unsold'}</button>` : ''}
        <button class="btn" data-act="undo" ${st.lastSold?.length ? '' : 'disabled'}>Undo sale</button></div>` : ''}
    </section>`;
    if (s.showNext) {
      const next = [];
      for (let i = st.idx + 1; i < st.queue.length && next.length < 3; i++) if (!st.sold?.[st.queue[i]]) next.push(st.queue[i]);
      if (next.length) html += `<section class="card"><h3>Coming up</h3>${next.map((pid) => { const q = BY_ID[pid] || { name: pid };
        return `<div class="row"><span>${pill(q.role)} ${esc(q.name)} <span class="muted small">${q.team}${q.overseas ? ' · OS' : ''}</span></span><span class="small">${fmt(st.bases?.[pid] ?? q.base)}</span></div>`; }).join('')}</section>`;
    }
  }
  if (ph === 'live') html += timerPick(s);
  if (ph === 'live' || ph === 'nominate') html += `<section class="card"><h3>Chat</h3>${chatBox(4, 'chatlist')}</section>`;
  if (ph === 'nominate') html += viewNominate();
  if (ph === 'done') html += `<section class="card"><h2>Auction complete</h2><p>Pick your captain and vice-captain in Squads.</p>
    ${isHost() && canReopen(st) ? '<button class="btn" data-act="reopen">Reopen re-auction</button>' : ''}</section>`;
  if (st.lastSold?.length) html += `<section class="card"><h3>Last sold</h3>${st.lastSold.map((pid) => `<div class="row"><span>${esc(BY_ID[pid]?.name || pid)}<span class="muted small sub">${dot(st.sold[pid]?.t)}${teamName(st.sold[pid]?.t)}</span></span><span class="rv"><b>${fmt(st.sold[pid]?.p)}</b></span></div>`).join('')}</section>`;
  html += pursesCard();
  html += salesLog();
  return html;
}

// The host can change the bid timer during the auction. It sits outside the player's card, which is
// swapped for a new one at every lot, so an open list doesn't shut.
function timerPick(s) {
  if (!isHost() || s.mode !== 'app') return '';
  const all = [...new Set([5, 8, 10, 12, 15, 20, 25, 30, 45, 60, s.timer])].sort((a, b) => a - b);
  return `<section class="card" data-key="tset"><div class="row" style="border:0;padding:0"><label for="tset" style="margin:0">Bid timer</label><select id="tset" style="width:130px">${all.map((t) => `<option value="${t}" ${t === s.timer ? 'selected' : ''}>${t} sec</option>`).join('')}</select></div></section>`;
}
// Only the timer is written, never the other settings. Bids read it from the database, so it
// counts from the next bid; the clock already running is left alone.
async function setTimer(el) {
  const t = Number(el.value), c = code;
  if (!isHost() || !Number.isInteger(t) || t < 5 || t > 60 || t === S().timer) return;
  try { await db.set(`rooms/${c}/meta/settings/timer`, t); toast(`Bid timer is ${t} seconds from the next bid`); }
  catch (err) { el.value = String(S().timer); toast(writeError(err)); }
}

// How long the rest should take, from the pace of the last sales (long breaks don't count).
function timeLeft(st) {
  const at = Object.values(st.sold || {}).map((x) => x.at).filter(Boolean).sort((a, b) => a - b).slice(-16);
  if (at.length < 6) return '';
  const gaps = at.slice(1).map((t, i) => t - at[i]).sort((a, b) => a - b), mid = gaps[Math.floor(gaps.length / 2)];
  const left = st.queue.length - st.idx, share = Object.keys(st.sold).length / Math.max(1, Object.keys(st.sold).length + Object.keys(st.unsold || {}).length);
  const min = Math.max(1, Math.round((mid * left * share) / 60000));
  return min >= 60 ? `about ${Math.floor(min / 60)} h ${min % 60 ? `${min % 60} min ` : ''}left` : `about ${min} min left`;
}

function salesLog() {
  const sold = Object.entries(state()?.sold || {}).map(([pid, x]) => ({ pid, ...x }));
  if (!sold.length) return '';
  const big = sold.slice().sort((a, b) => b.p - a.p).slice(0, 5);
  const byTime = sold.slice().sort((a, b) => b.at - a.at);
  const total = sold.reduce((a, x) => a + x.p, 0);
  return `<section class="card"><h3>Biggest buys</h3>
    ${big.map((x, i) => `<div class="row"><span>${i + 1}. ${esc(BY_ID[x.pid]?.name || x.pid)} <span class="muted small">${BY_ID[x.pid]?.team || ''}</span></span><span class="rv one">${dot(x.t)}<b>${fmt(x.p)}</b></span></div>`).join('')}
    <details class="adv"><summary class="small">All ${sold.length} sales · ${fmt(total)} spent</summary>
    ${byTime.map((x) => `<div class="row small"><span>${esc(BY_ID[x.pid]?.name || x.pid)}${x.r > 1 ? ' <span class="muted">(re-auction)</span>' : ''}<span class="muted sub">${dot(x.t)}${teamName(x.t)}</span></span><span class="rv"><b>${fmt(x.p)}</b></span></div>`).join('')}</details></section>`;
}

function bidButtons(cur) {
  const mine = myTid(), now = db.now(), st = state(), s = S();
  const min = E.nextBid(cur, s);
  const amounts = [...new Set(cur.bidder ? [min, cur.bid + 50, cur.bid + 100].filter((a) => a >= min) : [min, min + 50])];
  const why = E.bidBlocker(st, s, mine, min, BY_ID, now);
  const max = E.maxBidFor(st, s, mine, cur.pid, BY_ID);
  return `<div class="bids">${amounts.map((a, i) => {
    const block = E.bidBlocker(st, s, mine, a, BY_ID, now);
    return `<button class="btn ${i ? '' : 'primary'} bid" data-act="bid" data-amt="${a}" ${block ? 'disabled' : ''}>${i ? '' : 'Bid '}${fmt(a)}</button>`;
  }).join('')}</div>
  <div class="custom"><input class="keep" id="cbid" type="number" inputmode="decimal" step="0.05" min="0" placeholder="Other, in ₹ Cr"><button class="btn" data-act="cbid" ${why ? 'disabled' : ''}>Bid</button></div>
  <p class="muted small">${why && why !== 'Time is up' ? esc(why) : `Your limit on this player is ${fmt(max)}.`}</p>
  ${squadNeeds(mine)}`;
}

// ---------- player analysis ----------
let infoCache = { h: null, val: {} };
function info(pid) {
  if (infoCache.h !== POINTS.history) infoCache = { h: POINTS.history, val: analyse(PLAYERS, POINTS.history, VALUE) };
  return infoCache.val[pid];
}
let fairCache = { key: '', val: {} };
// What each unsold player is worth to this league right now, from the money and places left.
function fair(pid) {
  const st = state(), s = S(), ids = teamIds(), sold = st?.sold || {}, n = Object.keys(sold).length;
  const size = E.fitSquad(s.squadSize, Math.max(2, ids.length), poolIds().length), key = `${code}|${n}|${ids.length}|${size}|${s.purse}|${Object.keys(room.removed || {}).length}|${Object.keys(st?.unsold || {}).length}|${!!POINTS.history}|${phase()}`;
  if (fairCache.key !== key) {
    const T = Math.max(2, ids.length), left = st?.purse ? ids.reduce((a, t) => a + (st.purse[t] ?? s.purse), 0) : T * s.purse;
    const out = phase() === 'live' ? st.unsold || {} : {};
    const pids = poolIds().filter((p) => !sold[p] && !out[p]);
    info(PLAYERS[0]?.id);
    fairCache = { key, val: fairPrices({ pids, info: infoCache.val, purses: left, slots: Math.max(0, T * size - n) }) };
  }
  return fairCache.val[pid];
}
const FORM_ICON = { up: '▲ ', down: '▼ ' };
// Three facts: fair price, rank in his role, form.
function verdict(pid) {
  const i = info(pid), f = fair(pid), p = BY_ID[pid];
  if (!i || !p) return '';
  return `<div class="cells verdict"><div><b>${f != null ? fmt(f) : '-'}</b><span>Fair price</span></div><div><b>#${i.rank}</b><span>of ${i.of} ${{ WK: 'keepers', BAT: 'batters', AR: 'all-rounders', BOWL: 'bowlers' }[p.role]}</span></div><div><b class="f-${i.form}">${FORM_ICON[i.form] || ''}${FORM[i.form]}</b><span>Form</span></div></div>`;
}
// Points this squad should score in a season, and where that ranks.
function strength() {
  const st = state(), rows = teamIds().map((t) => [t, E.squadOf(st, t).reduce((a, p) => a + (info(p)?.exp || 0), 0)]).sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(rows.map(([t, x], i) => [t, { pts: Math.round(x), rank: i + 1 }]));
}

// A few lines on what stands out, good and bad. Everything else stays behind "More numbers".
const shortDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
function highlights(d, live) {
  if (!d.n && !d.h) return ['<p class="muted small nogames">No matches on record yet.</p>', ''];
  const li = ([s, head, text]) => `<li class="${s > 0 ? 'plus' : s < 0 ? 'minus' : ''}"><b>${esc(head)}:</b> ${esc(text)}</li>`;
  const rows = (d.h || []).slice();
  if (d.l && d.n > 5) rows.push([0, `Last ${d.l[0]} T20s${(new Date(DEEP.upTo) - new Date(d.l[1])) / 864e5 > 100 ? ` (to ${new Date(d.l[1]).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })})` : ''}`, d.l[2]]);
  if (d.n < 10 && rows[0]?.[1] !== 'Too little to judge') rows.push([0, 'Small sample', d.n ? `only ${d.n} T20${d.n > 1 ? 's' : ''} on record` : 'no T20s on record']);
  // On the live card four lines at most, so the bid buttons stay in reach; the rest opens with "More numbers".
  const extra = live && rows.length > 4 ? rows.filter(([s]) => s > 0).slice(rows.filter(([s]) => s < 0).length > 1 ? 1 : 2).concat(rows.filter(([s]) => !s).slice(1)) : [];
  const ul = (l) => (l.length ? `<ul class="hl">${l.map(li).join('')}</ul>` : '');
  return [ul(rows.filter((r) => !extra.includes(r))), ul(extra)];
}
function phaseTable(p) {
  if (!p) return '';
  const row = (name, l, units) => l ? `<tr><th>${name}</th>${l.map((v) => `<td>${v ? `<b>${name === 'Bowling' ? v[0].toFixed(1) : v[0]}</b><span>${v[1]} ${units}</span>` : '<b>-</b>'}</td>`).join('')}</tr>` : '';
  return `<div class="sy">By phase, since Jan 2025</div><table class="phases"><tr><th></th><td>Powerplay</td><td>Middle</td><td>Death</td></tr>${row('Batting', p.bat, 'runs')}${row('Bowling', p.bowl, 'wkts')}</table>
    <p class="muted tiny">${[p.bat ? 'Batting is strike rate' : '', p.bowl ? 'bowling is runs an over' : ''].filter(Boolean).join(', ').replace(/^b/, 'B')}.</p>`;
}

// Recent IPL form from the last two seasons (Cricsheet scorecards, Dream11 points).
function statsPanel(pid, live) {
  const H = POINTS.history || {}, d = DEEP?.players?.[pid];
  const seasons = ['2026', '2025'].filter((y) => H[y]?.[pid]);
  const line = (y) => {
    const h = H[y][pid], avg = Math.round(h.pts / h.m);
    const sr = h.b >= 60 ? Math.round(((h.r || 0) / h.b) * 100) : null, ave = h.r && h.out ? (h.r / h.out).toFixed(1) : null;
    const eco = h.bb >= 60 ? (((h.c || 0) / h.bb) * 6).toFixed(1) : null;
    const cells = [['Games', h.m], ['Avg pts', avg]];
    if (h.r || h.inn) cells.push(['Runs', h.r || 0], ['SR', sr ?? '-']);
    if (h.bb) cells.push(['Wkts', h.w || 0], ['Econ', eco ?? '-']);
    return `<div class="season"><div class="sy">IPL ${y}</div><div class="cells">${cells.map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join('')}</div>
      <div class="more muted tiny">${[h.r ? `HS ${h.hs || 0}${h.f50 ? `, ${h.f50}× 50+` : ''}${ave ? `, ave ${ave}` : ''}` : '', h.best ? `best ${h.best[0]}/${h.best[1]}` : '', h.ct ? `${h.ct} ${BY_ID[pid]?.role === 'WK' ? 'catches and stumpings' : h.ct > 1 ? 'catches' : 'catch'}` : ''].filter(Boolean).join(' · ')}</div>
      ${h.pcts ? `<div class="more muted tiny">40+ points in ${h.pcts[0]} of ${h.m} games${h.pcts[1] ? `, under 15 in ${h.pcts[1]}` : ''}</div>` : ''}
      ${h.last?.length ? `<div class="last"><span class="muted tiny">Last ${h.last.length}</span>${h.last.slice().reverse().map((x) => `<i style="height:${Math.max(4, Math.min(100, x))}%" title="${x}"><em>${x}</em></i>`).join('')}</div>` : ''}</div>`;
  };
  if (!d) {   // highlights not loaded (yet)
    if (!seasons.length) return `<div class="stats">${verdict(pid)}<p class="muted small nogames">No IPL games in 2025 or 2026.</p></div>`;
    return `<div class="stats">${verdict(pid)}${line(seasons[0])}${seasons[1] ? `<details class="prev"><summary class="tiny">IPL ${seasons[1]}</summary>${line(seasons[1])}</details>` : ''}</div>`;
  }
  const [top, rest] = highlights(d, live);
  const more = rest + phaseTable(d.p) + seasons.map(line).join('') + (d.n ? `<p class="muted tiny src">From ${d.n} T20s, up to ${shortDay(DEEP.upTo)}. Ranks and rates need at least 10 overs bowled or 60 balls faced. Data: Cricsheet${DEEP.cards?.length ? ', Highlightly' : ''}.</p>` : '');
  return `<div class="stats">${verdict(pid)}${top}${more ? `<details class="prev deep" data-k="pa${pid}" ${isOpen(`pa${pid}`)}><summary class="tiny">More numbers</summary>${more}</details>` : ''}</div>`;
}

function squadNeeds(t) {
  const st = state(), s = S(), c = E.teamCounts(st, t, BY_ID);
  const need = E.rolesStillNeeded(st, s, t, null, BY_ID);
  const needTxt = Object.entries(need).map(([r, n]) => `${n} ${ROLE_NAME[r].toLowerCase()}${n > 1 ? 's' : ''}`).join(', ');
  return `<p class="small needs">Your squad: <b>${c.count}/${s.squadSize}</b>${s.overseasMax ? ` · overseas ${c.overseas}/${s.overseasMax}` : ''}${needTxt ? ` · still need ${needTxt}` : ''}</p>`;
}

function verbalControls(cur) {
  return `<div class="verbal"><select class="keep" id="vteam">${teamIds().map((t) => `<option value="${t}">${teamName(t)}</option>`).join('')}</select>
 <input class="keep" id="vprice" type="number" min="${cur.base}" step="5" placeholder="Price in lakh (base ${cur.base})">
    <button class="btn primary" data-act="vsell">Sold</button><button class="btn" data-act="vunsold">Unsold</button></div>`;
}

function viewLobby() {
  const s = S(), ids = teamIds(), pool = poolIds().length, most = E.maxTeams(s.squadSize, pool), fit = E.fitSquad(s.squadSize, ids.length, pool);
  const link = `${location.origin}${location.pathname}#/r/${code}`;
  const wa = `https://wa.me/?text=${encodeURIComponent(`Join my IPL 2027 auction "${room.meta.name}": ${link} (code ${code})`)}`;
  return `<section class="card"><h2>Waiting room</h2>
    <p class="bigcode">${esc(code)}</p>
    <div class="hostbar"><a class="btn" href="${wa}" target="_blank" rel="noopener">Share on WhatsApp</a><button class="btn" data-act="copylink" data-link="${esc(link)}">Copy link</button></div>
    <h3>${ids.length} of ${most} teams joined</h3>
    ${ids.map((t) => `<div class="row"><span>${here(t)}${dot(t)}${teamName(t)}${t === room.meta.hostTid ? ' <span class="muted">(host)</span>' : ''}</span>${isHost() && t !== room.meta.hostTid ? `<button class="chip" data-act="kick" data-t="${t}">Remove</button>` : ''}</div>`).join('')}
    ${fit < s.squadSize ? `<p class="small needs"><b>Squads will be ${fit} players each.</b> ${pool} players can't fill ${ids.length} squads of ${s.squadSize}.</p>`
      : ''}
    ${myTid() ? teamLook() : ''}
    ${!myTid() ? `<form id="joinhere" class="inline"><input name="team" id="jt" placeholder="Your team name" maxlength="24" required><button class="btn primary">Join</button></form>` : ''}
    ${isHost() ? `<button class="btn primary wide" data-act="start" ${ids.length < 2 ? 'disabled' : ''}>Start auction${fit < s.squadSize ? ` with ${fit}-player squads` : ''}</button>
      ${ids.length < 2 ? '<p class="muted small">Needs at least 2 teams.</p>' : ''}
      ${db.mode === 'local' && ids.length < most ? '<button class="btn wide" data-act="demoteam">Add a practice team (demo only)</button>' : ''}
`
      : '<p class="muted">Waiting for the host to start.</p>'}
  </section>
  ${isHost() ? `<section class="card"><h2>League settings</h2><form id="setform">${settingsFields(s)}<button class="btn primary wide">Save settings</button></form></section>`
    : `<section class="card"><h3>League settings</h3>${rulesList(s)}</section>`}`;
}

function viewNominate() {
  const st = state(), mine = myTid(), noms = st.noms || {};
  const unsold = Object.keys(st.unsold || {}).filter((p) => BY_ID[p]);
  const open = teamIds().filter((t) => E.squadOf(st, t).length < S().squadSize);
  return `<section class="card"><h2>Re-auction</h2>
    <p>Pick the unsold players you want back, at half their base price.</p>
    ${open.length && open.length < teamIds().length ? `<p class="muted small">Still have room: ${open.map((t) => teamName(t)).join(', ')}</p>` : ''}
    ${isHost() ? `<div class="hostbar"><button class="btn primary" data-act="reauction" ${Object.keys(noms).length ? '' : 'disabled'}>Start re-auction (${Object.keys(noms).length})</button><button class="btn" data-act="finish">Finish auction</button></div>` : ''}
    ${unsold.sort((a, b) => BY_ID[b].base - BY_ID[a].base).map((pid) => {
      const p = BY_ID[pid], n = noms[pid] || {}, on = mine && n[mine];
      return `<div class="row"><span>${esc(p.name)} <span class="muted small">${p.team} · ${p.role}${p.overseas ? ' · OS' : ''} · ${fmt(E.reauctionBase(st.bases?.[pid] ?? p.base))}</span></span>
        <span>${Object.keys(n).map(dot).join('')}${mine ? `<button class="chip ${on ? 'on' : ''}" data-act="nom" data-pid="${pid}">${on ? 'Nominated' : 'Nominate'}</button>` : ''}</span></div>`;
    }).join('')}</section>`;
}

function pursesCard() {
  const st = state(), s = S();
  return `<section class="card"><h3>Teams</h3>
    ${teamIds().map((t) => { const c = E.teamCounts(st, t, BY_ID), left = st?.purse?.[t] ?? s.purse;
      const roles = Object.fromEntries(E.ROLES.map((r) => [r, 0]));
      for (const pid of E.squadOf(st, t)) if (BY_ID[pid]) roles[BY_ID[pid].role]++;
      return `<div class="purse ${t === myTid() ? 'me' : ''}"><div class="pt"><span>${here(t)}${dot(t)}${teamName(t)}</span><b>${fmt(left)}</b></div>
        <div class="bar"><i style="width:${Math.max(0, Math.min(100, (left / s.purse) * 100))}%;background:${room.teams[t]?.color || 'var(--accent)'}"></i></div>
        <div class="muted tiny">${c.count}/${s.squadSize} players · ${c.overseas} overseas · ${E.ROLES.map((r) => `${ROLE_ICON[r]} ${roles[r]}${s.minRole[r] ? '/' + s.minRole[r] : ''}`).join(' · ')}</div></div>`; }).join('')}
  </section>`;
}

function teamLook() {
  const t = room.teams[myTid()];
  return `<details class="look"><summary>Colour and badge</summary>
    <div class="swatches">${COLORS.map((c) => `<button class="sw ${t.color === c ? 'on' : ''}" style="background:${c}" data-act="color" data-c="${c}" aria-label="Colour"></button>`).join('')}</div>
    <div class="swatches">${EMOJIS.map((e) => `<button class="em ${t.emoji === e ? 'on' : ''}" data-act="emoji" data-e="${e}">${e}</button>`).join('')}</div></details>`;
}

// ---------- chat ----------
const REACTS = ['🔥', '😂', '😱', '👏', '🤡', '💸'];
function chatMsgs() {
  return Object.entries(room?.chat || {}).map(([k, v]) => ({ k, ...v })).sort((a, b) => a.at - b.at || (a.k < b.k ? -1 : 1));
}
const readKey = () => `ipl-chat-read-${code}`;
function markRead() { const m = chatMsgs(); if (m.length) store.set(readKey(), m[m.length - 1].at); }
function unreadCount() {
  if (tab === 'chat') return 0;
  const last = store.get(readKey(), 0), mine = myTid();
  return chatMsgs().filter((m) => m.at > last && m.t !== mine).length;
}
function chatEvents(a, b) {
  const mine = myTid();
  const fresh = Object.keys(b || {}).filter((k) => !a?.[k]).map((k) => b[k]).filter((m) => m.t !== mine);
  if (fresh.length && tab !== 'chat' && Date.now() - (chatEvents.at || 0) > 2500) { chatEvents.at = Date.now(); beep(990, 50, 0, 0.04); const m = fresh[fresh.length - 1]; if (!(tab === 'auction' && document.getElementById('chatlist'))) toast(`${room.teams?.[m.t]?.name || '?'}: ${msgPreview(m)}`); }
}
const msgPreview = (m) => (m.g ? 'sent a GIF' : m.s ? `sent a sticker${STICKERS[m.s] ? `: ${STICKERS[m.s].label}` : ''}` : m.m || '');
async function sendChat(text) {
  const m = String(text || '').trim().slice(0, 300);
  if (!m) return;
  if (await sendMsg({ m }) === false) return;
  const el = document.getElementById('chatin'); if (el) el.value = '';
}
// Sends one chat message: text { m }, a GIPHY GIF { g } or a built-in sticker { s }.
async function sendMsg(body) {
  if (!myTid()) { toast('Join the league to chat'); return false; }
  try { await post(body); } catch (err) { toast(/permission/i.test(String(err?.message)) ? 'Slow down a little' : writeError(err)); return false; }
  return true;
}
// Phones load the newest CHAT_KEEP messages. One that drops out of that window is deleted by its
// own team's phone or the host's, so the chat never grows without end.
function dropOld(a, b) {
  const first = Object.keys(b || {}).sort()[0], host = isHost(), mine = myTid();
  if (!first || Object.keys(b).length < CHAT_KEEP) return;
  const gone = Object.keys(a).filter((k) => !b[k] && k < first && (host || a[k].t === mine));
  if (gone.length) db.update('', Object.fromEntries(gone.map((k) => [`rooms/${code}/chat/${k}`, null]))).catch(() => {});
}
// A chat line from this team, stamped with the server's clock.
function post(body) {
  const t = myTid();
  if (!t) return Promise.resolve();
  const b = typeof body === 'string' ? { m: body } : body;
  const msg = b.g ? { g: String(b.g) } : b.s ? { s: String(b.s) } : { m: String(b.m).slice(0, 300) };
  return db.update('', {
    [`rooms/${code}/chat/${db.now()}-${rid(4)}`]: { t, ...msg, at: db.ts() },
    [`rooms/${code}/lastChat/${t}`]: db.ts(),
  });
}
// What a message shows: text, a big emoji, a sticker or a GIF. Only ids are stored, never links.
function msgBody(m) {
  if (m.g) { const src = gifSrc(m.g); return src ? `<img class="gif" src="${src}" alt="GIF" loading="lazy" referrerpolicy="no-referrer">` : '<span class="muted small">GIF</span>'; }
  if (m.s) { const src = STICKER_RE.test(m.s) ? stickerSrc(m.s) : null; return src ? `<img class="stk" src="${src}" alt="${esc(STICKERS[m.s].label)}">` : '<span class="muted small">Sticker</span>'; }
  return `<div class="txt${bigEmoji(m.m) ? ' big' : ''}">${esc(m.m)}</div>`;
}
const gifKey = () => (GIF_KEY_RE.test(room?.meta?.gif || '') ? room.meta.gif : null);
function chatBox(limit, id = 'chatlist') {
  const msgs = chatMsgs().slice(-limit), mine = myTid();
  const kind = (m) => (m.g ? ' media' : m.s ? ' media sticker' : bigEmoji(m.m) ? ' emo' : '');
  return `<div class="chatlist ${limit < 20 ? 'mini' : ''}" ${id ? `id="${id}"` : ''}>${msgs.map((m) => `<div data-key="${esc(m.k)}" class="msg ${m.t === mine ? 'mine' : ''}${kind(m)}">
      ${m.t === mine ? '' : `<div class="who">${dot(m.t)}${teamName(m.t)}</div>`}${msgBody(m)}
      <div class="tiny muted">${new Date(m.at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })}</div></div>`).join('') || '<p class="muted small">No messages yet. Say hi!</p>'}</div>
    ${myTid() ? `<div class="reacts">${REACTS.map((e) => `<button data-act="react" data-e="${e}">${e}</button>`).join('')}</div>
    ${limit >= 20 ? chatPanel() : ''}
    <form class="chatform ${limit >= 20 ? 'full' : ''}" id="chatform">${limit >= 20 ? `<div class="tools">${[['emoji', '😀', 'Emoji'], ['stk', '🏏', 'Stickers'], ['gif', 'GIF', 'GIFs']].map(([k, l, t]) => `<button type="button" class="tool ${ui.cpanel === k ? 'on' : ''}" data-act="cpanel" data-p="${k}" aria-label="${t}" title="${t}">${l}</button>`).join('')}</div>` : ''}<input class="keep" id="chatin" maxlength="300" placeholder="Message" autocomplete="off"><button class="btn primary">Send</button></form>` : ''}`;
}
// The emoji, sticker or GIF drawer above the message box.
function chatPanel() {
  const p = ui.cpanel;
  if (p === 'emoji') {
    const cat = ui.ecat && EMOJI[ui.ecat] ? ui.ecat : 'Faces';
    return `<div class="cpanel"><div class="ecats">${Object.keys(EMOJI).map((c) => `<button type="button" class="${c === cat ? 'on' : ''}" data-act="ecat" data-c="${c}">${c}</button>`).join('')}</div>
      <div class="egrid">${EMOJI[cat].map((e) => `<button type="button" data-act="emo" data-e="${e}">${e}</button>`).join('')}</div></div>`;
  }
  if (p === 'stk') return `<div class="cpanel"><div class="sgrid">${Object.keys(STICKERS).map((k) => `<button type="button" data-act="stk" data-s="${k}" aria-label="${esc(STICKERS[k].label)}"><img src="${stickerSrc(k)}" alt=""></button>`).join('')}</div></div>`;
  if (p === 'gif') {
    if (!gifKey()) return `<div class="cpanel">${isHost() ? `<p class="small"><b>Turn on GIFs</b> with your own free GIPHY key.</p>
        <ol class="small steps"><li>Open developers.giphy.com and sign up or log in.</li><li>Tap <b>Create an API Key</b>, pick <b>API</b> (not SDK), and give it any name, like Friends League.</li><li>Copy the key it shows and paste it here.</li></ol>
        <form id="gifkeyform" class="inline"><input class="keep" id="gifkey" maxlength="64" placeholder="Paste your GIPHY key" autocomplete="off" spellcheck="false"><button class="btn primary">Save</button></form>
        <p class="muted tiny">Everyone in the league can see this key.</p>`
      : '<p class="small">The host hasn\'t turned GIFs on yet.</p>'}</div>`;
    const list = ui.gifs || [];
    return `<div class="cpanel"><form id="gifform" class="inline"><input class="keep" id="gifq" maxlength="50" placeholder="Search GIFs" autocomplete="off"><button class="btn">Search</button></form>
      <div class="ggrid">${ui.gifBusy ? '<p class="muted small">Loading…</p>' : list.map((g) => `<button type="button" data-act="gif" data-g="${g.id}" aria-label="${esc(g.title || 'GIF')}"><img src="${gifSrc(g.id)}" alt="" loading="lazy" referrerpolicy="no-referrer"></button>`).join('') || '<p class="muted small">No GIFs found.</p>'}</div>
      <p class="muted tiny powered">Powered by GIPHY${isHost() ? ' · <button type="button" class="linkbtn" data-act="gifoff">Turn GIFs off</button>' : ''}</p></div>`;
  }
  return '';
}
async function loadGifs(q, key = gifKey()) {
  if (!key) return;
  ui.gifBusy = true; render();
  try { ui.gifs = await searchGifs(key, q); } catch (err) { ui.gifs = []; toast(err.message); }
  ui.gifBusy = false; render();
}
function viewChat() {
  return `<section class="card"><h2>League chat</h2>${chatBox(150)}</section>`;
}

// ---------- squads tab ----------
function viewSquads() {
  const st = state(), s = S();
  const order = myTid() ? [myTid(), ...teamIds().filter((t) => t !== myTid())] : teamIds();
  const totals = playerTotals(POINTS);
  const str = strength();
  return viewTrades() + order.map((t) => {
    const pids = E.squadOf(st, t).sort((a, b) => ROLE_ORDER.indexOf(BY_ID[a]?.role) - ROLE_ORDER.indexOf(BY_ID[b]?.role) || st.sold[b].p - st.sold[a].p);
    const capNow = capsFor(room.caps?.[t], '9999-12-31');
    const capToday = capsFor(room.caps?.[t], istDate(db.now()));
    const mineHere = t === myTid();
    return `<section class="card"><h2>${dot(t)}${teamName(t)}</h2>${mineHere ? teamLook() : ''}
      <p class="muted small">${pids.length}/${s.squadSize} players · ${fmt(st?.purse?.[t] ?? s.purse)} left${pids.length ? ` · #${str[t].rank} strongest squad` : ''}</p>
      ${mineHere && pids.length ? `<div class="capform"><label>Captain (${s.cX}×)<select class="keep" id="capc">${opts(pids, capNow.c)}</select></label>
        <label>Vice-captain (${s.vcX}×)<select class="keep" id="capvc">${opts(pids, capNow.vc)}</select></label><button class="btn primary" data-act="savecap">Save</button></div>
        <p class="muted small">Changes count from tomorrow.${capToday.c ? ` Today: C ${esc(BY_ID[capToday.c]?.name)}, VC ${esc(BY_ID[capToday.vc]?.name || '-')}.` : ''}</p>` : ''}
      ${mineHere && [capNow.c, capNow.vc].some((x) => x && !pids.includes(x)) ? '<p class="small bad">Your captain or vice-captain left. Pick a new one.</p>' : ''}
      ${pids.map((pid) => { const p = BY_ID[pid] || { name: pid };
        return `<div class="row"><span>${esc(p.name)}${capNow.c === pid ? ' <b class="cap">C</b>' : capNow.vc === pid ? ' <b class="cap">VC</b>' : ''}${st.sold[pid].repl ? ' <span class="muted tiny">injury replacement</span>' : Object.values(st.moves || {}).some((m) => m.pid === pid && m.to === t && m.from) ? ' <span class="muted tiny">traded in</span>' : ''} <span class="muted small">${p.team} · ${p.role}${p.overseas ? ' · OS' : ''}</span></span><span class="rv"><b>${fmt(st.sold[pid].p)}</b>${totals[pid] ? `<span class="muted small">${totals[pid].pts} pts</span>` : ''}</span></div>`; }).join('') || '<p class="muted">No players yet.</p>'}
      ${pids.length || mineHere ? `<div class="hostbar">${pids.length ? `<button class="btn small" data-act="sharesquad" data-t="${t}">Share on WhatsApp</button>` : ''}${mineHere ? '<button class="btn small" data-act="mylink">Copy login link</button>' : ''}</div>` : ''}
      ${mineHere ? '<p class="muted small">Open the login link on your other phone. Keep it private.</p>' : ''}
    </section>`;
  }).join('');
}
const opts = (pids, sel) => `<option value="">-</option>` + pids.map((p) => `<option value="${p}" ${p === sel ? 'selected' : ''}>${esc(BY_ID[p]?.name || p)}</option>`).join('');

// ---------- trades ----------
const tradesOf = () => Object.entries(state()?.trades || {}).map(([id, tr]) => ({ id, ...tr, give: tr.give || [], get: tr.get || [] })).sort((a, b) => b.at - a.at);
const names = (l) => l.map((p) => esc(BY_ID[p]?.name || p)).join(', ');
const teamNames = () => Object.fromEntries(teamIds().map((t) => [t, room.teams[t]?.name || t]));
function openTradesForMe() {
  const me = myTid();
  return me ? tradesOf().filter((tr) => tr.status === 'open' && tr.to === me).length : 0;
}
function viewTrades() {
  const st = state(), s = S(), me = myTid();
  if (!st || st.phase !== 'done' || s.trades === false) return '';
  const all = tradesOf(), open = all.filter((tr) => tr.status === 'open'), done = all.filter((tr) => tr.status === 'done');
  const line = (tr) => `${dot(tr.from)}${teamName(tr.from)} gives <b>${names(tr.give)}</b> · ${dot(tr.to)}${teamName(tr.to)} gives <b>${names(tr.get)}</b>`;
  let html = `<section class="card trades"><h2>Trades</h2>`;
  const mine = open.filter((tr) => me && (tr.from === me || tr.to === me));
  for (const tr of mine) {
    const why = E.tradeBlocker(st, s, tr, BY_ID, teamNames());
    html += `<div class="offer"><p class="small">${tr.to === me ? 'Offer for you' : 'Your offer, waiting'}</p><p>${line(tr)}</p>
      ${why ? `<p class="small bad">${esc(why)}</p>` : ''}
      <div class="inline">${tr.to === me ? `<button class="btn primary" data-act="tracc" data-id="${tr.id}" ${why ? 'disabled' : ''}>Accept</button><button class="btn" data-act="trdec" data-id="${tr.id}">Decline</button>`
        : `<button class="btn" data-act="trcan" data-id="${tr.id}">Cancel offer</button>`}</div></div>`;
  }
  if (me) {
    const others = teamIds().filter((t) => t !== me), to = others.includes(ui.trTo) ? ui.trTo : '';
    const give = (ui.trGive || []).filter((p) => st.sold?.[p]?.t === me), get = (ui.trGet || []).filter((p) => st.sold?.[p]?.t === to);
    const chips = (t, side, picked) => E.squadOf(st, t).sort((a, b) => ROLE_ORDER.indexOf(BY_ID[a]?.role) - ROLE_ORDER.indexOf(BY_ID[b]?.role))
      .map((p) => `<button class="pick ${picked.includes(p) ? 'on' : ''}" data-act="trpick" data-side="${side}" data-pid="${p}">${pill(BY_ID[p]?.role)}${esc(BY_ID[p]?.name || p)}</button>`).join('');
    html += `<details class="adv" ${to || !mine.length ? 'open' : ''}><summary>Offer a trade</summary>
      <label>Trade with<select id="trto"><option value="">Pick a team</option>${others.map((t) => `<option value="${t}" ${t === to ? 'selected' : ''}>${teamName(t)}</option>`).join('')}</select></label>
      ${to ? `<p class="label">You give</p><div class="picks">${chips(me, 'give', give)}</div>
        <p class="label">You get from ${teamName(to)}</p><div class="picks">${chips(to, 'get', get)}</div>
        ${give.length || get.length ? `<p class="small">${give.length ? names(give) : 'Nobody'} for ${get.length ? names(get) : 'nobody'}</p>` : ''}
        <button class="btn primary wide" data-act="trsend" ${give.length && get.length ? '' : 'disabled'}>Send offer</button>` : ''}</details>`;
  }
  html += done.length ? `<p class="label">Done trades</p>${done.map((tr) => `<p class="small">${line(tr)} <span class="muted">· ${new Date(tr.doneAt || tr.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span></p>`).join('')}` : (me ? '' : '<p class="muted small">No trades yet.</p>');
  return html + '</section>';
}

// ---------- leaderboard tab ----------
const topN = () => ui.topN || S().topN;
const pickBonus = (points = POINTS) => predictionBonus({ fixtures: allFixtures(), preds: room.preds, points, pts: S().predPts, now: db.now() });
let boards = { key: [], val: {} };
function board(top = false, points = POINTS) {
  const s = S();
  // Working the table out again is slow late in the season, so keep it until something in it changes.
  const key = [parts.state, parts.caps, parts.preds, parts.mine, parts.fixtures, parts.teams, parts.meta, POINTS, FIXTURES, Math.floor(db.now() / 60000), topN()];
  if (key.some((x, i) => x !== boards.key[i])) boards = { key, val: {} };
  const id = `${top}|${points === POINTS ? '' : points.matches.length}`;
  return (boards.val[id] ||= leaderboard({ teams: room.teams, sold: state()?.sold, moves: state()?.moves, caps: room.caps, points, bestN: top ? topN() : 0, cX: s.cX, vcX: s.vcX, bonus: pickBonus(points) }));
}
// Rank change since the latest match day.
function rankMoves(top) {
  const ms = POINTS.matches || [];
  if (ms.length < 2) return {};
  const lastDate = ms.reduce((a, m) => (m.date > a ? m.date : a), '');
  const prev = board(top, { ...POINTS, matches: ms.filter((m) => m.date !== lastDate) });
  return Object.fromEntries(prev.map((r) => [r.tid, r.rank]));
}
// Season dates: first and last match day, from the schedule and the scored matches.
function seasonSpan() {
  const days = [...Object.values(allFixtures()).map((f) => fixtureDate(f)), ...(POINTS.matches || []).map((m) => m.date)].filter(Boolean).sort();
  return days.length ? { start: days[0], end: days[days.length - 1] } : null;
}
function h2hNow(rows = board()) {
  const sp = seasonSpan();
  if (!sp) return null;
  return headToHead({ rows, start: sp.start, today: istDate(db.now()), upTo: weekOf(sp.end, sp.start) });
}
function awardsNow(rows = board()) {
  const sp = seasonSpan();
  return awards({ rows, sold: state()?.sold, start: sp?.start, today: istDate(db.now()), h2h: h2hNow(rows), bonus: pickBonus() });
}
const BADGE = { top: '🏆', week: '📅', mvp: '⭐', buy: '💰', flop: '🧊', cap: '©', oracle: '🔮', h2h: '🥊' };
const badgeHtml = (list) => (list || []).map((b) => `<span class="ribbon" title="${esc(b.label)}">${BADGE[b.k] || ''} ${esc(b.label)}</span>`).join('');
const pname = (pid) => esc(BY_ID[pid]?.name || pid);
const pts1 = (x) => Math.round(x * 10) / 10;
// Open sections stay open when the screen redraws.
const isOpen = (k) => (ui.open?.[k] ? 'open' : '');

function viewBoard() {
  const v = ui.bv || 'table';
  const seg = `<div class="seg"><button class="${v === 'table' ? 'on' : ''}" data-act="bv" data-v="table">Table</button><button class="${v === 'h2h' ? 'on' : ''}" data-act="bv" data-v="h2h">Head to head</button><button class="${v === 'awards' ? 'on' : ''}" data-act="bv" data-v="awards">Awards</button></div>`;
  return seg + (v === 'h2h' ? viewH2H() : v === 'awards' ? viewAwards() : viewTable());
}
function viewTable() {
  const top = ui.lb === 'top', rows = board(top), N = topN();
  const n = POINTS.matches?.length || 0, prev = rankMoves(top);
  const bd = n ? badges(awardsNow(top ? board() : rows), top ? board() : rows) : {};
  const move = (r) => { const p = prev[r.tid]; if (!p || p === r.rank) return ''; return p > r.rank ? `<span class="up">▲${p - r.rank}</span>` : `<span class="down">▼${r.rank - p}</span>`; };
  return `<section class="card"><h2>Leaderboard</h2>
    <div class="seg"><button class="${top ? '' : 'on'}" data-act="lb" data-m="all">All players</button><button class="${top ? 'on' : ''}" data-act="lb" data-m="top">Top ${N} per match</button></div>
    ${top ? `<div class="inline topn"><label>Count each team's top<input class="keep" id="topn" type="number" min="1" max="40" inputmode="numeric" value="${N}"></label><span class="muted small">per match</span></div>` : ''}
    <p class="muted small">${n ? `${n} match${n === 1 ? '' : 'es'} scored · updated ${POINTS.updatedAt ? new Date(POINTS.updatedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '-'}` : 'Points start with the first IPL 2027 match.'}</p>
    ${rows.map((r) => `<details class="lb ${r.tid === myTid() ? 'me' : ''}" ${isOpen('lb' + r.tid)} data-k="lb${r.tid}"><summary><span class="rank">${r.rank}</span><span class="grow">${dot(r.tid)}${teamName(r.tid)} ${move(r)}${bd[r.tid] ? `<span class="badges">${bd[r.tid].map((b) => `<i title="${esc(b.label)}">${BADGE[b.k]}</i>`).join('')}</span>` : ''}</span><b data-count="${r.total}">${r.total}</b></summary>
      ${ui.open?.['lb' + r.tid] ? teamBreakdown(r, top, N) : ''}
    </details>`).join('')}</section>`;
}
// How a team's total was made: players, captain extra, picks; then by player and by match.
function teamBreakdown(r, top, N) {
  if (!r.perMatch.length && !r.bonus) return '<p class="muted small">No points yet.</p>';
  const st = state() || {}, s = S();
  const tag = (pid) => {
    const now = st.sold?.[pid];
    const t = [];
    if (now && now.t !== r.tid) t.push(now.t === '_out' ? 'swapped out injured' : `traded to ${teamName(now.t)}`);
    if (now?.t === r.tid && now.repl) t.push('injury replacement');
    else if (Object.values(st.moves || {}).some((m) => m.pid === pid && m.to === r.tid && m.from)) t.push('traded in');
    return t.length ? ` <span class="muted tiny">${t.join(', ')}</span>` : '';
  };
  const players = Object.entries(r.detail).sort((a, b) => b[1].pts - a[1].pts);
  const capLine = (d) => [d.c ? `C ×${d.c}` : '', d.vc ? `VC ×${d.vc}` : ''].filter(Boolean).join(' · ');
  return `<div class="bd">
      <div class="row small"><span>Players' own points</span><b>${r.base}</b></div>
      <div class="row small"><span>Captain ${s.cX}× and vice-captain ${s.vcX}× extra</span><b>+${r.extra}</b></div>
      ${s.predPts > 0 || r.bonus ? `<div class="row small"><span>Right match picks</span><b>+${r.bonus}</b></div>` : ''}
      <div class="row small sum"><span>Total</span><b>${r.total}</b></div></div>
    ${top ? `` : ''}
    <p class="label">By player</p>
    ${players.map(([pid, d]) => `<div class="row small"><span>${pname(pid)}${tag(pid)}<span class="muted tiny"> · ${d.m} match${d.m === 1 ? '' : 'es'}${capLine(d) ? ' · ' + capLine(d) : ''}</span></span><span><b>${d.pts}</b>${d.extra ? ` <span class="muted tiny">${d.base} + ${d.extra}</span>` : ''}</span></div>`).join('')}
    <p class="label">By match</p>
    ${r.perMatch.slice().reverse().map((m) => `<details class="mx" ${isOpen(`m${r.tid}${m.id}`)} data-k="m${r.tid}${esc(m.id)}"><summary class="row small"><span>${matchTitle(m.id)}</span><span><b>${m.pts}</b> <span class="muted">· top ${pname(m.top.pid)} ${m.top.pts}</span></span></summary>
      <p class="muted tiny">Captain ${m.cap?.c ? pname(m.cap.c) : 'none'} · vice-captain ${m.cap?.vc ? pname(m.cap.vc) : 'none'}</p>
      ${m.scores.map((sc) => `<div class="row tiny"><span>${pname(sc.pid)}${sc.x !== 1 ? ` <b class="cap">${sc.pid === m.cap?.c ? 'C' : 'VC'}</b>` : ''}</span><span>${sc.x !== 1 ? `${sc.base} × ${sc.x} = ` : ''}<b>${pts1(sc.pts)}</b></span></div>`).join('')}</details>`).join('')}`;
}
const dayName = (d) => { const [, m, x] = d.split('-').map(Number); return `${x} ${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[m - 1]}`; };
function viewH2H() {
  const rows = board(), h = h2hNow(rows), ids = teamIds();
  const intro = '<p class="muted small">Weekly points, one opponent a week. Just for fun.</p>';
  if (!h || ids.length < 2) return `<section class="card"><h2>Head to head</h2>${intro}<p class="muted">Starts with the IPL 2027 schedule.</p></section>`;
  const cur = h.weeks[h.weeks.length - 1];
  const game = (g, wk) => g.b
    ? `<div class="h2h ${g.win ? 'done' : ''}"><div class="row ${g.win === g.a ? 'won' : ''}"><span>${dot(g.a)}${teamName(g.a)}</span><b>${g.pa}</b></div><div class="row ${g.win === g.b ? 'won' : ''}"><span>${dot(g.b)}${teamName(g.b)}</span><b>${g.pb}</b></div></div>${g.win === 'draw' ? '<p class="muted tiny center">Draw</p>' : ''}`
    : `<p class="muted small">${dot(g.a)}${teamName(g.a)} sits out week ${wk.n}.</p>`;
  const range = (w) => `${dayName(w.from)} to ${dayName(w.to)}`;
  const anyDone = h.weeks.some((w) => w.done);
  return `<section class="card"><h2>Week ${cur.n}${cur.done ? '' : ' <span class="livedot">Live</span>'}</h2><p class="muted small">${range(cur)}</p>${cur.games.map((g) => game(g, cur)).join('')}</section>
    <section class="card"><h2>Head-to-head table</h2>${intro}
      ${anyDone ? `<div class="row tiny muted"><span>Team</span><span>W · D · L · points</span></div>${h.table.map((t, i) => `<div class="row ${t.tid === myTid() ? 'me' : ''}"><span>${i + 1}. ${dot(t.tid)}${teamName(t.tid)}</span><span><b>${t.w}</b> · ${t.d} · ${t.l} <span class="muted small">· ${t.pf}</span></span></div>`).join('')}` : '<p class="muted small">The table fills in when week 1 ends.</p>'}</section>
    ${h.weeks.length > 1 ? `<section class="card"><h2>Earlier weeks</h2>${h.weeks.slice(0, -1).reverse().map((w) => `<details class="mx" ${isOpen('w' + w.n)} data-k="w${w.n}"><summary class="row small"><span>Week ${w.n}</span><span class="muted">${range(w)}</span></summary>${w.games.map((g) => game(g, w)).join('')}</details>`).join('')}</section>` : ''}`;
}
function viewAwards() {
  const rows = board(), aw = awardsNow(rows);
  if (!aw.mvp && !rows.some((r) => r.total)) return `<section class="card"><h2>Awards</h2><p class="muted">Awards start with the first IPL 2027 match.</p></section>`;
  const final = (POINTS.matches || []).some((m) => /final/i.test(String(m.no || '')) && !/qualif|semi/i.test(String(m.no || '')));
  const cr = (pid) => fmt(state()?.sold?.[pid]?.p || 0);
  const line = (icon, title, body) => (body ? `<div class="award"><span class="ai">${icon}</span><div><p class="label">${title}</p><p>${body}</p></div></div>` : '');
  const by = (tid) => `<span class="muted small">${dot(tid)}${teamName(tid)}</span>`;
  const bd = badges(aw, rows);
  const lead = rows[0];
  return `${aw.week ? `<section class="card"><h2>Week ${aw.week.n}${aw.week.done ? '' : ' so far'}</h2>
      ${line('📅', 'Team of the week', `${dot(aw.week.team.tid)}${teamName(aw.week.team.tid)} with ${aw.week.team.pts} points`)}
      ${line('⭐', 'MVP of the week', aw.week.mvp ? `${pname(aw.week.mvp.pid)} with ${aw.week.mvp.base} points ${by(aw.week.mvp.tid)}` : '')}</section>` : ''}
    <section class="card"><h2>${final ? 'Season recap' : 'Season so far'}</h2>
      ${line('🏆', final ? 'Champions' : 'Leading', lead?.total ? `${dot(lead.tid)}${teamName(lead.tid)} with ${lead.total} points${rows[1] ? `, ${pts1(lead.total - rows[1].total)} ahead of ${teamName(rows[1].tid)}` : ''}` : '')}
      ${line('⭐', 'Season MVP', aw.mvp ? `${pname(aw.mvp.pid)}, ${aw.mvp.base} points ${by(aw.mvp.tid)}` : '')}
      ${line('💰', 'Best buy', aw.bestBuy ? `${pname(aw.bestBuy.pid)}: ${aw.bestBuy.base} points for ${cr(aw.bestBuy.pid)} ${by(aw.bestBuy.tid)}` : '')}
      ${line('🧊', 'Worst buy', aw.worstBuy ? `${pname(aw.worstBuy.pid)}: ${aw.worstBuy.base} points for ${cr(aw.worstBuy.pid)} ${by(aw.worstBuy.tid)}` : '<span class="muted small">Shows up after 3 matches.</span>')}
      ${line('©', "Captain's call", aw.captain ? `${dot(aw.captain.tid)}${teamName(aw.captain.tid)}, +${aw.captain.extra} from captain and vice-captain` : '')}
      ${line('🔮', 'Best at picks', aw.oracle ? `${dot(aw.oracle.tid)}${teamName(aw.oracle.tid)}, ${aw.oracle.pts} pick points` : '')}
      ${line('🥊', 'Head-to-head leader', aw.h2h ? `${dot(aw.h2h.tid)}${teamName(aw.h2h.tid)}, ${aw.h2h.w} win${aw.h2h.w === 1 ? '' : 's'}` : '')}
      ${line('🔥', 'Biggest team match', aw.bestTeamGame ? `${dot(aw.bestTeamGame.tid)}${teamName(aw.bestTeamGame.tid)}, ${aw.bestTeamGame.pts} in ${matchTitle(aw.bestTeamGame.id)}` : '')}
      ${line('🏏', 'Best single game', aw.bestPlayerGame ? `${pname(aw.bestPlayerGame.pid)}, ${aw.bestPlayerGame.base} in ${matchTitle(aw.bestPlayerGame.id)} ${by(aw.bestPlayerGame.tid)}` : '')}</section>
    <section class="card"><h2>Badges</h2>${teamIds().map((t) => `<div class="row"><span>${dot(t)}${teamName(t)}</span><span class="badges wide">${badgeHtml(bd[t]) || '<span class="muted small">none yet</span>'}</span></div>`).join('')}</section>`;
}
function matchTitle(id) {
  const m = POINTS.matches.find((x) => x.id === id);
  return m ? `${m.no ? `${/^\d+$/.test(String(m.no)) ? 'M' + m.no : esc(m.no)} · ` : ''}${m.teams.join(' v ')} · ${dayName(m.date)}` : id;
}

// ---------- predict tab ----------
// Fixtures from data/fixtures.json plus matches the host added in this league.
function allFixtures() {
  const out = { ...FIXTURES };
  for (const [id, f] of Object.entries(room?.fixtures || {})) if (f?.date && f.a && f.b) out[id] = { ...f, id, mine: !FIXTURES[id] };
  return out;
}
function openPicks() {
  const t = myTid(), now = db.now();
  if (!t || !(S().predPts > 0)) return 0;
  return Object.values(allFixtures()).filter((f) => now < fixtureStart(f) && fixtureStart(f) - now < 36 * 3600 * 1000 && !room.preds?.[f.id]?.[t]).length;
}
const fxWhen = (f) => new Date(fixtureStart(f)).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
function viewPredict() {
  const s = S(), now = db.now(), me = myTid(), ids = teamIds();
  const fx = Object.values(allFixtures()).sort((a, b) => fixtureStart(a) - fixtureStart(b) || a.id.localeCompare(b.id));
  const open = fx.filter((f) => now < fixtureStart(f));
  const locked = fx.filter((f) => now >= fixtureStart(f) && !revealed(f, now));
  const done = fx.filter((f) => revealed(f, now)).reverse();
  const bonus = predictionBonus({ fixtures: allFixtures(), preds: room.preds, points: POINTS, pts: s.predPts, now });
  const picks = (f) => room.preds?.[f.id] || {};
  const del = (f) => (isHost() && f.mine ? `<button class="chip" data-act="fxdel" data-f="${esc(f.id)}">Remove</button>` : '');
  const head = (f) => `<div class="row"><span><b>${esc(f.a)} v ${esc(f.b)}</b> <span class="muted small">${fxWhen(f)}</span></span>${del(f)}</div>`;
  const openCard = (f) => {
    const mine = picks(f)[me]?.w;
    return `<div class="fx">${head(f)}
      ${me ? `<div class="inline">${[f.a, f.b].map((w) => `<button class="pick ${mine === w ? 'on' : ''}" data-act="pred" data-f="${esc(f.id)}" data-w="${esc(w)}">${esc(w)}</button>`).join('')}</div>` : ''}
      </div>`;
  };
  const lockedCard = (f) => `<div class="fx">${head(f)}<p class="muted small">${me ? `Your pick: <b>${esc(picks(f)[me]?.w || 'none')}</b>` : 'Locked'}</p></div>`;
  const doneCard = (f) => {
    const m = resultFor(f, POINTS), w = m && (m.winner === f.a || m.winner === f.b) ? m.winner : null;
    const res = w ? `${esc(w)} won` : m ? 'No result' : 'Waiting for the scorecard';
    return `<div class="fx">${head(f)}<p class="small">${res}</p>
      ${ids.map((t) => { const p = picks(f)[t]?.w; return `<div class="row small"><span>${dot(t)}${teamName(t)}</span><span>${p ? esc(p) : '<span class="muted">no pick</span>'}${w && p === w ? ` <b class="up">+${s.predPts}</b>` : ''}</span></div>`; }).join('')}</div>`;
  };
  const teams = Object.keys(IPL_TEAMS);
  const addForm = isHost() ? `<details class="adv"><summary>Add a match</summary>
      <form id="fxform" class="grid2">
        <label>Date<input class="keep" id="fxdate" name="date" type="date" required></label>
        <label>Start (IST)<input class="keep" id="fxtime" name="time" type="time" value="19:30" required></label>
        <label>Team<select class="keep" id="fxa" name="a">${teams.map((t) => `<option>${t}</option>`).join('')}</select></label>
        <label>Against<select class="keep" id="fxb" name="b">${teams.map((t, i) => `<option ${i === 1 ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <button class="btn primary">Add match</button></form></details>` : '';
  const sec = (title, list, card, empty) => `<section class="card"><h2>${title}</h2>${list.length ? list.map(card).join('') : `<p class="muted">${empty}</p>`}</section>`;
  const table = done.length ? `<section class="card"><h2>Pick points so far</h2>${ids.slice().sort((a, b) => (bonus[b] || 0) - (bonus[a] || 0)).map((t) => `<div class="row"><span>${dot(t)}${teamName(t)}</span><b>${bonus[t] || 0}</b></div>`).join('')}</section>` : '';
  return `<section class="card"><h2>Match predictions</h2>
      <p class="muted small">A right pick is worth ${s.predPts} points. Picks stay hidden until the next day.</p>${addForm}</section>
    ${sec('Coming up', open.slice(0, 12), openCard, fx.length ? 'No matches left to pick.' : 'No matches yet.')}
    ${locked.length ? sec('Results tomorrow', locked, lockedCard, '') : ''}
    ${table}
    ${done.length ? sec('Revealed', done.slice(0, 20), doneCard, '') : ''}`;
}

// ---------- market tab (mid-season injury replacements) ----------
const marketOn = () => phase() === 'done' && S().injuries !== false;
const marketIds = () => { const sold = state()?.sold || {}; return poolIds().filter((p) => !sold[p]); };
let priceCache = { key: '', val: {} };
function prices() {
  const ids = marketIds(), key = `${POINTS.updatedAt}|${POINTS.matches?.length}|${ids.length}|${ids[0]}|${ids[ids.length - 1]}`;
  if (priceCache.key !== key) priceCache = { key, val: marketPrices({ pids: ids, players: BY_ID, points: POINTS }) };
  return priceCache.val;
}
const injReqs = () => Object.entries(state()?.injuries || {}).map(([id, r]) => ({ id, ...r })).sort((a, b) => b.at - a.at);
function openReqsForMe() {
  if (!marketOn()) return 0;
  const open = injReqs().filter((r) => r.status === 'open');
  return isHost() ? open.length : 0;
}
function seasonPts(tid) { return board().find((r) => r.tid === tid)?.players || {}; }
function topOf(tid) { return E.topPlayers(state(), tid, S().topN, seasonPts(tid)); }
// A player whose IPL team has played a match that isn't scored yet: his price is out of date.
function unscored(pid, now = db.now()) {
  const team = BY_ID[pid]?.team;
  return Object.values(allFixtures()).some((f) => (f.a === team || f.b === team) && fixtureStart(f) < now && !resultFor(f, POINTS));
}
function replWhy(r) {
  if (unscored(r.in)) return `${BY_ID[r.in]?.name || r.in}'s last match isn't scored yet, so his price is out of date. Try again once it is.`;
  const pr = prices()[r.in]?.price;
  return E.replaceBlocker(state(), S(), r, pr ?? Infinity, BY_ID, marketIds(), topOf(r.tid));
}
const arrow = (o) => (o.price > o.prev ? `<span class="up">▲${fmt(o.price - o.prev)}</span>` : o.price < o.prev ? `<span class="down">▼${fmt(o.prev - o.price)}</span>` : '');
function viewMarket() {
  const st = state(), s = S(), me = myTid(), pr = prices(), ids = marketIds();
  const reqs = injReqs(), open = reqs.filter((r) => r.status === 'open');
  const nm = (p) => esc(BY_ID[p]?.name || p);
  let form = '';
  if (me) {
    const top = topOf(me), squad = E.squadOf(st, me);
    const outs = s.injTopOnly !== false ? top : squad;
    const out = outs.includes(ui.injOut) ? ui.injOut : '';
    const budget = out ? (st.purse?.[me] ?? s.purse) + (st.sold[out].p || 0) : 0;
    const waiting = out ? ids.filter((p) => unscored(p)).length : 0;
    const choices = out ? ids.filter((p) => pr[p] && pr[p].price <= budget && !unscored(p) && !E.replaceBlocker(st, s, { tid: me, out, in: p }, pr[p].price, BY_ID, ids, top)).sort((a, b) => pr[b].price - pr[a].price) : [];
    const inn = choices.includes(ui.injIn) ? ui.injIn : '';
    form = `<details class="adv" ${ui.injOpen ? 'open' : ''} id="injbox"><summary>Replace an injured player</summary>
      <label>Injured or ruled out<select class="keep" id="injout"><option value="">Pick a player</option>${outs.map((p) => `<option value="${p}" ${p === out ? 'selected' : ''}>${nm(p)} · paid ${fmt(st.sold[p].p)}</option>`).join('')}</select></label>
      ${s.injTopOnly !== false && !out ? `<p class="muted small">Only your top ${s.topN} can be replaced.</p>` : ''}
      ${out ? `<p class="small">You can spend <b>${fmt(budget)}</b>.</p>
        <label>Replacement<select class="keep" id="injin"><option value="">Pick one (${choices.length} you can afford)</option>${choices.map((p) => `<option value="${p}" ${p === inn ? 'selected' : ''}>${nm(p)} · ${BY_ID[p]?.role} · ${fmt(pr[p].price)}</option>`).join('')}</select></label>
        <label>What happened (optional)<input class="keep" id="injnote" maxlength="80" placeholder="e.g. ruled out with a hamstring injury"></label>
        <button class="btn primary wide" data-act="injreq" ${inn ? '' : 'disabled'}>Ask the host to approve</button>` : ''}
      ${waiting ? `<p class="muted small">${waiting} players are hidden until their last match is scored.</p>` : ''}</details>`;
  }
  const reqCard = (r) => {
    const why = r.status === 'open' ? replWhy(r) : null, now = pr[r.in]?.price;
    return `<div class="offer ${why ? 'bad' : ''}"><p>${dot(r.tid)}${teamName(r.tid)}: <b>${nm(r.out)}</b> out, <b>${nm(r.in)}</b> in${r.status === 'done' ? ` for ${fmt(r.price)}` : now != null ? ` at ${fmt(now)} now` : ''}</p>
      ${r.note ? `<p class="muted small">${esc(r.note)}</p>` : ''}
      ${r.status === 'open' ? `${why ? `<p class="small bad">${esc(why)}</p>` : ''}<div class="inline">
        ${isHost() ? `<button class="btn primary" data-act="injapp" data-id="${r.id}" ${why ? 'disabled' : ''}>Approve</button><button class="btn" data-act="injdec" data-id="${r.id}">Decline</button>` : ''}
        ${r.tid === me ? `<button class="btn" data-act="injcan" data-id="${r.id}">Cancel</button>` : ''}
        ${!isHost() && r.tid !== me ? '<span class="muted small">Waiting for the host</span>' : ''}</div>`
        : `<p class="muted small">${{ done: 'Approved', declined: 'Declined by the host', cancelled: 'Cancelled' }[r.status] || r.status}</p>`}</div>`;
  };
  const q = (ui.mq || '').toLowerCase(), role = ui.mrole || '';
  const list = ids.filter((p) => pr[p] && (!q || BY_ID[p]?.name.toLowerCase().includes(q)) && (!role || BY_ID[p]?.role === role)).sort((a, b) => pr[b].price - pr[a].price || BY_ID[a].name.localeCompare(BY_ID[b].name));
  return `<section class="card"><h2>Market</h2>
      <p class="muted small">Prices move after every match.</p>
      ${form}</section>
    ${open.length ? `<section class="card"><h2>Waiting for the host</h2>${open.map(reqCard).join('')}</section>` : ''}
    <section class="card"><h2>Prices</h2>
      <div class="filters"><input id="mq" placeholder="Search" value="${esc(ui.mq || '')}">
      <select id="mrole"><option value="">All roles</option>${ROLE_ORDER.map((r) => `<option value="${r}" ${r === role ? 'selected' : ''}>${ROLE_NAME[r]}</option>`).join('')}</select></div>
      <p class="muted small">${list.length} players</p>
      ${list.slice(0, 80).map((p) => { const o = pr[p], b = BY_ID[p];
        return `<div class="row"><span>${esc(b.name)} ${pill(b.role)} <span class="muted small sub">${b.team}${b.overseas ? ' · OS' : ''} · form ${o.rating}${o.played ? ` · ${o.played} played` : ''}</span></span><span class="rv"><b>${fmt(o.price)}</b>${arrow(o)}</span></div>`; }).join('')}
      ${list.length > 80 ? '<p class="muted small">Search to see the rest.</p>' : ''}</section>
    ${reqs.some((r) => r.status !== 'open') ? `<section class="card"><h2>Past requests</h2>${reqs.filter((r) => r.status !== 'open').slice(0, 20).map(reqCard).join('')}</section>` : ''}`;
}

// ---------- matches tab ----------
function matchBody(m) {
  const rows = board();
  const owner = Object.fromEntries(Object.entries(state()?.sold || {}).filter(([, s]) => room.teams?.[s.t]).map(([p, s]) => [p, s.t]));
  return `<table class="tbl small"><tr><th>Team</th><th>Pts</th></tr>${rows.map((r) => { const pm = r.perMatch.find((x) => x.id === m.id); return `<tr><td>${dot(r.tid)}${teamName(r.tid)}</td><td>${pm ? pm.pts : 0}</td></tr>`; }).join('')}</table>
    <table class="tbl small"><tr><th>Player</th><th>Owner</th><th>Pts</th></tr>${Object.entries(m.players).sort((a, b) => b[1].pts - a[1].pts).map(([pid, p]) => `<tr title="${esc(breakdown(p))}"><td>${esc(BY_ID[pid]?.name || pid)}<div class="muted tiny">${esc(breakdown(p))}</div></td><td>${owner[pid] ? dot(owner[pid]) + teamName(owner[pid]) : '<span class="muted">-</span>'}</td><td>${p.pts}</td></tr>`).join('')}</table>`;
}
function viewMatches() {
  const ms = (POINTS.matches || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
  if (!ms.length) return `<section class="card"><h2>Matches</h2><p class="muted">No IPL 2027 matches scored yet.</p></section>`;
  return ms.map((m) => `<section class="card"><details data-k="mt${esc(m.id)}" ${isOpen('mt' + m.id)}><summary><b>${matchTitle(m.id)}</b>${m.winner ? ` <span class="muted small">· ${m.winner} won</span>` : ''}</summary>${ui.open?.['mt' + m.id] ? matchBody(m) : ''}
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
  const st = state(), stars = myStars(), totals = playerTotals(POINTS);
  const openP = ui.openP;
  const q = (ui.q || '').toLowerCase(), f = ui.f || 'all', team = ui.team || '', pset = ui.pset ?? '';
  const canEdit = isHost() && phase() === 'lobby';
  const list = PLAYERS.filter((p) => {
    if (q && !p.name.toLowerCase().includes(q)) return false;
    if (team && p.team !== team) return false;
    const sold = st?.sold?.[p.id];
    if (f === 'star' && !stars[p.id]) return false;
    if (f === 'open' && (sold || room.removed?.[p.id])) return false;
    if (pset !== '' && String(p.set) !== pset) return false;
    if (f === 'sold' && !sold) return false;
    if (f === 'unsold' && !st?.unsold?.[p.id]) return false;
    return true;
  });
  const by = ui.psort || 'base', worth = (p) => fair(p.id) ?? -1, form = { up: 3, steady: 2, down: 1, few: 0, new: -1 };
  const val = { base: (p) => p.base, fair: worth, avg: (p) => { const i = info(p.id); return i?.avg == null ? -1 : i.m < 5 ? i.avg / 1000 : i.avg; },   // under 5 games: below everyone with a real sample
    form: (p) => form[info(p.id)?.form] * 1e4 + (info(p.id)?.avg || 0) }[by];
  if (by === 'name') list.sort((a, b) => a.name.localeCompare(b.name)); else list.sort((a, b) => val(b) - val(a) || a.name.localeCompare(b.name));
  return `<section class="card"><h2>Players</h2>
    <div class="filters"><input id="pq" placeholder="Search" value="${esc(ui.q || '')}">
    <select id="pteam"><option value="">All teams</option>${Object.keys(IPL_TEAMS).map((t) => `<option ${t === team ? 'selected' : ''}>${t}</option>`).join('')}</select>
    ${SETS.length ? `<select id="pset"><option value="">All sets</option>${SETS.map((n, i) => `<option value="${i}" ${String(i) === pset ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>` : ''}
    <select id="pf">${[['all', 'All'], ['open', 'Not sold'], ['sold', 'Sold'], ['unsold', 'Unsold'], ['star', '⭐ My list']].map(([k, l]) => `<option value="${k}" ${k === f ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <select id="psort" aria-label="Sort by">${[['base', 'Base price'], ['fair', 'Fair price'], ['avg', 'Avg points'], ['form', 'Form'], ['name', 'Name']].map(([k, l]) => `<option value="${k}" ${k === by ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <p class="muted small">${list.length} players. Tap a name for his analysis.</p>
    ${list.map((p) => { const sold = st?.sold?.[p.id], out = room.removed?.[p.id];
      const i = info(p.id), f = !sold ? fair(p.id) : null;
      return `<div class="prow ${out ? 'out' : ''}" data-key="p-${p.id}"><button class="star ${stars[p.id] ? 'on' : ''}" data-act="star" data-pid="${p.id}" aria-label="My list">${stars[p.id] ? '★' : '☆'}</button>
        <button class="pn" data-act="pinfo" data-pid="${p.id}" aria-expanded="${openP === p.id}"><span>${pill(p.role)}${esc(p.name)}</span><span class="muted small">${p.team}${p.overseas ? ' · OS' : ''} · base ${fmt(p.base)}${i?.avg != null ? ` · avg ${Math.round(i.avg)}` : ''}</span></button>
        <span class="pv small">${sold?.t === E.OUT ? '<span class="muted">Injured, out</span>' : sold ? `<span class="one">${dot(sold.t)}<b>${fmt(sold.p)}</b></span>` : st?.unsold?.[p.id] && phase() !== 'nominate' ? '<span class="muted">Unsold</span>' : f != null && phase() !== 'done' ? `<b>${fmt(f)}</b><span class="muted">fair</span>` : ''}${totals[p.id] ? `<span class="muted">${totals[p.id].pts} pts</span>` : ''}</span>
        ${canEdit ? `<button class="chip" data-act="remove" data-pid="${p.id}">${out ? 'Add' : 'Remove'}</button>` : ''}${openP === p.id ? `<div class="pi">${statsPanel(p.id)}</div>` : ''}</div>`; }).join('')}
  </section>`;
}

// ---------- rules tab ----------
function rulesList(s) {
  const mins = E.ROLES.filter((r) => s.minRole[r]).map((r) => `${s.minRole[r]} ${ROLE_NAME[r].toLowerCase()}${s.minRole[r] > 1 ? 's' : ''}`);
  const li = (k, t) => `<li><b>${k}:</b> ${t}</li>`;
  return `<ul class="rules">
    ${li('Squad', `${s.squadSize} players, ${s.overseasMax ? `at most ${s.overseasMax}` : 'any number of'} overseas, purse ${fmt(s.purse)}${mins.length ? `, at least ${mins.join(', ')}` : ''}.`)}
    ${li('Bidding', s.mode === 'app' ? `each bid resets the ${s.timer}-second timer. The top bid wins when it runs out.` : 'out loud. The host records each sale.')}
    ${li('Bid steps', s.step ? `${fmt(s.step)} every time.` : '₹5 L up to ₹1 Cr, ₹10 L up to ₹2 Cr, ₹20 L up to ₹5 Cr, then ₹25 L.')}
    ${li('Order', `${{ sets: 'IPL-style sets, Marquee first', random: 'random', marquee: 'big names first', role: 'keepers, batters, all-rounders, bowlers', team: 'one IPL team at a time' }[s.order] || 'random'}.`)}
    ${s.reserve ? li('Reserve', `${fmt(s.reserve)} stays aside for every empty place in your squad.`) : li('Purse', 'you can bid all of it. With nothing left, you can\'t fill your empty places.')}
    ${li('Unsold', `nominated players come back at half price (min ${fmt(E.REAUCTION_FLOOR)}).`)}
    ${li('Fair price', 'only a guide: the money left, shared over the players left by the points each should score.')}
    ${li('Captain', `${s.cX}×, vice-captain ${s.vcX}×. Changes count from the next day.`)}
    ${s.trades !== false ? li('Trades', 'both teams must agree. Old points stay with the old team; the new team scores from the next day.') : ''}
    ${s.injuries !== false ? li('Injuries', `${s.injTopOnly !== false ? `swap an injured player from your top ${s.topN}` : 'swap an injured player'} for one from the Market, if the host approves. You can spend your purse plus what he cost. He can't come back.`) : ''}
    ${s.injuries !== false ? li('Market prices', 'follow each player\'s last two IPL seasons and his 2027 games, recent ones most. A player is locked while his last match has no scorecard yet.') : ''}
    ${s.predPts > 0 ? li('Picks', `pick a match winner before the start for ${s.predPts} points. Everything stays hidden until the next day.`) : ''}
    ${li('Just for fun', 'head to head, awards and badges add no points.')}</ul>`;
}

function viewRules() {
  const s = S();
  return `<section class="card"><h2>League rules</h2>${rulesList(s)}
    <p>League code: <button class="codechip" data-act="copylink" data-link="${esc(`${location.origin}${location.pathname}#/r/${code}`)}" title="Copy invite link">${esc(code)}</button></p>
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
// One listener for every button, so a redraw never swaps out what a finger is on. A bid uses the
// price that was showing when the finger went down, not one that changed under it.
let press = null;
function pressStart(e) {
  const el = e.target.closest?.('[data-act="bid"]');
  press = el ? { el, amt: el.dataset.amt, pid: state()?.cur?.pid, at: Date.now() } : null;
}
function onClick(e) {
  const t = e.target.closest?.('[data-tab]');
  if (t) { tab = t.dataset.tab; ui.more = false; render(); window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' }); return; }
  const el = e.target.closest?.('[data-act]');
  if (!el || el.disabled) return;
  e.preventDefault();
  let d = { ...el.dataset };
  if (d.act === 'bid') {
    const p = press; press = null;
    if (p && p.el === el && Date.now() - p.at < 3000) {
      if (p.pid !== state()?.cur?.pid) return toast('Too late, that player has gone');
      d = { ...d, amt: p.amt };
    }
  }
  act(d.act, d).catch((err) => toast(writeError(err)));
}
function bindActions() {
  const sf = document.getElementById('setform');
  if (sf) sf.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const ns = readSettings(sf), pool = poolIds().length, n = teamIds().length, fit = E.fitSquad(ns.squadSize, n, pool);
      await db.set(`rooms/${code}/meta/settings`, ns);
      toast(fit < ns.squadSize ? `Saved. With ${n} teams, squads will be ${fit} players each` : 'Settings saved');
    } catch (err) { toast(writeError(err)); }
  };
  const ts = document.getElementById('tset');
  if (ts) ts.onchange = () => setTimer(ts);
  const tn = document.getElementById('topn');
  if (tn) tn.oninput = () => { const v = Math.round(Number(tn.value)); if (v >= 1 && v <= 40) { ui.topN = v; render(); } };
  const cf = document.getElementById('chatform');
  const gk = document.getElementById('gifkeyform');
  if (gk) gk.onsubmit = async (e) => {
    e.preventDefault();
    const k = document.getElementById('gifkey').value.trim();
    if (!GIF_KEY_RE.test(k)) return toast('That doesn\'t look like a GIPHY key: letters and numbers only');
    try { await searchGifs(k, 'cricket'); } catch (err) { return toast(err.message); }
    try { await db.set(`rooms/${code}/meta/gif`, k); const ki = document.getElementById('gifkey'); if (ki) ki.value = ''; ui.gifs = null; toast('GIFs are on'); loadGifs('', k); } catch (err) { toast(writeError(err)); }
  };
  const gq = document.getElementById('gifform');
  if (gq) gq.onsubmit = (e) => { e.preventDefault(); loadGifs(document.getElementById('gifq').value); };
  if (cf) cf.onsubmit = (e) => { e.preventDefault(); sendChat(document.getElementById('chatin').value).catch((err) => toast(err.message)); };
  const cb = document.getElementById('cbid');
  if (cb) cb.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); act('cbid', {}).catch((err) => toast(err.message)); } };
  const jh = document.getElementById('joinhere');
  if (jh) jh.onsubmit = (e) => { e.preventDefault(); joinRoom(code, new FormData(jh).get('team').trim()); };
  const pq = document.getElementById('pq');
  if (pq) pq.oninput = () => { ui.q = pq.value; render(); };
  const pt = document.getElementById('pteam');
  if (pt) pt.onchange = () => { ui.team = pt.value; render(); };
  const trto = document.getElementById('trto');
  if (trto) trto.onchange = () => { ui.trTo = trto.value; ui.trGet = []; render(); };
  const pso = document.getElementById('psort');
  if (pso) pso.onchange = () => { ui.psort = pso.value; render(); };
  const pss = document.getElementById('pset');
  if (pss) pss.onchange = () => { ui.pset = pss.value; render(); };
  const io = document.getElementById('injout');
  if (io) io.onchange = () => { ui.injOut = io.value; ui.injIn = ''; ui.injOpen = true; render(); };
  const ii = document.getElementById('injin');
  if (ii) ii.onchange = () => { ui.injIn = ii.value; ui.injOpen = true; render(); };
  const ib = document.getElementById('injbox');
  if (ib) ib.ontoggle = () => { ui.injOpen = ib.open; };
  const mq = document.getElementById('mq');
  if (mq) mq.oninput = () => { ui.mq = mq.value; render(); };
  const mr = document.getElementById('mrole');
  if (mr) mr.onchange = () => { ui.mrole = mr.value; render(); };
  const fxf = document.getElementById('fxform');
  if (fxf) fxf.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(fxf), date = f.get('date'), time = f.get('time') || '19:30', a = f.get('a'), b = f.get('b');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return toast('Pick a date');
    if (a === b) return toast('Pick two different teams');
    const id = `${date}-${a}-${b}`.replace(/[^A-Za-z0-9-]/g, '');
    if (Object.values(allFixtures()).some((x) => x.date === date && [x.a, x.b].sort().join() === [a, b].sort().join())) return toast('That match is already in');
    if (fixtureStart({ date, time }) <= db.now()) return toast('That match has already started');
    const start = fixtureStart({ date, time });
    try { await db.set(`rooms/${code}/fixtures/${id}`, { date, time, a, b, start, rev: revealAt({ date }) }); toast('Match added'); } catch (err) { toast(writeError(err)); }
  };
  const pf = document.getElementById('pf');
  if (pf) pf.onchange = () => { ui.f = pf.value; render(); };
}

// A re-auction is only for before the season: not once points, trades or injury swaps exist.
const canReopen = (st) => !!Object.keys(st?.unsold || {}).length && !st?.moves && !st?.injuries && !st?.trades && !(POINTS.matches || []).length;

const tx = (fn) => db.transaction(`rooms/${code}/state`, fn);
// A change to the auction state. The host's phone may rewrite the whole state; anyone else
// writes only the entries that change, and the database rules check each one.
async function change(fn) {
  if (isHost()) return tx(fn);
  const before = state();
  if (!before) return { committed: false };
  const after = fn(structuredClone(before));
  if (after === undefined) return { committed: false };
  try { await db.apply(`rooms/${code}/state`, before, after); return { committed: true, value: after }; }
  catch (err) { return { committed: false, error: err }; }
}
// A bid only touches the player on the block, and names that player, so a bid that arrives
// after the lot closed can't land on the next one.
let sending = null, trips = [];
async function placeBid(amt) {
  const s = S(), pid = state()?.cur?.pid, me = myTid();
  if (sending === `${pid}:${amt}`) return false; // the same tap twice
  if (offline()) { toast('No connection. Your bid was not sent.'); return false; }
  const why = E.bidBlocker(state(), s, me, amt, BY_ID, db.now());
  if (why) { toast(why); return false; }
  // How long this phone's messages take to get there and back (best of the last few), so a slow
  // phone's bid is still in time by the server's clock and gives everyone the full timer.
  const send = async () => {
    const t0 = Date.now();
    try { return await db.transaction(`rooms/${code}/state/cur`, (c) => (c == null ? c : E.bidCur(c, S(), me, amt, db.now(), pid, lag()))); }
    catch { return { committed: false, refused: true }; }
    finally { trips = [...trips, Date.now() - t0].slice(-4); }
  };
  const mark = sending = `${pid}:${amt}`;
  $app.classList.add('sending');
  let r;
  try {
    r = await send();
    if (r.refused && !E.bidBlocker(state(), s, me, amt, BY_ID, db.now())) r = await send();
  } finally { if (sending === mark) { sending = null; $app.classList.remove('sending'); } }
  if (!r.committed) toast((state()?.cur?.pid !== pid ? 'Too late, that player has gone' : E.bidBlocker(state(), s, me, amt, BY_ID, db.now())) || 'Someone bid first, try again');
  return r.committed;
}
const lag = () => (trips.length && db.mode !== 'local' ? Math.min(6000, Math.min(...trips)) : 0);
// The host's phone copies the official IPL fixtures into the league, so picks can be checked
// against a start time the database knows.
let syncing = false;
async function syncFixtures() {
  if (syncing || !isHost() || !room) return;
  const now = db.now(), have = room.fixtures || {}, add = {};
  for (const [id, f] of Object.entries(FIXTURES)) {
    if (have[id] || !/^[A-Za-z0-9_-]{1,40}$/.test(id) || !/^[A-Z]{2,5}$/.test(f.a) || !/^[A-Z]{2,5}$/.test(f.b)) continue;
    const start = fixtureStart(f);
    if (!(start > now + 60000)) continue;
    add[`rooms/${code}/fixtures/${id}`] = { date: f.date, time: f.time || '19:30', a: f.a, b: f.b, start, rev: revealAt(f) };
  }
  if (!Object.keys(add).length) return;
  syncing = true;
  try { await db.update('', add); } catch { /* try next time */ } finally { syncing = false; }
}

async function act(a, d) {
  const s = S(), ids = teamIds(), now = db.now(), cur = state()?.cur;
  switch (a) {
    case 'bid': await placeBid(Number(d.amt)); break;
    case 'cbid': {
      const el = document.getElementById('cbid'), cr = Number(el?.value);
      if (!cr) return toast('Type an amount in crore, like 2.5');
      const amt = Math.round((cr * 100) / 5) * 5;
      if (await placeBid(amt)) el.value = '';
      break;
    }
    case 'start': {
      const pool = poolIds();
      const size = E.fitSquad(s.squadSize, ids.length, pool.length);
      if (size < E.MIN_SQUAD) return toast(`Too many teams: ${pool.length} players fit ${Math.floor(pool.length / E.MIN_SQUAD)} teams`);
      const roleSum = Object.values(s.minRole).reduce((x, y) => x + y, 0);
      if (roleSum > size) return toast(`Role minimums add up to ${roleSum}, more than the ${size} players each team can have. Lower them in settings.`);
      for (const r of E.ROLES) {
        const have = pool.filter((p) => BY_ID[p].role === r).length;
        if (s.minRole[r] * ids.length > have) return toast(`Only ${have} ${ROLE_NAME[r].toLowerCase()}s in the pool, not enough for ${s.minRole[r]} each. Lower the minimum in settings.`);
      }
      const bases = Object.fromEntries(pool.map((p) => [p, BY_ID[p].base]));
      // Everyone's squads shrink to what the pool can fill. The database checks bids against this.
      if (size < s.squadSize) { await db.set(`rooms/${code}/meta/settings/squadSize`, size); s.squadSize = size; }
      await tx((st) => (st && st.phase && st.phase !== 'lobby' ? undefined : E.startRound(st, s, pool, bases, ids, db.now(), Math.random, BY_ID)));
      break;
    }
    case 'lb': ui.lb = d.m; render(); break;
    case 'bv': ui.bv = d.v; render(); break;
    case 'online': {
      const o = onlineTeams(), away = ids.filter((t) => !o?.has(t)).map((t) => room.teams[t].name);
      toast(away.length ? `Away: ${away.join(', ')}` : 'Everyone is online'); break;
    }
    case 'more': ui.more = !ui.more; render(); break;
    case 'pinfo': ui.openP = ui.openP === d.pid ? null : d.pid; render(); break;
    case 'kick': if (phase() === 'lobby' && confirm(`Remove ${room.teams[d.t]?.name} from the league?`)) await db.update('', { [`rooms/${code}/teams/${d.t}`]: null, [`rooms/${code}/secret/${d.t}`]: null }); break;
    case 'sharesquad': {
      const st = state(), t = d.t, pids = E.squadOf(st, t).sort((a, b) => ROLE_ORDER.indexOf(BY_ID[a]?.role) - ROLE_ORDER.indexOf(BY_ID[b]?.role) || st.sold[b].p - st.sold[a].p);
      const cap = capsFor(room.caps?.[t], '9999-12-31');
      const lines = pids.map((p) => `${ROLE_ICON[BY_ID[p]?.role] || ''} · ${BY_ID[p]?.name || p}${cap.c === p ? ' (C)' : cap.vc === p ? ' (VC)' : ''} - ${fmt(st.sold[p].p)}`);
      const txt = `${room.teams[t].emoji || '🏏'} ${room.teams[t].name} (${room.meta.name})\n${lines.join('\n')}\nPurse left: ${fmt(st.purse?.[t] ?? s.purse)}`;
      window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank', 'noopener');
      break;
    }
    case 'chat': await sendChat(document.getElementById('chatin')?.value); break;
    case 'react': await sendChat(d.e); break;
    case 'cpanel': ui.cpanel = ui.cpanel === d.p ? null : d.p; render(); if (ui.cpanel === 'gif' && gifKey() && !ui.gifs) loadGifs(''); break;
    case 'ecat': ui.ecat = d.c; render(); break;
    case 'emo': { const el = document.getElementById('chatin'); if (el && (el.value + d.e).length <= 300) el.value += d.e; break; }
    case 'stk': if (STICKERS[d.s] && await sendMsg({ s: d.s })) { ui.cpanel = null; render(); } break;
    case 'gif': if (GIF_RE.test(d.g || '') && await sendMsg({ g: d.g })) { ui.cpanel = null; render(); } break;
    case 'gifoff': if (isHost() && confirm('Turn GIFs off for this league?')) { await db.set(`rooms/${code}/meta/gif`, null); ui.gifs = null; } break;
    case 'sound': store.set('ipl-sound', !soundOn()); if (soundOn()) sfx.bid(); render(); break;
    case 'color': if (COLOR_RE.test(d.c || '')) await db.set(`rooms/${code}/teams/${myTid()}/color`, d.c); break;
    case 'emoji': if (EMOJIS.includes(d.e)) await db.set(`rooms/${code}/teams/${myTid()}/emoji`, d.e); break;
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
    case 'nom': await change((st) => E.toggleNomination(st, d.pid, myTid())); break;
    case 'reauction': {
      const st = state();
      const pids = Object.keys(st.noms || {});
      const bases = { ...(st.bases || {}) };
      for (const p of pids) bases[p] = E.reauctionBase(bases[p] ?? BY_ID[p].base);
      await tx((x) => (x?.phase === 'nominate' ? E.startRound(x, s, pids, bases, ids, db.now(), Math.random, BY_ID) : undefined));
      break;
    }
    case 'finish': if (confirm('Finish the auction? Unsold players stay unsold.')) await tx((st) => E.finish(st)); break;
    case 'reopen': await tx((st) => (st?.phase === 'done' && canReopen(st) ? { ...st, phase: 'nominate', noms: null } : undefined)); break;
    case 'trpick': {
      const key = d.side === 'give' ? 'trGive' : 'trGet', l = ui[key] || [];
      ui[key] = l.includes(d.pid) ? l.filter((p) => p !== d.pid) : [...l, d.pid];
      render(); break;
    }
    case 'trsend': {
      const tr = { from: myTid(), to: ui.trTo, give: ui.trGive || [], get: ui.trGet || [], at: now, status: 'open' };
      const why = E.tradeBlocker(state(), s, tr, BY_ID, teamNames());
      if (why) return toast(why);
      await db.set(`rooms/${code}/state/trades/${now}-${Math.random().toString(36).slice(2, 6)}`, tr);
      ui.trGive = []; ui.trGet = []; ui.trTo = '';
      toast(`Offer sent to ${room.teams[tr.to]?.name}`); break;
    }
    case 'tracc': {
      let why = null;
      const fromName = room.teams[state()?.trades?.[d.id]?.from]?.name || 'a team';
      const r = await change((st) => {
        const tr = st?.trades?.[d.id];
        if (!tr || tr.status !== 'open' || tr.to !== myTid()) return undefined;
        const full = { ...tr, give: tr.give || [], get: tr.get || [] };
        why = E.tradeBlocker(st, s, full, BY_ID, teamNames());
        if (why) return undefined;
        const next = E.applyTrade(st, full, db.now(), d.id);
        next.trades[d.id] = { ...tr, status: 'done', doneAt: db.now() };
        return next;
      });
      toast(r.committed ? 'Trade done. The players have moved.' : why || 'This offer is no longer open');
      if (r.committed) await post(`Trade done with ${fromName} 🤝`).catch(() => {});
      break;
    }
    case 'trdec': case 'trcan': {
      await change((st) => {
        const tr = st?.trades?.[d.id];
        if (!tr || tr.status !== 'open' || (a === 'trdec' ? tr.to : tr.from) !== myTid()) return undefined;
        st.trades[d.id] = { ...tr, status: a === 'trdec' ? 'declined' : 'cancelled', doneAt: db.now() };
        return st;
      });
      toast(a === 'trdec' ? 'Offer declined' : 'Offer cancelled'); break;
    }
    case 'savecap': {
      const c = document.getElementById('capc').value || null, vc = document.getElementById('capvc').value || null;
      if (c && c === vc) return toast('Captain and vice-captain must be different players');
      await db.set(`rooms/${code}/caps/${myTid()}/${now}-${rid(3)}`, { ...(c ? { c } : {}), ...(vc ? { vc } : {}), at: db.ts() });
      toast('Saved. It counts from tomorrow\'s matches.');
      break;
    }
    case 'star': { const st = myStars(); if (st[d.pid]) delete st[d.pid]; else st[d.pid] = 1; store.set(`ipl-stars-${code}`, st); render(); break; }
    case 'remove': await db.set(`rooms/${code}/removed/${d.pid}`, room.removed?.[d.pid] ? null : true); break;
    case 'copylink': await copy(d.link); break;
    case 'injreq': {
      const out = ui.injOut, inn = ui.injIn, tid = myTid();
      if (!tid || !out || !inn) break;
      const why = replWhy({ tid, out, in: inn });
      if (why) { toast(why); break; }
      if (injReqs().some((r) => r.status === 'open' && (r.out === out || r.in === inn))) { toast('There is already a request for one of these players'); break; }
      const note = (document.getElementById('injnote')?.value || '').trim().slice(0, 80);
      await db.set(`rooms/${code}/state/injuries/${now}-${rid(4)}`, { tid, out, in: inn, note, at: now, status: 'open' });
      ui.injOut = ''; ui.injIn = ''; ui.injOpen = false;
      await post(`Asked to swap injured ${BY_ID[out]?.name} for ${BY_ID[inn]?.name} 🩹`).catch(() => {});
      toast('Sent to the host');
      break;
    }
    case 'injapp': {
      if (!isHost()) break;
      const r0 = injReqs().find((r) => r.id === d.id);
      if (!r0) break;
      const price = prices()[r0.in]?.price, ids2 = marketIds(), top = topOf(r0.tid);
      let why = unscored(r0.in) ? replWhy(r0) : null;
      if (why) { toast(why); break; }
      const res = await tx((st) => {
        const r = st?.injuries?.[d.id];
        if (!r || r.status !== 'open') { why = 'That request is no longer open'; return undefined; }
        const full = { tid: r.tid, out: r.out, in: r.in };
        if (price == null) { why = 'That player has no market price'; return undefined; }
        why = E.replaceBlocker(st, s, full, price, BY_ID, ids2.filter((p) => !st.sold?.[p]), top);
        if (why) return undefined;
        const next = E.applyReplacement(st, full, price, db.now());
        next.injuries[d.id] = { ...r, status: 'done', price, doneAt: db.now() };
        return next;
      });
      if (!res.committed) { toast(why || 'Could not approve'); break; }
      await post(`Approved: ${room.teams[r0.tid]?.name} swap ${BY_ID[r0.out]?.name} for ${BY_ID[r0.in]?.name} at ${fmt(price)} ✅`).catch(() => {});
      break;
    }
    case 'injdec': case 'injcan': {
      const r = injReqs().find((x) => x.id === d.id);
      if (!r || r.status !== 'open' || (a === 'injdec' ? !isHost() : r.tid !== myTid())) break;
      await db.set(`rooms/${code}/state/injuries/${d.id}/status`, a === 'injdec' ? 'declined' : 'cancelled');
      break;
    }
    case 'pred': {
      const f = allFixtures()[d.f];
      if (!f || !myTid()) break;
      if (db.now() >= fixtureStart(f)) { toast('This match has started, picks are locked'); render(); break; }
      if (!room.fixtures?.[d.f]) { toast('Picks for this match open once the host opens the app'); break; }
      if (d.w !== f.a && d.w !== f.b) break;
      const pick = { w: d.w, at: db.ts() };
      try { await db.update('', { [`rooms/${code}/preds/${d.f}/${myTid()}`]: pick, [`rooms/${code}/predsMine/${myTid()}/${d.f}`]: pick }); }
      catch { toast('This match has started, picks are locked'); }
      break;
    }
    case 'fxdel': if (isHost() && confirm('Remove this match and its picks?')) {
      await db.update('', { [`rooms/${code}/preds/${d.f}`]: null, ...Object.fromEntries(teamIds().map((t) => [`rooms/${code}/predsMine/${t}/${d.f}`, null])) }).catch(() => {});
      await db.set(`rooms/${code}/fixtures/${d.f}`, null);
    } break;
    case 'demoteam': {
      if (db.mode !== 'local' || !isHost() || phase() !== 'lobby') break;
      const n = teamIds().length, names = ['Rohan XI', 'Kabir Kings', 'Ishaan Strikers', 'Vihaan Warriors', 'Arjun Royals', 'Dev Chargers'];
      const name = names.find((x) => !Object.values(room.teams).some((t) => t.name === x)) || `Practice ${n + 1}`;
      const t = `t${rid(5)}`;
      await db.update('', { [`rooms/${code}/teams/${t}`]: { name, color: unused(COLORS, Object.values(room.teams).map((x) => x.color)), emoji: unused(EMOJIS, Object.values(room.teams).map((x) => x.emoji)), joined: db.now() }, [`rooms/${code}/secret/${t}`]: rid(10) });
      break;
    }
    case 'mylink': if (room.secret) await copy(`${location.origin}${location.pathname}#/r/${code}?key=${myTid()}.${room.secret}`); break;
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
  if (db.mode !== 'local') showOnline();
  if (!st?.cur || st.phase !== 'live') return;
  const now = db.now(), cur = st.cur;
  const el = document.getElementById('clock');
  if (el && S().mode === 'verbal') el.textContent = cur.paused ? 'Paused' : '';
  else if (el) {
    if (cur.paused) { el.textContent = 'II'; el.className = 'clock'; }
    else {
      const ms = Math.max(0, cur.endsAt - now), left = Math.ceil(ms / 1000);
      el.textContent = left > 0 ? String(left) : (cur.bidder ? 'Sold!' : 'Unsold');
      el.className = 'clock' + (left <= 5 ? ' hurry' : '');
      const fg = document.getElementById('ringfg');
      if (fg) {
        const C = 2 * Math.PI * 44, frac = Math.min(1, ms / (S().timer * 1000));
        fg.style.strokeDasharray = C; fg.style.strokeDashoffset = C * (1 - frac);
        fg.style.stroke = left <= 5 ? 'var(--bad)' : 'var(--accent)';
      }
      if (left > 0 && left <= 3 && tick.last !== cur.pid + ':' + left) { tick.last = cur.pid + ':' + left; sfx.tick(); }
    }
  }
  // Refresh bid buttons once the time runs out, so they turn off.
  if (!cur.paused && now > cur.endsAt && document.querySelector('.bid:not([disabled])')) schedule();
  // Any open phone closes the lot shortly after time is up; the transaction makes sure it happens once.
  // Only league members' phones close lots, and the database only accepts it after the end time.
  if (S().mode === 'app' && myTid() && !cur.paused && !offline() && now > cur.endsAt + (isHost() && teamIds().length > 1 ? 2500 : 400) && resolving !== cur.pid + cur.endsAt && now > (tick.retryAt || 0)) {
    resolving = cur.pid + cur.endsAt;
    // The host's phone waits a little longer: it has to send the whole auction, the others only
    // send what changed.
    const ids = teamIds(), s = S(), c = code, hold = isHost() ? null : (holdState = {});
    const free = () => { if (hold && holdState === hold) releaseState(c); };
    setTimeout(free, 4000);
    change((x) => E.resolveCurrent(x, s, ids, db.now(), cur.pid))
      .then((r) => { if (!r.committed) { resolving = null; tick.retryAt = db.now() + 1500; } })
      .catch(() => { resolving = null; tick.retryAt = db.now() + 1500; })
      .finally(free);
  }
}

boot().catch((e) => { $app.innerHTML = `<p class="center">Something went wrong: ${esc(e.message)}</p>`; });
