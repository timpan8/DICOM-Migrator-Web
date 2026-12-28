'use strict';
// Everything known about one folder, and the jobs that work on it. No user interface here, so it can be tested on its own.
const DM = DicomEngine();
const SEP = /Win/i.test(navigator.platform) ? '\\' : '/';
const safeUrl = window.trustedTypes ? trustedTypes.createPolicy('dm', { createScriptURL: s => { if (s === 'sw.js' || s.startsWith('blob:' + location.origin) || s.startsWith('blob:null')) return s; throw new Error('Not allowed'); } }) : { createScriptURL: s => s };

class Pool {
  constructor(on) {
    const n = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)), url = URL.createObjectURL(new Blob(['"use strict";(', DicomWorker.toString(), ')((', DicomEngine.toString(), ')());'], { type: 'text/javascript' }));
    this.queue = []; this.next = 0; this.all = []; this.stopped = false; this.finished = new Promise((ok, no) => { this.ok = ok; this.no = no; });
    for (let i = 0; i < n; i++) { const w = new Worker(safeUrl.createScriptURL(url)); w.busy = 0; w.nr = i; w.onerror = e => this.no(new Error(e.message || 'The worker stopped')); w.onmessage = e => { if (e.data.t === 'done') { w.busy--; on(e.data, w); this.feed(); } else on(e.data, w); }; this.all.push(w); } this.url = url;
  }
  tell(m) { for (const w of this.all) w.postMessage(m); }
  add(m) { this.queue.push(m); }
  feed() {
    if (this.stopped) this.queue.length = 0; let left = true; while (left && this.queue.length) { left = false; for (const w of this.all) if (w.busy < 3 && this.queue.length) { w.busy++; w.postMessage(this.queue.pop()); left = true; } }
    if (!this.queue.length && this.all.every(w => !w.busy)) { this.close(); this.ok(); }
  }
  stop() { this.stopped = true; this.queue.length = 0; this.tell({ t: 'stop' }); }
  close() { for (const w of this.all) w.terminate(); URL.revokeObjectURL(this.url); }
}

class Catalog {
  constructor(root, files) {
    this.root = root; this.name = root ? root.name : (files && files[0] ? files[0].webkitRelativePath.split('/')[0] : ''); this.input = files || null; this.dirs = ['']; this.metas = []; this.metaKey = new Map(); this.n = 0; this.cap = 0; this.names = []; this.files = files ? [] : null; this.why = new Map(); this.now = new Map(); this.badDirs = []; this.order = null; this.stopped = false; this.found = 0;
    this.live = { images: 0, broken: 0, zips: 0, others: 0, noExt: 0, noMeta: 0, size: 0 }; this.grow(4096);
  }
  grow(n) { if (n <= this.cap) return; const c = Math.max(n, this.cap * 2), old = this; for (const [k, T, w] of [['dir', Int32Array, 1], ['size', Float64Array, 1], ['time', Float64Array, 1], ['meta', Int32Array, 1], ['sop', Uint32Array, 4], ['kind', Uint8Array, 1], ['flag', Uint8Array, 1]]) { const a = new T(c * w); if (old[k]) a.set(old[k]); this[k] = a; } this.cap = c; }
  metaId(v) { const k = v.join('\x1F'); let i = this.metaKey.get(k); if (i === undefined) { i = this.metas.length; this.metas.push(v); this.metaKey.set(k, i); } return i; }
  isNoExt(i) { return this.kind[i] === DM.Kind.Ok && !/\.(dcm|dicom)$/i.test(this.names[i]); }
  path(i) { const d = this.dirs[this.dir[i]]; return d ? d + SEP + this.names[i] : this.names[i]; }
  parts(i) { const d = this.dirs[this.dir[i]]; return d ? d.split(SEP) : []; }
  // The tags as they are now: from the copy when the file has been changed
  tags(i) { return this.metas[this.now.has(i) ? this.now.get(i) : this.meta[i]]; }
  what(i) { switch (this.kind[i]) { case 1: return 'Not DICOM'; case 2: return 'Cut off'; case 3: return 'Damaged'; case 4: return 'Cannot be read'; case 5: return 'Empty'; case 6: return 'Archive'; } return this.flag[i] & 2 ? 'Duplicate' : this.flag[i] & 1 ? 'Header missing' : 'Ready'; }
  take(m, w) {
    if (!w.map) w.map = []; for (const v of m.metas) w.map.push(this.metaId(v)); const k = m.name.length, at = this.n, L = this.live; this.grow(at + k);
    for (let j = 0; j < k; j++) {
      const i = at + j; this.names[i] = m.name[j]; this.dir[i] = m.dir[j]; this.size[i] = m.size[j]; this.time[i] = m.time[j]; this.kind[i] = m.kind[j]; this.flag[i] = m.flag[j]; this.meta[i] = m.meta[j] < 0 ? -1 : w.map[m.meta[j]]; if (m.why[j]) this.why.set(i, m.why[j]); if (this.files) this.files[i] = m.file[j];
      const c = m.kind[j]; if (c === 0) { L.images++; L.size += m.size[j]; if (m.flag[j] & 1) L.noMeta++; if (this.isNoExt(i)) L.noExt++; } else if (c === 6) L.zips++; else if (c === 1) L.others++; else L.broken++;
    } this.sop.set(m.sop, at * 4); this.n += k;
  }
  // Reads the whole folder. tick() is called when there is something new to show
  async scan(tick) {
    const pool = this.pool = new Pool((m, w) => {
      if (m.t === 'read') this.take(m, w); else if (m.t === 'found') this.found += m.n;
      else if (m.t === 'sub') for (const [name, handle] of m.sub) { const d = this.dirs.length; this.dirs.push(this.dirs[m.dir] ? this.dirs[m.dir] + SEP + name : name); pool.add({ t: 'list', dir: d, handle }); }
      else if (m.t === 'more') { pool.add({ t: 'files', dir: m.dir, items: m.items }); } else if (m.t === 'done' && m.bad) this.badDirs.push([this.dirs[m.dir], m.bad]);
      if (m.t === 'sub' || m.t === 'more') pool.feed(); if (tick) tick();
    });
    if (this.root) pool.add({ t: 'list', dir: 0, handle: this.root });
    else { const by = new Map(); for (const f of this.input) { const p = f.webkitRelativePath.split('/').slice(1, -1).join(SEP); let d = by.get(p); if (d === undefined) { d = p ? this.dirs.push(p) - 1 : 0; by.set(p, d); } this.found++; let q = this.lastQ; if (!q || q.dir !== d || q.items.length >= 200) { q = this.lastQ = { t: 'files', dir: d, items: [] }; pool.add(q); } q.items.push([f.name, null, f]); } this.input = this.lastQ = null; }
    pool.feed(); try { await pool.finished; } finally { pool.close(); this.stopped = pool.stopped; this.pool = null; } this.count(); return this;
  }
  stop() { if (this.pool) this.pool.stop(); }
  // Sorts by path and finds duplicates, so the first one in the list is always the one that counts
  count() {
    const n = this.n, byName = this.dirs.map((d, i) => i).sort((a, b) => this.dirs[a] < this.dirs[b] ? -1 : this.dirs[a] > this.dirs[b] ? 1 : 0), rank = new Int32Array(this.dirs.length); byName.forEach((d, i) => rank[d] = i); const N = this.names, D = this.dir;
    this.order = Int32Array.from({ length: n }, (_, i) => i).sort((a, b) => rank[D[a]] - rank[D[b]] || (N[a] < N[b] ? -1 : N[a] > N[b] ? 1 : 0));
    let size = 16; while (size < n * 2) size *= 2; const slot = new Int32Array(size).fill(-1), S = this.sop, use = new Int32Array(this.metas.length); let dups = 0;
    for (const i of this.order) {
      if (this.kind[i] !== 0) continue; use[this.meta[i]]++; this.flag[i] &= ~2; let k = S[i * 4] & (size - 1);
      while (slot[k] >= 0) { const o = slot[k] * 4, p = i * 4; if (S[o] === S[p] && S[o + 1] === S[p + 1] && S[o + 2] === S[p + 2] && S[o + 3] === S[p + 3]) { this.flag[i] |= 2; dups++; break; } k = (k + 1) & (size - 1); } if (slot[k] < 0) slot[k] = i;
    }
    this.used = use; const st = new Set(), pa = new Set(); this.metas.forEach((m, i) => { if (use[i]) { st.add(m[17]); pa.add(m[12] + '|' + m[11]); } }); this.total = { ...this.live, images: this.live.images - dups, dups, studies: st.size, patients: pa.size };
  }
  // Clinic names as they are written in the files, the most common first
  clinicNames() { const d = new Map(); this.metas.forEach((m, i) => { if (this.used[i]) d.set(m[7], (d.get(m[7]) || 0) + this.used[i]); }); return [...d].map(([name, files]) => ({ name, files })).sort((a, b) => b.files - a.files || (a.name < b.name ? -1 : 1)); }
  where(what) {
    const k = this.kind, f = this.flag, t = { all: () => true, ok: i => k[i] === 0, broken: i => k[i] >= 2 && k[i] <= 5, zip: i => k[i] === 6, other: i => k[i] === 1, ext: i => this.isNoExt(i), meta: i => k[i] === 0 && (f[i] & 1) !== 0, dup: i => (f[i] & 2) !== 0, changed: i => (f[i] & 4) !== 0 }[what]; return this.order ? this.order.filter(t) : new Int32Array(0);
  }
  item(i) { const x = { i, path: this.parts(i), name: this.names[i], size: this.size[i], time: this.time[i], src: this.flag[i] & 4 && this.copies ? 'copies' : 'root' }; if (this.files) { x.file = this.blobs && this.blobs.get(i) || this.files[i]; x.src = this.blobs && this.blobs.has(i) ? 'blob' : 'root'; } return x; }
  // The file as it is now
  async open(i) { const x = this.item(i); if (x.file) return x.file; let d = x.src === 'copies' ? this.copies : this.root; for (const p of x.path) d = await d.getDirectoryHandle(p); return (await d.getFileHandle(x.name)).getFile(); }
  async run(kind, list, more, each, make) {
    const r = { done: 0, failed: 0, bytes: 0, errors: [], full: false, stopped: false, total: list.length }; const pool = this.pool = new Pool(m => {
      if (m.t === 'done' && m.bad) { r.failed++; r.errors.push(['', m.bad]); } if (m.t !== 'saved') return;
      for (const x of m.items) { r.done++; if (x.error) { r.failed++; if (r.errors.length < 1000) r.errors.push([this.path(x.i), x.error]); if (x.full && !r.full) { r.full = true; pool.stop(); } } else { r.bytes += x.size || 0; } each(x, r); }
    });
    pool.tell({ t: 'roots', roots: { root: this.root, copies: this.copies, sorted: more.sorted } }); delete more.sorted; const step = more.dry ? 200 : 25; for (let a = Math.floor((list.length - 1) / step) * step; a >= 0; a -= step) pool.add({ t: kind, items: null, a, ...more });
    const q = pool.queue; pool.queue = { get length() { return q.length; }, set length(n) { q.length = n; }, pop: () => { const m = q.pop(); m.items = []; for (let j = m.a; j < Math.min(list.length, m.a + step); j++) m.items.push(make(list[j], j)); return m; } };   // built when they are needed
    pool.feed(); try { await pool.finished; } finally { pool.close(); this.pool = null; r.stopped = pool.stopped; } return r;
  }
  // Leaves out files that the rules cannot change, so they are not read again. Decided from the tags that were kept in the scan
  affected(list, rules) {
    const at = rules.map(r => DM.META.indexOf(r.tag)); if (at.includes(-1)) return list; const seen = new Map();
    return list.filter(i => { const m = this.tags(i); let hit = seen.get(m); if (hit === undefined) { const v = m.slice(); rules.forEach((r, k) => { v[at[k]] = DM.apply(r, v[at[k]]); }); hit = v.some((x, k) => x !== m[k]); seen.set(m, hit); } return hit; });
  }
  // Changes tags in copies. dry: only counts. zip: gives the new files back instead of saving them
  async edit(list, rules, dry, zip, tick) {
    list = this.affected(list, rules); const sample = [], out = [], hits = []; let changed = 0, need = 0;
    const r = await this.run('edit', list, { rules, dry, zip }, (x, s) => { if (x.changes) { changed++; hits.push(x.i); need += x.size; if (sample.length < 300) for (const c of x.changes) sample.push({ i: x.i, ...c }); if (!dry) { this.flag[x.i] |= 4; this.now.set(x.i, this.metaId(x.meta)); if (zip) { (this.blobs = this.blobs || new Map()).set(x.i, x.blob); out.push({ name: this.path(x.i), blob: x.blob, crc: x.crc }); } } } if (tick) tick(s); }, i => this.item(i));
    const at = new Map(sample.map(x => [x, this.path(x.i)])); sample.sort((a, b) => at.get(a) < at.get(b) ? -1 : at.get(a) > at.get(b) ? 1 : a.tag - b.tag); return { ...r, changed, need, sample, out, hits };
  }
  // Where every image goes. Two different images never get the same name
  sortPlan(levels, clinic) {
    const taken = new Set(), folders = new Set(), list = [], to = [], as = [], cache = new Map(); let bytes = 0;
    for (const i of this.order) {
      if (this.kind[i] !== 0 || this.flag[i] & 2) continue; const m = this.tags(i); let f = cache.get(m); if (!f) { f = DM.folder(m, levels, clinic); cache.set(m, f); } const dir = f.join('/').toUpperCase(), n = this.names[i], dot = n.lastIndexOf('.'), a = dot < 0 ? n : n.slice(0, dot), e = dot < 0 ? '' : n.slice(dot); let name = n; for (let k = 2; taken.has(dir + '/' + name.toUpperCase()); k++) name = a + '_' + k + e;
      taken.add(dir + '/' + name.toUpperCase()); folders.add(dir); list.push(i); to.push(f); as.push(name); bytes += this.size[i];
    } return { list, to, as, folders: folders.size, bytes };
  }
  async sort(p, target, zip, tick) { const out = [], at = new Map(); p.list.forEach((i, j) => at.set(i, j)); const r = await this.run('copy', p.list, { zip, sorted: target }, (x, s) => { if (zip && x.blob) { const j = at.get(x.i); out.push({ name: p.to[j].concat(p.as[j]).join('/'), blob: x.blob, crc: x.crc }); } if (tick) tick(s); }, (i, j) => ({ ...this.item(i), to: p.to[j], as: p.as[j] })); r.out = out; return r; }

  // ---- lists
  *rows(what, clinic) {
    const M = this.metas, cl = m => clinic.has(m[7]) ? clinic.get(m[7]) : m[7];
    if (what === 'studies') { const n = new Map(); for (const i of this.order) if (this.kind[i] === 0 && !(this.flag[i] & 2)) { const m = this.tags(i), x = n.get(m[17]); if (x) x.n++; else n.set(m[17], { m, n: 1 }); } for (const [k, x] of n) yield [cl(x.m), x.m[12], x.m[11], x.m[3], x.m[5], x.m[9], String(x.n), k]; }
    else if (what === 'files') for (const i of this.order) { if (this.kind[i] === 0) yield [this.path(i), ...this.tags(i)]; }
    else if (what === 'names') for (const r of this.clinicNames()) yield [r.name, String(r.files), clinic.has(r.name) ? clinic.get(r.name) : ''];
    else for (const i of this.order) if (this.kind[i] !== 0 || this.flag[i] & 3) yield [this.path(i), this.what(i), this.why.get(i) || ''];
  }
  static head(what) { return { studies: ['Clinic', 'Patient ID', 'Patient', 'Study date', 'Modality', 'Description', 'Images', 'Study UID'], files: ['File', ...DM.META.map(t => DM.nameOf(t))], names: ['Name in files', 'Files', 'Clinic'], problems: ['File', 'Problem', 'Detail'] }[what]; }
  list(what, fmt, clinic) { return DM.table(fmt, Catalog.head(what), this.rows(what, clinic)); }
}

// A new folder inside the chosen one. Nothing that was there before is touched
async function newFolder(parent, name) { for (let k = 1; ; k++) { const n = k === 1 ? name : name + ' ' + k; try { await parent.getDirectoryHandle(n); } catch (e) { if (e.name === 'NotFoundError') return parent.getDirectoryHandle(n, { create: true }); if (e.name !== 'TypeMismatchError') throw e; } } }
// "" when files may be saved here, otherwise why not
async function mayWrite(root, work) { if (!root) return ''; if (await root.isSameEntry(work)) return 'This is the DICOM folder. Choose another one.'; if (await root.resolve(work)) return 'This folder is inside the DICOM folder. Choose another one.'; if (await work.resolve(root)) return 'The DICOM folder is inside this folder. Choose another one.'; return ''; }

// A zip file without compression, for browsers that cannot save to a folder. The images are not held in memory
const ZIP_MAX = 0xFFFF0000;
function zipOf(items) {
  const parts = [], end = [], te = new TextEncoder(); let at = 0, cd = 0; const d = new Date(), time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, day = d.getFullYear() - 1980 << 9 | d.getMonth() + 1 << 5 | d.getDate(); if (items.length > 65534) throw new Error('A zip file can hold 65,534 files. Choose a smaller folder.');
  for (const x of items) {
    const name = te.encode(x.name.split('\\').join('/')), n = x.blob.size, a = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46)); if (at + n + name.length + 30 > ZIP_MAX) throw new Error('A zip file can hold 4 GB. Choose a smaller folder.');
    a.setUint32(0, 0x04034B50, true); c.setUint32(0, 0x02014B50, true); c.setUint16(4, 20, true); for (const [v, o] of [[a, 4], [c, 6]]) { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint16(o + 6, time, true); v.setUint16(o + 8, day, true); v.setUint32(o + 10, x.crc, true); v.setUint32(o + 14, n, true); v.setUint32(o + 18, n, true); v.setUint16(o + 22, name.length, true); } c.setUint32(42, at, true);
    parts.push(a.buffer, name, x.blob); end.push(c.buffer, name); at += 30 + name.length + n; cd += 46 + name.length;
  }
  const z = new DataView(new ArrayBuffer(22)); z.setUint32(0, 0x06054B50, true); z.setUint16(8, items.length, true); z.setUint16(10, items.length, true); z.setUint32(12, cd, true); z.setUint32(16, at, true); return new Blob([...parts, ...end, z.buffer], { type: 'application/zip' });
}
