// Storage for live auction data.
// FirebaseDB: the real thing (free Firebase Realtime Database), shared across everyone's phones.
// LocalDB: demo mode with no setup. It only syncs between tabs of one browser on one device.

const clone = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
const parts = (path) => path.split('/').filter(Boolean);

function getIn(obj, path) {
  let cur = obj;
  for (const p of parts(path)) {
    if (cur == null || typeof cur !== 'object') return null;
    cur = cur[p];
  }
  return cur === undefined ? null : cur;
}

function setIn(obj, path, value) {
  const ps = parts(path);
  if (!ps.length) return value ?? {};
  let cur = obj;
  for (let i = 0; i < ps.length - 1; i++) {
    if (cur[ps[i]] == null || typeof cur[ps[i]] !== 'object') cur[ps[i]] = {};
    cur = cur[ps[i]];
  }
  const last = ps[ps.length - 1];
  if (value === null || value === undefined) delete cur[last];
  else cur[last] = value;
  return obj;
}

// Firebase drops empty objects and arrays and stores null as "missing". Mirror that locally,
// so the demo behaves like the real database.
function normalize(v) {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) {
    const arr = v.map(normalize);
    return arr.length ? arr : null;
  }
  if (typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      const n = normalize(val);
      if (n !== null) out[k] = n;
    }
    return Object.keys(out).length ? out : null;
  }
  return v;
}

// Stable JSON for comparing values (key order doesn't matter).
function stable(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
}
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Which parts of the auction state are written one entry at a time (and how deep), so a
// change only touches the entries it needs and the database rules can check each one.
export const STATE_DEPTH = { sold: 1, unsold: 1, purse: 1, n: 1, on: 1, trades: 1, injuries: 1, moves: 1, noms: 2 };

// The multi-path update that turns `before` into `after` at `base`.
export function diffPaths(base, before, after, depth = STATE_DEPTH) {
  const out = {};
  const walk = (path, a, b, d) => {
    const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
    for (const k of keys) {
      const va = normalize(a?.[k]), vb = normalize(b?.[k]);
      if (stable(va) === stable(vb)) continue;
      const dd = typeof d === 'number' ? d : d[k];
      if (dd > 0 && (isObj(va) || va === null) && (isObj(vb) || vb === null)) walk(`${path}/${k}`, va, vb, dd - 1);
      else out[`${path}/${k}`] = vb;
    }
  };
  walk(base, normalize(before), normalize(after), depth);
  return out;
}

export class LocalDB {
  constructor(storage = globalThis.localStorage, key = 'ipl-league-local-db') {
    this.storage = storage;
    this.key = key;
    this.subs = new Set();
    this.mode = 'local';
    this.online = true;
    this.wasOnline = true;
    // Demo mode: each browser tab is its own device.
    try {
      this.uid = globalThis.sessionStorage?.getItem('ipl-demo-uid');
      if (!this.uid) { this.uid = 'u' + Math.random().toString(36).slice(2, 12); globalThis.sessionStorage?.setItem('ipl-demo-uid', this.uid); }
    } catch (e) { this.uid = 'u' + Math.random().toString(36).slice(2, 12); }
    try {
      this.channel = new BroadcastChannel(key);
      this.channel.onmessage = () => this._emit();
    } catch (e) { this.channel = null; }
    globalThis.addEventListener?.('storage', (e) => { if (e.key === key) this._emit(); });
  }
  _read() {
    try { return JSON.parse(this.storage.getItem(this.key)) || {}; } catch (e) { return {}; }
  }
  _write(tree) {
    this.storage.setItem(this.key, JSON.stringify(normalize(tree) || {}));
    this.channel?.postMessage('changed');
    this._emit();
  }
  _emit() {
    const tree = this._read();
    for (const s of this.subs) {
      const v = clone(getIn(tree, s.path));
      const j = JSON.stringify(v);
      if (j !== s.last) { s.last = j; s.cb(v); }
    }
  }
  now() { return Date.now(); }
  ts() { return Date.now(); }
  async get(path) { return clone(getIn(this._read(), path)); }
  async set(path, value) { this._write(setIn(this._read(), path, clone(value))); }
  async apply(path, before, after) {
    const ch = diffPaths(path, before, after);
    if (Object.keys(ch).length) await this.update('', ch);
    return ch;
  }
  async update(path, values) {
    const tree = this._read();
    for (const [k, v] of Object.entries(values)) setIn(tree, `${path}/${k}`, clone(v));
    this._write(tree);
  }
  // Like Firebase: fn gets the current value and returns the new one, or undefined to cancel.
  async transaction(path, fn) {
    const tree = this._read();
    const cur = normalize(clone(getIn(tree, path)));
    const next = fn(cur);
    if (next === undefined) return { committed: false, value: cur };
    this._write(setIn(tree, path, clone(next)));
    return { committed: true, value: normalize(clone(next)) };
  }
  // Marks this page as open until it closes.
  presence(path, value) {
    this.set(path, value);
    const off = () => { globalThis.removeEventListener?.('pagehide', off); this.set(path, null); };
    globalThis.addEventListener?.('pagehide', off);
    return off;
  }
  subscribe(path, cb, _onErr, _opts) {
    const s = { path, cb, last: undefined };
    this.subs.add(s);
    // Read the value when the callback runs, so a write in between isn't undone by a stale copy.
    s.last = JSON.stringify(clone(getIn(this._read(), path)));
    setTimeout(() => { if (!this.subs.has(s)) return; const v = clone(getIn(this._read(), path)); s.last = JSON.stringify(v); cb(v); }, 0);
    return () => this.subs.delete(s);
  }
}

const FB_VERSION = '10.12.2';

export class FirebaseDB {
  // opts.mods / opts.emulator are for the tests, which run against Firebase's local emulator.
  static async create(config, opts = {}) {
    const load = (n) => import(`https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-${n}.js`);
    const [appMod, dbMod, authMod] = opts.mods || await Promise.all([load('app'), load('database'), load('auth')]);
    const app = appMod.initializeApp(config, opts.name);
    const fdb = dbMod.getDatabase(app);
    const auth = authMod.getAuth(app);
    if (opts.emulator) {
      dbMod.connectDatabaseEmulator(fdb, '127.0.0.1', opts.emulator.db);
      authMod.connectAuthEmulator(auth, `http://127.0.0.1:${opts.emulator.auth}`, { disableWarnings: true });
    }
    // Every device signs in automatically and invisibly. The database rules use this id
    // to know which team a device plays for. It stays on the phone until site data is cleared.
    await new Promise((res) => { const off = authMod.onAuthStateChanged(auth, () => { off(); res(); }); });
    if (!auth.currentUser) await authMod.signInAnonymously(auth);
    const db = new FirebaseDB(dbMod, fdb);
    db.uid = auth.currentUser.uid;
    dbMod.onValue(dbMod.ref(fdb, '.info/serverTimeOffset'), (s) => { db.offset = s.val() || 0; });
    dbMod.onValue(dbMod.ref(fdb, '.info/connected'), (s) => {
      const on = !!s.val();
      if (on) db.wasOnline = true;
      if (on !== db.online) { db.online = on; db.onOnline?.(on); if (on) for (const f of db.back) f(); }
    });
    return db;
  }
  constructor(mod, db) { this.m = mod; this.db = db; this.offset = 0; this.mode = 'firebase'; this.online = false; this.wasOnline = false; this.back = new Set(); }
  now() { return Date.now() + this.offset; }
  // The server's clock, filled in by the database when the write arrives.
  ts() { return this.m.serverTimestamp(); }
  r(path) { return path ? this.m.ref(this.db, path) : this.m.ref(this.db); }
  async get(path) { return (await this.m.get(this.r(path))).val(); }
  async set(path, value) { return this.m.set(this.r(path), value); }
  async update(path, values) { return this.m.update(this.r(path), values); }
  // Writes only what changed between two copies of the data at `path`, in one go.
  async apply(path, before, after) {
    const ch = diffPaths(path, before, after);
    if (Object.keys(ch).length) await this.update('', ch);
    return ch;
  }
  // The screen only changes once the database has accepted the write, so nobody sees a bid or
  // a sale that then gets taken back.
  async transaction(path, fn) {
    const res = await this.m.runTransaction(this.r(path), (cur) => fn(cur), { applyLocally: false });
    return { committed: res.committed, value: res.snapshot.val() };
  }
  // Marks this page as open. The database itself clears the mark when the connection goes, and it
  // is set again after every reconnect.
  presence(path, value) {
    const ref = this.r(path), leave = this.m.onDisconnect(ref);
    const mark = () => leave.remove().then(() => (gone ? null : this.m.set(ref, value))).catch(() => {});
    let gone = false;
    this.back.add(mark);
    if (this.online) mark();
    return () => { gone = true; this.back.delete(mark); leave.cancel().catch(() => {}); this.m.set(ref, null).catch(() => {}); };
  }
  // onErr runs if the database refuses the read (for example picks before the reveal time).
  // opts.last: only the newest N entries. opts.retry: ask again this many times if refused.
  subscribe(path, cb, onErr, opts = {}) {
    let off = null, timer = null, gone = false, tries = 0;
    const listen = () => {
      const q = opts.last ? this.m.query(this.r(path), this.m.orderByKey(), this.m.limitToLast(opts.last)) : this.r(path);
      off = this.m.onValue(q, (s) => cb(s.val()), (err) => {
        if (!gone && tries++ < (opts.retry || 0)) timer = setTimeout(listen, 400 * tries);
        else onErr?.(err);
      });
    };
    listen();
    return () => { gone = true; clearTimeout(timer); off?.(); };
  }
}

export async function openDB(config) {
  if (config && config.apiKey && config.databaseURL) return FirebaseDB.create(config);
  return new LocalDB();
}

export const _internal = { getIn, setIn, normalize, stable };
