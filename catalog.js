'use strict';
// Everything known about one folder, and the jobs that work on it. No user interface here, so it can be tested on its own.
const DM = DicomEngine(), PARTS = [DicomWash, DicomRepair, DicomPixels, DicomFilm]; for (const f of PARTS) f(DM);
const SEP = /Win/i.test(navigator.platform) ? '\\' : '/';
const safeUrl = window.trustedTypes ? trustedTypes.createPolicy('dm', { createScriptURL: s => { if (s === 'sw.js' || s.startsWith('blob:' + location.origin) || s.startsWith('blob:null')) return s; throw new Error('Not allowed'); } }) : { createScriptURL: s => s };

const workerUrl = () => URL.createObjectURL(new Blob(['"use strict";const E=(', DicomEngine.toString(), ')();for(const f of[', [...PARTS, DicomWorker].map(f => f.toString()).join(','), '])f(E);'], { type: 'text/javascript' }));

class Pool {
  // set: { threads (0 = automatic), roots, full, again(m) = what to do with a message that a worker did not finish }
  constructor(on, set = {}) {
    let n = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)); if (set.threads) n = Math.min(n, set.threads); this.url = workerUrl(); const atOnce = set.threads ? Math.ceil(set.threads / n) : 12; this.threads = set.threads || n * atOnce;
    this.queue = []; this.all = []; this.on = on; this.again = set.again; this.setup = { t: 'setup', roots: set.roots, full: set.full, atOnce, wait: set.wait }; this.ids = this.crashes = this.ends = 0; this.stopped = this.paused = this.closed = false; this.finished = new Promise((ok, no) => { this.ok = ok; this.no = no; }); while (n--) this.all.push(this.start());
  }
  start() {
    const w = new Worker(safeUrl.createScriptURL(this.url)); w.busy = 0; w.jobs = new Map(); w.onerror = e => { e.preventDefault(); this.crash(w, e.message); }; w.postMessage(this.setup); if (this.paused) w.postMessage({ t: 'pause', on: true });
    w.onmessage = e => { if (e.data.t === 'done') { w.busy--; w.jobs.delete(e.data.id); this.ends++; this.on(e.data, w); this.feed(); } else this.on(e.data, w); }; return w;
  }
  // One worker stopped, often because the memory ran out. A new one takes its place, and what it was working on is done again in smaller parts
  crash(w, why) {
    if (this.closed) return; w.terminate(); if (++this.crashes > (this.ends ? 1000 : 8) || !this.again) { this.close(); return this.no(new Error(why || 'The worker stopped')); } this.all[this.all.indexOf(w)] = this.start(); if (!this.stopped) for (const m of w.jobs.values()) this.again(m, why); this.feed();
  }
  tell(m) { for (const w of this.all) w.postMessage(m); }
  add(m) { this.queue.push(m); }
  feed() {
    if (this.stopped) this.queue.length = 0; let left = !this.paused; while (left && this.queue.length) { left = false; for (const w of this.all) if (w.busy < 3 && this.queue.length) { const m = this.queue.pop(); m.id = ++this.ids; w.busy++; w.jobs.set(m.id, m); w.postMessage(m); left = true; } }
    if (!this.queue.length && this.all.every(w => !w.busy)) { this.close(); this.ok(); }
  }
  pause(on) { this.paused = on; this.tell({ t: 'pause', on }); if (!on) this.feed(); }
  stop() { this.stopped = true; this.paused = false; this.queue.length = 0; this.tell({ t: 'stop' }); }
  close() { this.closed = true; for (const w of this.all) w.terminate(); URL.revokeObjectURL(this.url); }
}

// Images for the screen. They have a worker of their own, so a large image never stops the page. Only the newest question for each place is answered, the others get null
class Viewer {
  constructor() { this.next = new Map(); this.busy = null; }
  show(place, c, i, frame, max) { return new Promise(ok => { const old = this.next.get(place); if (old) old.ok(null); this.next.set(place, { ok, m: { t: 'view', roots: c.roots(), x: c.item(i), frame, max } }); this.go(); }); }
  end(r) { const b = this.busy; this.busy = null; if (b) b.ok(r); this.go(); }
  go() {
    if (this.busy || !this.next.size) return; const [place, q] = this.next.entries().next().value; this.next.delete(place); this.busy = q;
    if (!this.w) { const u = workerUrl(), w = this.w = new Worker(safeUrl.createScriptURL(u)); w.onmessage = e => { URL.revokeObjectURL(u); this.end(e.data); }; w.onerror = e => { e.preventDefault(); w.terminate(); this.w = null; this.end({ error: 'The image is too large for this browser' }); }; } this.w.postMessage(q.m);
  }
}

// flag of a file: 1 = the header is missing, 2 = duplicate, 4 = has a corrected copy, 8 = needs a correction and must not be used as finished, 16 = all of it has been read, 32 = sent and confirmed by the PACS, 64 = could not be sent
// ill: what is wrong with a file, see ILL in repair.js. mend: what has been repaired. All but .dcm is in a repaired copy, which takes the place of the original everywhere
class Catalog {
  constructor(root, files, name) {
    this.root = root; this.name = name || (root ? root.name : files && files[0] ? (files[0].rel || files[0].webkitRelativePath).split('/')[0] : ''); this.input = files || null; this.dirs = ['']; this.dirSrc = ['root']; this.metas = []; this.metaKey = new Map(); this.n = 0; this.cap = 0; this.names = []; this.files = files ? [] : null; this.why = new Map(); this.now = new Map(); this.badDirs = []; this.order = null; this.stopped = false; this.found = 0; this.bytes = 0; this.reused = 0; this.full = false; this.threads = 0; this.cache = new Map();
    this.copies = this.unpacked = this.blobs = this.repaired = null; this.mends = new Map(); this.looked = new Map(); this.sameTo = new Map(); this.copiesName = ''; this.fixes = DM.NONE; this.typed = new Map(); this.joined = new Set(); this.picks = new Map(); this.sets = new Map(); this.far = new Map();   // picks: what was chosen for images with the same ID, see count. sets: the files that share an ID but not the content. far: tag -> file -> value, for tags that the scan does not keep. fixes: all corrections, see merge in engine.js. typed: file -> tag -> value from the tag editor, which wins over them. joined: patients that the user has said are the same
    this.live = { images: 0, broken: 0, zips: 0, others: 0, noExt: 0, noMeta: 0, held: 0, size: 0 }; this.grow(4096);
  }
  grow(n) { if (n <= this.cap) return; const c = Math.max(n, this.cap * 2), old = this; for (const [k, T, w] of [['dir', Int32Array, 1], ['size', Float64Array, 1], ['time', Float64Array, 1], ['meta', Int32Array, 1], ['old', Int32Array, 1], ['sop', Uint32Array, 4], ['kind', Uint8Array, 1], ['flag', Uint8Array, 1], ['ill', Uint8Array, 1], ['mend', Uint8Array, 1]]) { const a = new T(c * w); if (old[k]) a.set(old[k]); this[k] = a; } this.cap = c; }
  metaId(v) { const k = v.join('\x1F'); let i = this.metaKey.get(k); if (i === undefined) { i = this.metas.length; this.metas.push(v); this.metaKey.set(k, i); } return i; }
  isNoExt(i) { return this.kind[i] === DM.Kind.Ok && !(this.mend[i] & 2) && !/\.(dcm|dicom)$/i.test(this.names[i]); }
  // The name in the folders that are made
  goodName(i) { return this.names[i] + (this.mend[i] & 2 ? '.dcm' : ''); }
  folder(i) { const d = this.dirs[this.dir[i]]; return d ? d + SEP : ''; }
  path(i) { return this.folder(i) + this.names[i]; }
  parts(i) { const d = this.dirs[this.dir[i]]; return d ? d.split(SEP) : []; }
  // The tags as they are now: from the copy when the file has been changed
  tags(i) { return this.metas[this.now.has(i) ? this.now.get(i) : this.meta[i]]; }
  what(i) { switch (this.kind[i]) { case 1: return 'Not DICOM'; case 2: return 'Cut off'; case 3: return 'Damaged'; case 4: return 'Cannot be read'; case 5: return 'Empty'; case 6: return 'Archive'; case 7: return 'Same ID, other content'; case 8: return 'Not complete'; case 9: return 'Not chosen'; case 10: return 'Archive without images'; } return this.flag[i] & 2 ? 'Duplicate' : this.flag[i] & 1 ? 'Header missing' : 'Ready'; }
  take(m, w) {
    if (!w.map) w.map = []; for (const v of m.metas) w.map.push(this.metaId(v)); const k = m.name.length, at = this.n, L = this.live, P = this.prev; this.grow(at + k); this.bytes += m.bytes; this.sop.set(m.sop, at * 4);
    for (let j = 0; j < k; j++) {
      const i = at + j, o = m.old[j]; let c = m.kind[j], why = m.why[j]; this.names[i] = m.name[j]; this.dir[i] = m.dir[j]; this.size[i] = m.size[j]; this.time[i] = m.time[j]; this.flag[i] = m.flag[j]; this.meta[i] = m.meta[j] < 0 ? -1 : w.map[m.meta[j]]; this.old[i] = o; this.ill[i] = m.ill[j]; this.mend[i] = 0; if (this.files) this.files[i] = m.file[j];
      if (o >= 0) { this.reused++; c = P.kind[o] === 7 || P.kind[o] === 9 ? 0 : P.kind[o]; why = c || P.flag[o] & 8 && P.kind[o] === 0 ? P.why.get(o) : ''; this.ill[i] = P.ill[o]; this.mend[i] = P.mend[o]; if (P.looked.has(o)) this.looked.set(i, P.looked.get(o)); this.flag[i] |= P.flag[o] & 109; if (P.meta[o] >= 0) this.meta[i] = this.metaId(P.metas[P.meta[o]]); for (let q = 0; q < 4; q++) this.sop[i * 4 + q] = P.sop[o * 4 + q]; if (P.now.has(o)) this.now.set(i, this.metaId(P.metas[P.now.get(o)])); if (P.typed.has(o)) this.typed.set(i, P.typed.get(o)); }
      this.kind[i] = c; if (why) this.why.set(i, why); this.tally(i);
    } this.n += k;
  }
  tally(i) { const L = this.live, c = this.kind[i]; if (c === 0 || c === 7 || c === 9) { L.images++; L.size += this.size[i]; if (this.flag[i] & 1) L.noMeta++; if (this.isNoExt(i)) L.noExt++; } else if (c === 6) L.zips++; else if (c === 1 || c === 10) L.others++; else if (c === 8) L.held++; else L.broken++; }
  retally() { for (const k of Object.keys(this.live)) this.live[k] = 0; for (let i = 0; i < this.n; i++) this.tally(i); }
  // The files of one folder in this list: name -> [size, time, number, all of it was read]. Files that could not be read are tried again
  knownIn(key) {
    if (!this.at) { this.at = new Map(); const o = this.order; for (let a = 0; a < o.length;) { const d = this.dir[o[a]]; let z = a; while (z < o.length && this.dir[o[z]] === d) z++; this.at.set(this.dirSrc[d] + '|' + this.dirs[d], [a, z]); a = z; } }
    const r = this.at.get(key), m = new Map(); if (r) for (let k = r[0]; k < r[1]; k++) { const i = this.order[k]; if (this.kind[i] !== 4) m.set(this.names[i], [this.size[i], this.time[i], i, (this.flag[i] & 16) !== 0]); } return m;
  }
  // Reads the whole folder. tick() is called when there is something new to show. set: { prev, full, threads, unpacked }. prev = the list from the last scan of the same folder
  async scan(tick, set = {}) {
    const P = this.prev = set.prev && set.prev.order ? set.prev : null, full = !!set.full; if (P) { this.copies = P.copies; this.copiesName = P.copiesName; this.fixes = P.fixes; this.joined = P.joined; this.picks = P.picks; this.blobs = null; this.repaired = P.repaired; } this.unpacked = set.unpacked || null; this.asked = full;
    const enter = (parent, src, path, handle) => { const d = this.dirs.push(path) - 1; this.dirSrc.push(src); pool.add({ t: 'list', dir: d, handle, known: P ? P.knownIn(src + '|' + path) : null }); };
    const pool = this.pool = new Pool((m, w) => {
      if (m.t === 'read') this.take(m, w); else if (m.t === 'found') this.found += m.n;
      else if (m.t === 'sub') { const src = this.dirSrc[m.dir], had = m.again ? new Set(this.dirs.filter((d, i) => this.dirSrc[i] === src)) : null; for (const [name, handle] of m.sub) { const p = this.dirs[m.dir] ? this.dirs[m.dir] + SEP + name : name; if (!had || !had.has(p)) enter(m.dir, src, p, handle); } }
      else if (m.t === 'more') { pool.add({ t: 'files', dir: m.dir, items: m.items }); } else if (m.t === 'done' && m.bad) this.badDirs.push([this.dirs[m.dir], m.bad]);
      if (m.t === 'sub' || m.t === 'more') pool.feed(); if (tick) tick();
    }, { full, threads: set.threads, wait: set.wait, again: (m, why) => {
      const have = new Set(); for (let i = 0; i < this.n; i++) if (this.dir[i] === m.dir) have.add(this.names[i]); if (m.t === 'list') { if (m.again > 2) this.badDirs.push([this.dirs[m.dir], 'The folder could not be read']); else pool.add({ ...m, again: (m.again || 0) + 1, skip: have }); return; } const l = m.items.filter(x => !have.has(x[0]));
      if (m.items.length > 1) { for (let k = 0, z = m.items.length > 20 ? 20 : 1; k < l.length; k += z) pool.add({ ...m, items: l.slice(k, k + z) }); return; } if (l.length && !(m.tries > 1)) return pool.add({ ...m, tries: (m.tries || 0) + 1 }); for (const x of l) this.take({ dir: [m.dir], name: [x[0]], size: [0], time: [0], kind: [DM.Kind.NoAccess], flag: [0], meta: [-1], sop: [0, 0, 0, 0], ill: [0], why: ['The browser stopped when it read this file' + (why ? ': ' + why : '')], old: [-1], metas: [], file: [x[2]], bytes: 0 }, { map: [] });
    } }); this.threads = pool.threads;
    if (this.root) {
      pool.add({ t: 'list', dir: 0, handle: this.root, known: P ? P.knownIn('root|') : null });
      if (this.unpacked) { let name = this.unpacked.name; for (let k = 2; ; k++) { try { await this.root.getDirectoryHandle(name); } catch (e) { if (e.name === 'NotFoundError') break; } name = this.unpacked.name + ' ' + k; } enter(0, 'unpacked', name, this.unpacked); }   // not the name of a folder that is there
    } else { const by = new Map(); for (const f of this.input) { const p = (f.rel || f.webkitRelativePath).split('/').slice(1, -1).join(SEP); let d = by.get(p); if (d === undefined) { d = p ? this.dirs.push(p) - 1 : 0; this.dirSrc[d] = 'root'; by.set(p, d); } this.found++; let q = this.lastQ; if (!q || q.dir !== d || q.items.length >= 200) { q = this.lastQ = { t: 'files', dir: d, items: [] }; pool.add(q); } q.items.push([f.name, null, f]); } this.input = this.lastQ = null; }
    pool.feed(); try { await pool.finished; } finally { pool.close(); this.stopped = pool.stopped; this.pool = null; } this.full = full && !this.stopped; if (!this.stopped) await this.peek(tick); await this.twins(tick); if (!this.stopped) await this.missed(tick); this.prev = null; this.when = new Date(); return this;
  }
  stop() { if (this.pool) this.pool.stop(); this.halted = true; }
  pause(on) { if (this.pool) this.pool.pause(on); }
  // An image where a part has been filled out is used after all
  async allow(l) { for (const i of l) { this.kind[i] = DM.Kind.Ok; this.why.delete(i); } this.retally(); await this.twins(null, new Set(l)); }
  // An image that gets an ID of its own, because it had the same as another image
  ownId(i) { const t = this.typed.get(i); return !!t && t.has(DM.SOP); }
  // Files that come first in the order keep their place: those that were first the last time, so that a copy that was made stays the one that is used
  count(same) {
    this.cache.clear(); const n = this.n, byName = this.dirs.map((d, i) => i).sort((a, b) => this.dirs[a] < this.dirs[b] ? -1 : this.dirs[a] > this.dirs[b] ? 1 : 0), rank = new Int32Array(this.dirs.length); byName.forEach((d, i) => rank[d] = i); const N = this.names, D = this.dir, P = this.prev;
    if (!this.order) this.order = Int32Array.from({ length: n }, (_, i) => i).sort((a, b) => rank[D[a]] - rank[D[b]] || (N[a] < N[b] ? -1 : N[a] > N[b] ? 1 : 0));
    let size = 16; while (size < n * 2) size *= 2; const slot = new Int32Array(size).fill(-1), S = this.sop, use = new Int32Array(this.metas.length), ask = [], kept = P || !this.total ? null : Uint8Array.from({ length: n }, (_, i) => this.kind[i] === 0 && !(this.flag[i] & 2) ? 1 : 0), first = i => { if (kept) return kept[i] === 1; const o = this.old[i]; return !!P && o >= 0 && P.kind[o] === 0 && !(P.flag[o] & 2); }; let dups = 0, clash = 0, bytes = 0, noExt = 0, noMeta = 0;
    for (let pass = P || kept ? 0 : 1; pass < 2; pass++) for (const i of this.order) {
      if ((this.kind[i] !== 0 && this.kind[i] !== 7 && this.kind[i] !== 9) || ((P || kept) && first(i) !== (pass === 0))) continue; this.flag[i] &= ~2; if (this.kind[i]) { this.kind[i] = 0; this.why.delete(i); } if (this.ownId(i)) continue; let k = S[i * 4] & (size - 1), o = -1;
      while (slot[k] >= 0) { const q = slot[k] * 4, p = i * 4; if (S[q] === S[p] && S[q + 1] === S[p + 1] && S[q + 2] === S[p + 2] && S[q + 3] === S[p + 3]) { o = slot[k]; break; } k = (k + 1) & (size - 1); } if (o < 0) { slot[k] = i; continue; }
      const a = this.metas[this.meta[i]], b = this.metas[this.meta[o]], near = this.size[i] === this.size[o] && (a === b || [11, 12, 17, 18].every(t => a[t] === b[t])), eq = same ? same.get(i) : undefined; if (near && !same) { ask.push({ i, o }); this.flag[i] |= 2; continue; } if (near && eq === 1) { this.flag[i] |= 2; continue; }
      this.kind[i] = 7; this.why.set(i, (near && eq !== 0 ? 'Another image has the same ID, and the two could not be compared: ' : 'Another image has the same ID, but not the same content: ') + this.path(o));
    }
    // What was chosen for images with the same ID. It only counts for the files that were there then
    const sets = this.sets = new Map(), key = i => S[i * 4] + '-' + S[i * 4 + 1] + '-' + S[i * 4 + 2] + '-' + S[i * 4 + 3]; let left = 0; if (!ask.length) for (const i of this.order) if (this.kind[i] === 7) sets.set(key(i), []); if (!ask.length) for (const k of this.picks.keys()) sets.set(k, []); if (sets.size) for (const i of this.order) if (this.kind[i] === 0 || this.kind[i] === 7) { const g = sets.get(key(i)); if (g) g.push(i); }
    for (const [k, g] of sets) {
      if (g.length < 2) { sets.delete(k); continue; } const p = this.picks.get(k); if (!p) continue; const set = (i, kind, why) => { this.kind[i] = kind; this.flag[i] &= ~2; if (why) this.why.set(i, why); else this.why.delete(i); }, was = g.map(i => p.files.find(f => f[0] === this.path(i) && f[1] === this.size[i] && f[2] === this.time[i])), main = g[was.findIndex(f => f && f[0] === p.main)], top = g.find(i => !(this.flag[i] & 2) && this.kind[i] === 0 && !this.ownId(i));
      g.forEach((i, j) => {
        if (!was[j]) set(i, 7, 'This file is new or changed since you chose. Choose again'); else if (p.how === 'none') set(i, 9, 'You chose to use none of the images with this ID'); else if (main === undefined) set(i, 7, 'The file that you chose is missing or changed. Choose again'); else if (i === main) set(i, 0);
        else if (this.flag[i] & 2 && main === top) return; else if (p.how === 'one') set(i, 9, 'You chose another image with this ID: ' + this.path(main)); else if (this.ownId(i)) set(i, 0); else if (was[j][3]) { set(i, 0); this.flag[i] |= 2; } else set(i, 7, 'The copy with a new image ID is missing. Choose again');
      });
    }
    for (let i = 0; i < n; i++) { if (this.kind[i] === 9) left++; if (this.kind[i] === 7) clash++; if (this.kind[i] !== 0) continue; use[this.meta[i]]++; bytes += this.size[i]; if (this.flag[i] & 2) dups++; if (this.flag[i] & 1) noMeta++; if (this.isNoExt(i)) noExt++; }
    this.used = use; const st = new Set(), pa = new Set(); this.metas.forEach((m, i) => { if (use[i]) { st.add(m[17]); pa.add(m[12] + '|' + m[11]); } }); this.total = { ...this.live, images: this.live.images - dups - clash - left, dups, clash, left, noExt, noMeta, size: bytes, studies: st.size, patients: pa.size }; return ask;
  }
  // Files with the same ID are read and compared. Only the same content is a duplicate
  // again: files that are not as they were when they were compared
  async twins(tick, again) { const ask = this.count(), same = new Map(), was = this.sameTo, had = this.same; this.same = same; this.sameTo = new Map(ask.map(x => [x.i, x.o])); if (!ask.length) return; for (let k = ask.length - 1; k >= 0; k--) { const { i, o } = ask[k]; if (again && had && had.has(i) && was.get(i) === o && !again.has(i) && !again.has(o)) { same.set(i, had.get(i)); ask[k] = ask[ask.length - 1]; ask.pop(); } } this.phase = 'Comparing files with the same ID'; if (!this.stopped) { const by = new Map(ask.map(x => [x.i, x.o])), r = await this.run('pair', ask.map(x => x.i), {}, (x, s) => { same.set(x.i, x.eq === undefined ? -1 : x.eq); if (tick) tick(s); }, i => ({ i, a: this.item(i, true), b: this.item(by.get(i), true) })); if (r.stopped) this.stopped = true; } this.phase = ''; this.count(same); }
  // Are there images in the archives? An archive with only other files, for example a Word document, is not asked about
  async peek(tick) {
    const l = this.where0(i => this.kind[i] === 6 && (this.why.get(i) || 'Zip archive') === 'Zip archive'); if (!l.length) return; this.phase = 'Looking in the archives'; const r = await this.run('peek', l, {}, (x, s) => { if (x.error) { this.why.set(x.i, x.error); return; } this.why.set(x.i, x.why || 'Zip archive'); if (!x.images) this.kind[x.i] = 10; if (tick) tick(s); }, i => this.item(i, true)); if (r.stopped) this.stopped = true; this.phase = ''; this.retally();
  }
  where0(f) { const o = []; for (let i = 0; i < this.n; i++) if (f(i)) o.push(i); return o; }
  // l: [{ key, how: one, all, none or undo, main: the file that keeps the ID }]. Gives the files that need a new ID, and those that get their own back
  choose(l) {
    const add = [], drop = []; for (const { key, how, main } of l) { const g = this.sets.get(key); if (!g) continue; if (how === 'undo') this.picks.delete(key); else this.picks.set(key, { how, main: main === undefined ? '' : this.path(main), files: g.map(i => [this.path(i), this.size[i], this.time[i], this.flag[i] & 2 ? 1 : 0]) }); for (const i of g) { const want = how === 'all' && i !== main && !(this.flag[i] & 2); if (want && !this.ownId(i)) add.push(i); else if (!want && this.ownId(i)) drop.push(i); } } return { add, drop };
  }
  // Images that were left out, and are used after all, need the corrections that the others have got
  owe(l) { const f = this.fixes, any = f.rules.length + f.names.size > 0 || !!f.anon; for (const i of l) if (any || this.flag[i] & 4) this.flag[i] |= 8; this.cache.clear(); }
  // Files that are new since the corrections were made, and match them, are held until they have got them
  async missed(tick) {
    const f = this.fixes, P = this.prev; if (!P || (!f.rules.length && !f.names.size && !f.anon)) return; const rules = DM.rulesOf(f), want = this.outcome(rules), hit = this.where('use').filter(i => { const o = this.old[i]; return !(this.flag[i] & 12) && (o < 0 || P.flag[o] & 2) && (want.far || want.of(this.meta[i]) !== this.metas[this.meta[i]].join('\x1F')); }); if (!hit.length) return; this.phase = 'Checking corrections'; const seen = new Set();
    const r = await this.run('edit', hit, { rules, dry: true }, (x, s) => { seen.add(x.i); if (x.changes || x.error) this.flag[x.i] |= 8; if (tick) tick(s); }, i => this.item(i, true)); if (r.stopped) for (const i of hit) if (!seen.has(i)) this.flag[i] |= 8; this.phase = ''; this.cache.clear();
  }
  // The image is used as it is now. A value that never got into a copy is forgotten
  accept(i) { this.flag[i] &= ~8; if (this.kind[i] === 0) this.why.delete(i); if (!(this.flag[i] & 4)) this.typed.delete(i); }
  // The clinic of an image. The links are for the names that the files had when they were found
  clinic(i, map) { const n = this.metas[this.meta[i]][7]; return map.has(n) ? map.get(n) : this.tags(i)[7]; }
  // Clinic names as they are written in the files, the most common first
  clinicNames() { const d = new Map(); this.metas.forEach((m, i) => { if (this.used[i]) d.set(m[7], (d.get(m[7]) || 0) + this.used[i]); }); return [...d].map(([name, files]) => ({ name, files })).sort((a, b) => b.files - a.files || (a.name < b.name ? -1 : 1)); }
  where(what) {
    const c = this.cache.get(what); if (c) return c; const k = this.kind, f = this.flag, t = { all: () => true, ok: i => k[i] === 0, image: i => k[i] === 0 && !(f[i] & 2), use: i => (k[i] === 0 && !(f[i] & 2)) || k[i] === 7, held: i => k[i] === 8, left: i => k[i] === 9, broken: i => k[i] >= 2 && k[i] <= 5, zip: i => k[i] === 6, other: i => k[i] === 1 || k[i] === 10, stuck: i => k[i] === 0 && (f[i] & 10) === 8 && this.why.has(i), mended: i => this.mend[i] !== 0, sick: i => k[i] !== 1 && k[i] !== 6 && k[i] !== 10 && k[i] !== 5 && (this.mend[i] === 0 && (this.ill[i] !== 0 || k[i] === 2 || k[i] === 3) || this.isNoExt(i)), twin: i => k[i] === 7, changedImage: i => (f[i] & 4) !== 0 && k[i] === 0, ext: i => this.isNoExt(i), meta: i => k[i] === 0 && (f[i] & 1) !== 0, dup: i => (f[i] & 2) !== 0, changed: i => (f[i] & 4) !== 0, need: i => (f[i] & 10) === 8 && (k[i] === 0 && !this.why.has(i) || k[i] === 7), sent: i => (f[i] & 34) === 32 && k[i] === 0, failed: i => (f[i] & 66) === 64 && k[i] === 0 }[what], r = this.order ? this.order.filter(t) : new Int32Array(0); this.cache.set(what, r); return r;
  }
  // What a worker needs to find the file. first = not the corrected copy, raw = not the repaired one either
  item(i, first, raw) {
    const src = this.dirSrc[this.dir[i]], x = { i, path: this.parts(i), name: this.names[i], size: this.size[i], time: this.time[i], src }; if (src === 'unpacked') x.from = x.path.slice(1);
    if (!first && this.flag[i] & 4) { if (this.blobs && this.blobs.has(i)) { x.file = this.blobs.get(i); x.src = 'blob'; } else { x.src = 'copies'; delete x.from; } } else if (!raw && this.mend[i] & ~2) { delete x.from; if (this.mends.has(i)) { x.file = this.mends.get(i); x.src = 'blob'; } else x.src = 'repaired'; } else if (this.files) x.file = this.files[i]; return x;
  }
  // The file as it is now
  async open(i) { const x = this.item(i); if (x.file) return x.file; let d = this.roots()[x.src]; for (const p of x.from || x.path) d = await d.getDirectoryHandle(p); return (await d.getFileHandle(x.name)).getFile(); }
  roots(target) { return { root: this.root, unpacked: this.unpacked, copies: this.copies, repaired: this.repaired, target }; }
  // One job for many files. each(x, r) gets the answer for every file. make(i, j) = what the worker gets
  async run(kind, list, more, each, make) {
    const r = { done: 0, failed: 0, bytes: 0, errors: [], full: false, stopped: false, total: list.length }, told = new Uint8Array(this.n), later = []; if (!list.length) return r; const target = more.target; more = { ...more, target: undefined };
    const got = l => { for (const x of l) { if (x.i !== undefined) told[x.i] = 1; r.done += x.count || 1; if (x.error) { r.failed++; if (r.errors.length < 1000) for (const e of x.errors && x.errors.length ? x.errors : [x.error]) r.errors.push([this.path(x.i), e]); if (x.full && !r.full) { r.full = true; pool.stop(); } } r.bytes += x.size || 0; if (more.zip && !more.dry && r.bytes > ZIP_MAX) { if (!r.big) r.errors.push(['', TOO_BIG]); r.big = true; pool.stop(); } each(x, r); } };
    const pool = this.pool = new Pool(m => {
      if (m.t === 'done' && m.bad) { r.failed++; r.errors.push(['', m.bad]); } if (m.t === 'saved') got(m.items);
    }, { roots: this.roots(target), threads: kind === 'convert' ? Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1, this.threadSet || 8)) : this.threadSet, again: (m, why) => { const l = m.items.filter(x => !told[x.i]); if (m.items.length > 1) for (const x of l) later.push({ ...m, items: [x] }); else if (l.length && !(m.tries > 1)) later.push({ ...m, tries: (m.tries || 0) + 1 }); else got(l.map(x => ({ i: x.i, error: 'The browser stopped when it worked with this file' + (why ? ': ' + why : '') }))); } }); const step = kind === 'fix' && more.how === 'zip' || kind === 'peek' ? 1 : kind === 'convert' ? 4 : more.dry || kind === 'pick' ? 200 : 25; for (let a = Math.floor((list.length - 1) / step) * step; a >= 0; a -= step) pool.add({ t: kind, a, ...more });
    const q = pool.queue; pool.queue = { get length() { return q.length + later.length; }, set length(n) { q.length = later.length = n; }, pop: () => { if (later.length) return later.pop(); const m = q.pop(); m.items = []; for (let j = m.a; j < Math.min(list.length, m.a + step); j++) m.items.push(make(list[j], j)); return m; } };   // built when they are needed
    pool.feed(); try { await pool.finished; } finally { pool.close(); if (this.pool === pool) this.pool = null; r.stopped = pool.stopped; } return r;
  }
  // What the tags that were kept in the scan become. far = the rules for other tags, which only the files themselves can answer
  outcome(rules) {
    const near = [], far = [], seen = new Map(); const at = t => DM.META.indexOf(t); for (const r of rules) { const k = at(r.tag); if (k < 0 || r.ifTag && at(r.ifTag) < 0 || r.from && at(r.from) < 0) far.push(DM.idOf(r)); else near.push([k, r]); }
    const values = m => { const v = this.metas[m].slice(), get = t => v[at(t)] || ''; let named = false; for (const [k, r] of near) { v[k] = DM.apply(r, v[k], get, t => named && t === 0x00080080 ? this.metas[m][7] : get(t)); if (k === 7) named = !!r.named; } return v; }; return { far: far.join('\x1D'), values, of: m => { let v = seen.get(m); if (v === undefined) seen.set(m, v = values(m).join('\x1F')); return v; } };
  }
  // The images whose copy has to be made, made again or taken away when the corrections become fix. typed: Map from tag to value for all of them, false = nothing that has been typed is kept
  differs(list, fix, typed) {
    const put = typedOver, by = new Map(), free = []; for (const i of list) {
      const t = this.typed.get(i); let g = by.get(t); if (!g) { const to = typed === false ? undefined : typed ? put(t, typed) : t, rules = DM.rulesOf(fix, to); by.set(t, g = { from: t, to, rules, hits: [], a: this.outcome(DM.rulesOf(this.fixes, t)), b: this.outcome(rules) }); }
      const m = this.meta[i], f = this.flag[i], b = g.b.of(m); if (g.a.far !== g.b.far || g.a.of(m) !== b || (f & 8 && (g.b.far || f & 4 || b !== this.metas[m].join('\x1F')))) g.hits.push(i); else if (f & 8) free.push(i);
    } return { groups: [...by.values()].filter(g => g.hits.length), free };
  }
  // Makes corrected copies, always from the original with all corrections. more: what is new, { names, rules }, or null. set: dry = only counts, zip = gives the new files back instead of saving them, note(x) = gets every file that was changed, typed = see differs, none = takes everything back.
  // Every file is held before the work starts and let go when its copy is safe, so a stop or a fault never leaves an image that looks finished
  async edit(list, more, set, tick) {
    const { dry, zip, none } = set, typed = none ? false : set.typed, fix = none ? DM.NONE : more ? DM.merge(this.fixes, more) : this.fixes; if (!dry) for (const i of list) if (this.flag[i] & 8 && this.kind[i] === 0) this.why.delete(i); const { groups, free } = this.differs(list, fix, typed), was = new Set(), sample = [], out = [], hits = [], ids = new Map(), sum = { done: 0, failed: 0, bytes: 0, errors: [], full: false, stopped: false, total: 0 }; if (!dry) this.far.clear(); let changed = 0, back = 0, need = 0;
    if (!dry) { this.fixes = fix; for (const i of free) this.flag[i] &= ~8; if (typed) { const same = new Map(); for (const i of list) { const t = this.typed.get(i); let v = same.get(t); if (!v) same.set(t, v = typedOver(t, typed)); if (v.size) this.typed.set(i, v); else this.typed.delete(i); } } else if (none) this.typed.clear(); for (const g of groups) for (const i of g.hits) { if (this.flag[i] & 8) was.add(i); this.flag[i] |= 8; } } for (const g of groups) sum.total += g.hits.length; this.halted = false; if (!dry && !zip && this.mark && sum.total) await this.mark();   // the list is saved while every file is held, so a crash cannot leave an image that looks finished
    for (const g of groups) {
      if (this.halted) { sum.stopped = true; break; } const done = sum.done, bytes = sum.bytes, r = await this.run('edit', g.hits, { rules: g.rules, dry, zip }, (x, s) => {
        const i = x.i; if (x.gone) { this.flag[i] &= ~4; this.now.delete(i); }   // the copy had to be removed: it has to be made again
        if (x.error && x.fit && typed && !dry) { if (g.from) this.typed.set(i, g.from); else this.typed.delete(i); if (!was.has(i)) this.flag[i] &= ~8; }   // the value does not fit in this image, so it is as if it was never typed
        else if (x.error && x.fit && !dry && this.kind[i] === 0) this.why.set(i, x.error);   // nothing can be done about it here, so the image is left out and it is said why
        if (dry && (x.changes || x.error || x.back)) hits.push(i); if (x.back) { back++; if (!dry) { this.flag[i] &= ~100; this.now.delete(i); if (this.blobs) this.blobs.delete(i); } }
        if (x.changes) { changed++; need += x.size; if (sample.length < 300) for (const c of x.changes) if (!c.raw && c.tag) sample.push({ i, tag: c.tag, old: c.old, neu: c.gone ? '' : c.neu }); if (dry) for (const c of x.changes) if (c.tag === 0x00100020) ids.set(i, c.neu); if (!dry) { this.flag[i] = this.flag[i] & ~96 | 4; this.now.set(i, this.metaId(x.meta)); if (zip) { (this.blobs = this.blobs || new Map()).set(i, x.blob); out.push({ name: this.path(i), blob: x.blob, crc: x.crc }); } } }
        if (!dry && !x.error) this.flag[i] &= ~8; if (!dry && set.note && (x.changes || x.back)) set.note(x); if (tick) tick({ done: done + s.done, total: sum.total, bytes: bytes + s.bytes });
      }, i => ({ ...this.item(i, true), copied: (this.flag[i] & 4) !== 0 })); sum.done += r.done; sum.failed += r.failed; sum.bytes += r.bytes; sum.errors.push(...r.errors); sum.full = sum.full || r.full; sum.stopped = sum.stopped || r.stopped; if (r.stopped) break;
    } this.cache.clear(); const at = new Map(sample.map(x => [x, this.path(x.i)])); sample.sort((a, b) => at.get(a) < at.get(b) ? -1 : at.get(a) > at.get(b) ? 1 : a.tag - b.tag); return { ...sum, changed, back, need, sample, out, hits, ids };
  }
  // Patients with different IDs that would get the same one. In a PACS their images end up together, and that is hard to undo. list and typed: for the tag editor, otherwise more is what is new
  // ids: the new IDs from a test run, for rules that look at tags that the scan does not keep
  joins(more, list, typed, ids) {
    const ID = 0x00100020, k = DM.META.indexOf(ID), fix = { ...more ? DM.merge(this.fixes, more) : this.fixes, anon: null }, far = !!ids && fix.rules.some(r => r.tag === ID && (r.ifTag && !DM.META.includes(r.ifTag) || r.from && !DM.META.includes(r.from))); if (typed ? !typed.has(ID) : !fix.rules.some(r => r.tag === ID)) return []; const mine = new Set(typed ? list : []), sets = new Map(), did = new Set(), by = new Map(), changed = new Set();
    for (const i of this.where('use')) {
      const t = this.typed.get(i), on = mine.has(i), key = on ? 'x' : 'y'; let g = sets.get(t); if (!g) sets.set(t, g = {}); if (!g[key]) g[key] = { o: this.outcome(DM.rulesOf(fix, on ? new Map([...t || [], ...typed]) : t)), seen: new Set() }; const m = this.meta[i]; if (!far && g[key].seen.has(m)) continue; g[key].seen.add(m);
      const v = this.metas[m], had = v[k], b = (far && !(t && t.has(ID)) ? ids.has(i) ? ids.get(i) : had : g[key].o.values(m)[k]).trim(); if (!had && !b) continue; const who = had || '(no ID) ' + (v[11] + v[13] ? [v[11], v[16], v[13]].join('|') : v[17]); if (had !== b) changed.add(b); if (did.has(who + '\n' + b)) continue; did.add(who + '\n' + b); if (!by.has(b)) by.set(b, []); by.get(b).push([who, v[11], had]);
    }
    const o = []; for (const [id, l] of by) { if (l.length < 2 || !changed.has(id)) continue; l.sort((a, b) => a[0] < b[0] ? -1 : 1); const key = id + '\t' + l.map(x => x[0]).join('\t'); if (this.joined.has(key)) continue; const t = l.slice(0, 4).map(([, name, had]) => had ? had + (name ? ' (' + name + ')' : '') : name ? name + ' without an ID' : 'a patient without an ID'); o.push({ key, id, n: l.length, text: (l.length > 4 ? t.join(', ') + ' and ' + (l.length - 4) + ' more' : t.slice(0, -1).join(', ') + ' and ' + t[t.length - 1]) + (id ? ' become ' + id : ' get an empty ID') }); }
    return o.sort((a, b) => b.n - a.n || (a.id < b.id ? -1 : 1));
  }
  // Reads the tags that the scan does not keep, for folders that are named after them. false = it was stopped
  async learn(levels, tick) { const l = DM.farTags(levels).filter(t => !this.far.has(t)); if (!l.length) return true; const got = l.map(() => new Map()), r = await this.run('pick', this.where('use'), { tags: l }, (x, s) => { if (x.v) x.v.forEach((v, k) => got[k].set(x.i, v)); if (tick) tick(s); }, i => this.item(i)); if (r.stopped) return false; l.forEach((t, k) => this.far.set(t, got[k])); return true; }
  // Where every image goes. Two different images never get the same name. levels = null: the same folders as now. Images that wait for a correction are not taken along
  sortPlan(levels, clinic, tidy) {
    const taken = new Set(), folders = new Set(), list = [], to = [], as = [], cache = new Map(), l = this.where('use'), mixed = levels ? DM.mixedIds(new Set(Array.from(l, i => this.tags(i)[12]))) : null; const read = levels && DM.farTags(levels).length > 0, seen = new Map(), o = { tidy, get: t => (this.far.get(t) || new Map()).get(o.i) || '' }; let bytes = 0, held = 0, copies = 0;
    for (const i of l) {
      if (this.flag[i] & 8) { held++; continue; } const n = this.goodName(i); let f, name = n; if (!levels) { f = this.parts(i); folders.add(this.dir[i]); } else {
        const m = this.tags(i), c = this.clinic(i, clinic); let q = cache.get(c); if (!q) cache.set(c, q = new Map()); o.i = i; f = read ? null : q.get(m); if (!f) { f = DM.folder(m, levels, c, mixed, o); if (!read) q.set(m, f); else { const k = f.join('/'); if (seen.has(k)) f = seen.get(k); else seen.set(k, f); } } const dir = f.join('/').toUpperCase(); for (let k = 2; taken.has(dir + '/' + name.toUpperCase()); k++) name = DM.numbered(n, k); taken.add(dir + '/' + name.toUpperCase()); folders.add(dir); }
      if (this.flag[i] & 4 || this.mend[i] & ~2) copies++; list.push(i); to.push(f); as.push(name); bytes += this.size[i];
    } return { list, to, as, folders: folders.size, bytes, held, copies };
  }
  async sort(p, target, zip, tick) { const out = [], at = new Map(); p.list.forEach((i, j) => at.set(i, j)); const r = await this.run('copy', p.list, { zip, target }, (x, s) => { if (zip && x.blob) { const j = at.get(x.i); out.push({ name: p.to[j].concat(p.as[j]).join('/'), blob: x.blob, crc: x.crc }); } if (tick) tick(s); }, (i, j) => ({ ...this.item(i), to: p.to[j], as: p.as[j] })); r.out = out; return r; }
  // Ordinary pictures and films. o: { ending, films, max, layout, ids }, see pictureName in pixels.js. Files that would get the same name get a number
  async pictures(l, o, target, zip, tick) {
    const taken = new Map(), nr = new Map(), out = []; let made = 0, films = 0, none = 0; for (const i of l) { const k = (o.ids ? '' : this.folder(i)) + this.names[i].replace(/\.(dcm|dicom|ima)$/i, '').toUpperCase(); if (o.ids) break; const n = (taken.get(k) || 0) + 1; taken.set(k, n); nr.set(i, n); }
    const r = await this.run('convert', l, { ...o, zip, target }, (x, s) => { if (x.none) none++; else if (!x.error) { if (x.film) films++; else made += x.made; } if (x.out) out.push(...x.out); if (tick) tick(s); }, i => ({ ...this.item(i), nr: nr.get(i) || 1 })); return { ...r, made, films, none, out };
  }
  // Every archive is unpacked to a folder with its own name
  async fix(how, l, target, zip, tick) {
    const out = [], to = new Map(), taken = new Set(); let made = 0;
    if (how === 'zip') for (const i of l) { const n = this.names[i], d = n.lastIndexOf('.'), base = DM.safe(d > 0 ? n.slice(0, d) : n) || '_', p = this.parts(i); let a = base; for (let k = 2; taken.has(p.concat(a).join('/').toUpperCase()); k++) a = base + '_' + k; taken.add(p.concat(a).join('/').toUpperCase()); to.set(i, p.concat(a)); }
    const r = await this.run('fix', l, { how, zip, target }, (x, s) => { made += x.made || 0; if (x.out) out.push(...x.out); if (tick) tick(s); }, i => ({ ...this.item(i, true), to: to.get(i), as: this.names[i] + (how === 'ext' ? '.dcm' : '') })); return { ...r, made, out };
  }
  // ---- repair. First every file that may need it is looked at: looked = file -> { ill, problem, detail, after, why, can, ask, part }
  toLook() { return this.where('sick').filter(i => !this.looked.has(i) && (this.ill[i] & ~1 || this.kind[i] === 2 || this.kind[i] === 3)); }
  studyFor(i, by) { const m = this.meta[i] < 0 ? null : this.metas[this.meta[i]]; return m && !m[17] ? by().get(m[18]) || '' : ''; }
  seriesMap() { let by = null; return () => { if (!by) { by = new Map(); this.metas.forEach(m => { if (m[17] && m[18]) by.set(m[18], by.has(m[18]) && by.get(m[18]) !== m[17] ? '' : m[17]); }); } return by; }; }
  async look(tick) { const by = this.seriesMap(), same = new Map(), whole = new Map(), r = await this.run('look', this.toLook(), {}, (x, s) => { const v = x.look || { ill: 128, problem: 'Damaged', detail: '', after: '', why: x.error, can: false }; if (v.can && x.was && (this.kind[x.i] === 2 || this.kind[x.i] === 3)) { if (!whole.size) for (let i = 0; i < this.n; i++) if (this.kind[i] === 0) whole.set(this.sop.subarray(i * 4, i * 4 + 4).join(), i); const o = whole.get(x.was.join()); if (o !== undefined) { v.can = false; v.why = 'Not needed: the same image is whole in ' + this.path(o); } } const k = JSON.stringify(v); if (!same.has(k)) same.set(k, v); this.looked.set(x.i, same.get(k)); if (tick) tick(s); }, i => ({ ...this.item(i, true, true), study: this.studyFor(i, by) })); this.cache.clear(); return r; }
  // What is known about a file that may need repair
  sight(i) { const x = this.looked.get(i), ext = this.isNoExt(i); if (x && x.ill) return x.can && ext ? { ...x, after: x.after + '. The name gets .dcm at the end' } : x; return this.ill[i] & 1 && !x && !(this.mend[i] & 1) ? { ill: 1, problem: 'Missing header', detail: 'The file has no DICOM file header', after: 'The header is added' + (ext ? '. The name gets .dcm at the end' : ''), can: true } : ext ? { ill: 0, problem: 'No .dcm in the name', detail: '', after: 'The name gets .dcm at the end', can: true } : null; }
  async repair(l, zip, tick) {
    const by = this.seriesMap(), write = [], did = new Set(), name = i => { if (this.isNoExt(i) || this.kind[i] !== 0 && !/\.(dcm|dicom)$/i.test(this.names[i])) this.mend[i] |= 2; }; for (const i of l) { const x = this.sight(i); if (!x || !x.can) continue; if (x.ill & ~2) write.push(i); else { name(i); did.add(i); } }
    this.far.clear(); const names = did.size, r = await this.run('repair', write, { zip }, (x, s) => { if (!x.error) { const i = x.i; name(i); this.mend[i] |= (x.ill & ~2) || 4; did.add(i); if (x.blob) this.mends.set(i, x.blob); this.kind[i] = x.kind; if (x.why) this.why.set(i, x.why); else this.why.delete(i); this.flag[i] = this.flag[i] & ~99 | (x.head ? 1 : 0); this.meta[i] = this.metaId(x.meta); this.sop.set(x.sop, i * 4); if (!(this.flag[i] & 4)) this.now.delete(i); } if (tick) tick(s); }, i => ({ ...this.item(i, true, true), study: this.studyFor(i, by) }));
    this.retally(); await this.twins(tick, did); this.owe([...did].filter(i => this.mend[i] & ~2 && this.kind[i] !== 8)); return { ...r, made: did.size, names, did: [...did] };
  }
  // The originals are used again. They have to be read once more, so a scan must follow
  unmend(l) { for (const i of l) { if (this.mend[i] & ~2) { this.size[i] = -1; this.mends.delete(i); } this.mend[i] = 0; } this.cache.clear(); }
  // The tags of some files in one list
  async tagRows(list) {
    const rows = new Map(); let n = 0, bad = ''; if (list.length <= 8) for (const i of list) { try { const f = await this.open(i), h = new DM.Head(); await h.load(f.size, async (a, b) => new Uint8Array(await f.slice(a, b).arrayBuffer())); if (!h.E.length) throw new Error(h.why); DM.mergeRows(rows, DM.rowsOf(h)); n++; if (h.kind) bad = h.why; } catch (e) { bad = e.name === 'NotFoundError' ? 'The file is gone' : e.message; } }
    else { const r = await this.run('rows', list, {}, x => { DM.mergeRows(rows, x.rows); n += x.n; bad = x.bad || bad; }, i => this.item(i)); if (r.stopped) return null; }
    for (const r of rows.values()) if (r.n < n) r.mixed = true; return { rows: [...rows.values()].sort((a, b) => a.tag - b.tag), n, bad };
  }

  // ---- lists
  // only: the name of one clinic, or undefined for all
  *rows(what, clinic, only) {
    const mine = i => only === undefined || this.meta[i] >= 0 && this.clinic(i, clinic) === only;
    if (what === 'studies') { const n = new Map(); for (const i of this.order) if (this.kind[i] === 0 && !(this.flag[i] & 2) && mine(i)) { const m = this.tags(i); let x = n.get(m[17]); if (!x) n.set(m[17], x = { m, c: this.clinic(i, clinic), n: 0, sent: 0, bad: 0 }); x.n++; if (this.flag[i] & 32) x.sent++; if (this.flag[i] & 64) x.bad++; } for (const [k, x] of n) yield [x.c, x.m[12], x.m[11], x.m[3], x.m[5], x.m[9], String(x.n), String(x.sent), String(x.bad), k]; }
    else if (what === 'names') { for (const r of this.clinicNames()) if (only === undefined || (clinic.get(r.name) || r.name) === only) yield [r.name, String(r.files), clinic.has(r.name) ? clinic.get(r.name) : '']; }
    else for (const i of this.order) if ((this.kind[i] !== 0 || this.flag[i] & 3) && mine(i)) yield [this.path(i), this.what(i), this.why.get(i) || ''];
  }
  static head(what) { return { studies: ['Clinic', 'Patient ID', 'Patient', 'Study date', 'Modality', 'Description', 'Images', 'Sent', 'Errors', 'Study UID'], names: ['Name in files', 'Files', 'Clinic'], problems: ['File', 'Problem', 'Detail'] }[what]; }
  list(what, fmt, clinic, only) { return pack(DM.table(fmt, Catalog.head(what), this.rows(what, clinic, only)), fmt); }
  // Any tags from every image. per: file, study or patient. Values that the scan already has are used without reading the files again
  async tagList(tags, per, fmt, tick, mine) {
    const head = ['File']; for (const t of tags) { let n = DM.nameOf(t); if (!n || t >>> 16 & 1 || !(t & 0xFFFF) || head.includes(n)) n = (DM.show(t) + ' ' + n).trim(); head.push(n); }
    const seen = new Set(), l = this.where('ok').filter(i => { if (mine && !mine(i)) return false; if (per === 'file') return true; const m = this.tags(i), k = per === 'study' ? m[17] : m[12] + '|' + m[11]; if (k.length < 2) return true; if (seen.has(k)) return false; seen.add(k); return true; }), at = tags.map(t => DM.META.indexOf(t)), got = new Map(); let r = { failed: 0, errors: [], stopped: false };
    if (at.includes(-1)) { r = await this.run('pick', l, { tags }, (x, s) => { if (x.v) got.set(x.i, x.v); if (tick) tick(s); }, i => this.item(i)); if (r.stopped) return { stopped: true }; } const self = this, rows = function* () { for (const i of l) { const m = self.tags(i); yield [self.path(i), ...(got.get(i) || at.map(k => k < 0 ? '' : m[k]))]; } }; return { ...await pack(DM.table(fmt, head, rows()), fmt), failed: r.failed, errors: r.errors };
  }
}
// Typed values on top of earlier ones. undefined = the earlier one is forgotten
function typedOver(old, more) { const m = new Map([...old || [], ...more]); for (const [k, v] of m) if (v === undefined) m.delete(k); return m; }
// An Excel file is a zip file with the sheets in it
async function pack(t, fmt) {
  if (fmt !== 'xlsx') return t; const items = [];
  for (const f of t.files) { let c = 0; for (let p = 0; p < f.blob.size; p += 1 << 20) c = DM.crc(new Uint8Array(await f.blob.slice(p, p + (1 << 20)).arrayBuffer()), c); const s = f.blob.stream().pipeThrough(new CompressionStream('deflate-raw')).getReader(), parts = []; while (true) { const { done, value } = await s.read(); if (done) break; parts.push(value); } items.push({ name: f.name, blob: new Blob(parts), crc: c, size: f.blob.size }); }
  return { rows: t.rows, sheets: t.sheets, blob: zipOf(items, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') };
}

// A new folder inside the chosen one. Nothing that was there before is touched
async function newFolder(parent, name) { for (let k = 1; ; k++) { const n = k === 1 ? name : name + ' ' + k; try { await parent.getDirectoryHandle(n); } catch (e) { if (e.name === 'NotFoundError') return parent.getDirectoryHandle(n, { create: true }); if (e.name !== 'TypeMismatchError') throw e; } } }
// "" when files may be saved here, otherwise why not
async function mayWrite(root, work) { if (!root) return ''; if (await root.isSameEntry(work)) return 'This is the DICOM folder. Choose another one.'; if (await root.resolve(work)) return 'This folder is inside the DICOM folder. Choose another one.'; if (await work.resolve(root)) return 'The DICOM folder is inside this folder. Choose another one.'; return ''; }

// A zip file without compression, for browsers that cannot save to a folder. The images are not held in memory
const ZIP_MAX = 0xFFFF0000, ZIP_MOST = 65534, TOO_BIG = 'A zip file can hold 4 GB. Choose a smaller folder.', TOO_MANY = 'A zip file can hold 65,534 files. Choose a smaller folder.', zipBad = (n, bytes) => n > ZIP_MOST ? TOO_MANY : bytes + n * 300 > ZIP_MAX ? TOO_BIG : '';
// x.size is the size before compression, when the blob is compressed
function zipOf(items, type) {
  const parts = [], end = [], te = new TextEncoder(); let at = 0, cd = 0; const d = new Date(), time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, day = d.getFullYear() - 1980 << 9 | d.getMonth() + 1 << 5 | d.getDate(); if (items.length > ZIP_MOST) throw new Error(TOO_MANY);
  for (const x of items) {
    const name = te.encode(x.name.split('\\').join('/')), n = x.blob.size, a = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46)); if (at + n + name.length + 30 > ZIP_MAX) throw new Error(TOO_BIG);
    a.setUint32(0, 0x04034B50, true); c.setUint32(0, 0x02014B50, true); c.setUint16(4, 20, true); for (const [v, o] of [[a, 4], [c, 6]]) { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint16(o + 4, x.size === undefined ? 0 : 8, true); v.setUint16(o + 6, time, true); v.setUint16(o + 8, day, true); v.setUint32(o + 10, x.crc, true); v.setUint32(o + 14, n, true); v.setUint32(o + 18, x.size === undefined ? n : x.size, true); v.setUint16(o + 22, name.length, true); } c.setUint32(42, at, true);
    parts.push(a.buffer, name, x.blob); end.push(c.buffer, name); at += 30 + name.length + n; cd += 46 + name.length;
  }
  const z = new DataView(new ArrayBuffer(22)); z.setUint32(0, 0x06054B50, true); z.setUint16(8, items.length, true); z.setUint16(10, items.length, true); z.setUint32(12, cd, true); z.setUint32(16, at, true); return new Blob([...parts, ...end, z.buffer], { type: type || 'application/zip' });
}
