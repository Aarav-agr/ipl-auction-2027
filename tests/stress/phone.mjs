// One simulated phone: runs the real js/app.js in its own process with a fake browser (jsdom),
// signs in to the emulator through its own slow link, and taps the real buttons.
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
const cfg = JSON.parse(process.env.PHONE);
process.env.__FIREBASE_DEFAULTS__ = JSON.stringify({ emulatorHosts: { database: `127.0.0.1:${cfg.port}`, auth: '127.0.0.1:9099' } });
const FBMOD = { app: import.meta.resolve('firebase/app'), database: import.meta.resolve('firebase/database'), auth: import.meta.resolve('firebase/auth') };
registerHooks({
  resolve(spec, ctx, next) {
    const m = spec.match(/^https:\/\/www\.gstatic\.com\/firebasejs\/.*firebase-(app|database|auth)\.js$/);
    if (m) return next(FBMOD[m[1]], ctx);
    return next(spec, ctx);
  },
  load(url, ctx, next) {
    if (/\/js\/config\.js/.test(url)) return { format: 'module', shortCircuit: true, source: `export const FIREBASE_CONFIG = { apiKey: 'demo-key', projectId: 'demo-x', databaseURL: 'http://127.0.0.1:${cfg.port}?ns=${cfg.ns}' };` };
    return next(url, ctx);
  },
});
const dom = new JSDOM('<!doctype html><body><div id="app"></div><div id="toast"></div></body>', { url: `http://localhost/${cfg.search || ''}${cfg.hash || '#/'}`, pretendToBeVisual: true });
const w = dom.window;
for (const [k, v] of Object.entries(cfg.storage || {})) w.localStorage.setItem(k, v);
const G = { window: w, document: w.document, localStorage: w.localStorage, sessionStorage: w.sessionStorage, location: w.location, history: w.history, FormData: w.FormData, Event: w.Event, requestAnimationFrame: (f) => setTimeout(() => f(performance.now()), 16), confirm: () => true, prompt: () => null, alert: () => {} };
for (const [k, v] of Object.entries(G)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t) => { log.copied = t; } } }, configurable: true });
w.scrollTo = () => {}; w.open = () => {};
const DIR = cfg.dir;
globalThis.fetch = async (u) => {
  const f = String(u).split('?')[0];
  const over = cfg.files?.[f];
  return { ok: true, json: async () => JSON.parse(fs.readFileSync(over || `${DIR}/${f}`, 'utf8')) };
};
const log = { errors: [], toasts: {}, seen: [], bids: [], renders: 0, renderMs: 0, sold: 0, copied: null, chat: {} };
process.on('uncaughtException', (e) => log.errors.push(String(e.stack || e).slice(0, 400)));
process.on('unhandledRejection', (e) => log.errors.push('rejection ' + String(e?.stack || e).slice(0, 400)));
const warn = console.warn; console.warn = (...a) => { const s = a.join(' '); const k = 'warn:' + s.replace(/\[.*?\]/, '').replace(/rooms\/\w+/, 'rooms/X').replace(/\d{6,}.*? failed/, '# failed').slice(0, 120); log.toasts[k] = (log.toasts[k] || 0) + 1; };
const V = fs.readFileSync(`${DIR}/js/app.js`, 'utf8').match(/db\.js(\?v=\d+)?/)[1] || '';
if (process.env.FBDEBUG) { const m = await import('firebase/database'); log.fb = []; m.enableLogging((x) => log.fb.push(x.slice(0, 300))); }
const dbm = await import(pathToFileURL(`${DIR}/js/db.js`).href + V);
const P = dbm.FirebaseDB.prototype;
const sub0 = P.subscribe, tx0 = P.transaction;
let last = '';
let state = null;
log.subs = [];
P.subscribe = function (path, cb0, e0, ...r) {
  let first = true;
  const part = path.split('/').slice(2).join('/').replace(/members\/.*/, 'member');
  const cb = (v) => { if (first) { first = false; log.subs.push([part, v == null ? 'null' : 'ok']); } cb0(v); };
  const e = (err) => { log.subs.push([part, 'ERR ' + (err?.message || err)]); e0?.(err); };
  if (/\/state$/.test(path)) return sub0.call(this, path, (v) => {
    state = v; const c = v?.cur; const k = c ? `${c.pid}:${c.bid}:${c.bidder || ''}` : v?.phase || '';
    if (k !== last) { last = k; log.seen.push([Date.now(), k]); }
    cb(v);
  }, e, ...r);
  if (/\/chat$/.test(path)) return sub0.call(this, path, (v) => { const n = Date.now(); for (const k of Object.keys(v || {})) log.chat[k] ||= n; cb(v); }, e, ...r);
  return sub0.call(this, path, cb, e, ...r);
};
P.transaction = async function (path, fn) {
  const t0 = Date.now(); let runs = 0, err = null, res;
  try { res = await tx0.call(this, path, (c) => { runs++; return fn(c); }); return res; }
  catch (e) { err = e.message; throw e; }
  finally { log.bids.push({ k: path.split('/').pop(), t0, ms: Date.now() - t0, runs, ok: !!res?.committed, err }); }
};
const toastEl = w.document.getElementById('toast');
new w.MutationObserver(() => { const t = toastEl.textContent; if (t) log.toasts[t] = (log.toasts[t] || 0) + 1; }).observe(toastEl, { childList: true, characterData: true, subtree: true });
new w.MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.querySelector?.('.bn.sold')|| n.classList?.contains('sold')) log.sold++; }).observe(w.document.body, { childList: true, subtree: true });
await import(pathToFileURL(`${DIR}/js/app.js`).href);
const $ = (s) => w.document.querySelector(s);
const tap = (el) => { if (!el || el.disabled) return false; const o = { bubbles: true, cancelable: true }; for (const t of ['pointerdown', 'pointerup']) el.dispatchEvent(new w.Event(t, o)); el.click(); return true; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timers = {}, want = {};
const BIG = Array.from({ length: 300 }, () => 'x').join('');
const cmds = {
  ev: async (code) => { const f = new Function('$', 'tap', 'w', 'state', 'log', 'sleep', `return (async()=>{${code}})()`); return f($, tap, w, state, log, sleep); },
  // spam: tap the bid button every ms (all: also the jump bids now and then), stop above a price
  bid: ({ every, cap = 1e9, jump = 0.1, last = 0, double = 0 }) => {
    clearInterval(timers.bid); if (!every) return;
    const go = () => {
      const c = state?.cur; if (!c || c.paused) return;
      const b = [...w.document.querySelectorAll('.bid:not([disabled])')]; if (!b.length) return;
      const el = Math.random() < jump ? b[b.length - 1] : b[0];
      if (want.pid !== c.pid) { want.pid = c.pid; want.max = cap * (0.2 + 0.8 * Math.random()); }
      if (Number(el.dataset.amt) > want.max) return;
      if (last && c.endsAt - Date.now() > last) return;
      log.taps = (log.taps || 0) + 1;
      el.dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
      const up = () => { log.ups = (log.ups || 0) + 1; if (!el.isConnected) { log.lostTaps = (log.lostTaps || 0) + 1; return; } if (!el.disabled) el.click(); };
      setTimeout(up, 60 + Math.random() * 60);
      if (Math.random() < double) setTimeout(up, 140 + Math.random() * 60);
    };
    timers.bid = setInterval(go, every * (0.8 + Math.random() * 0.4));
  },
  chat: ({ every }) => {
    clearInterval(timers.chat); if (!every) return;
    timers.chat = setInterval(() => {
      const r = Math.random();
      if (r < 0.5) tap($('[data-act="react"]'));
      else { const i = $('#chatin'); if (i) { i.value = r < 0.6 ? BIG : `spam <b>${Date.now()}</b>`; $('#chatform').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })); } }
    }, every);
  },
  state: () => state,
  log: () => ({ ...log, html: undefined }),
  html: () => $('#app').innerHTML,
};
process.on('message', async ({ id, cmd, arg }) => { try { process.send({ id, res: await cmds[cmd](arg) }); } catch (e) { process.send({ id, err: String(e.stack || e) }); } });
process.on('disconnect', () => process.exit());
process.send({ ready: true });
