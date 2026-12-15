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

export class LocalDB {
  constructor(storage = globalThis.localStorage, key = 'ipl-league-local-db') {
    this.storage = storage;
    this.key = key;
    this.subs = new Set();
    this.mode = 'local';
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
  async get(path) { return clone(getIn(this._read(), path)); }
  async set(path, value) { this._write(setIn(this._read(), path, clone(value))); }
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
  subscribe(path, cb) {
    const s = { path, cb, last: undefined };
    this.subs.add(s);
    const v = clone(getIn(this._read(), path));
    s.last = JSON.stringify(v);
    setTimeout(() => cb(v), 0);
    return () => this.subs.delete(s);
  }
}

const FB_VERSION = '10.12.2';

export class FirebaseDB {
  static async create(config) {
    const appMod = await import(`https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-app.js`);
    const dbMod = await import(`https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-database.js`);
    const app = appMod.initializeApp(config);
    const db = new FirebaseDB(dbMod, dbMod.getDatabase(app));
    dbMod.onValue(dbMod.ref(db.db, '.info/serverTimeOffset'), (s) => { db.offset = s.val() || 0; });
    return db;
  }
  constructor(mod, db) { this.m = mod; this.db = db; this.offset = 0; this.mode = 'firebase'; }
  now() { return Date.now() + this.offset; }
  r(path) { return this.m.ref(this.db, path); }
  async get(path) { return (await this.m.get(this.r(path))).val(); }
  async set(path, value) { return this.m.set(this.r(path), value); }
  async update(path, values) { return this.m.update(this.r(path), values); }
  async transaction(path, fn) {
    const res = await this.m.runTransaction(this.r(path), (cur) => fn(cur));
    return { committed: res.committed, value: res.snapshot.val() };
  }
  subscribe(path, cb) { return this.m.onValue(this.r(path), (s) => cb(s.val())); }
}

export async function openDB(config) {
  if (config && config.apiKey && config.databaseURL) return FirebaseDB.create(config);
  return new LocalDB();
}

export const _internal = { getIn, setIn, normalize };
