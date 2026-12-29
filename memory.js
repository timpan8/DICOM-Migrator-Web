'use strict';
// What is remembered until the next time. The browser keeps the settings, the clinic names and which folders were opened.
// The list of files and all corrections have patients in them, so they are only saved as a file in the work folder, never in the browser
const Memory = (() => {
  // ---- the folders that were opened, the last one first. A place: { id, name, at, root, home = where its file is, work, copies, unpacked }. A folder can only be kept in the database of the browser
  const db = () => new Promise((ok, no) => { const r = indexedDB.open('dicom-migrator', 1); r.onupgradeneeded = () => r.result.createObjectStore('places', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  async function use(mode, f) { const d = await db(); try { return await new Promise((ok, no) => { const t = d.transaction('places', mode), q = f(t.objectStore('places')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); }); } finally { d.close(); } }
  const places = async () => (await use('readonly', s => s.getAll())).sort((a, b) => b.at - a.at);
  async function put(p) { await use('readwrite', s => s.put(p)); for (const x of (await places()).slice(10)) await use('readwrite', s => s.delete(x.id)); }
  const clear = () => use('readwrite', s => s.clear());
  async function find(root) { for (const p of await places()) try { if (await p.root.isSameEntry(root)) return p; } catch { } return null; }

  // ---- one tab at a time for each folder
  let held = '', free = null;
  function hold(id) { if (id === held || !navigator.locks) return Promise.resolve(true); return new Promise(ok => navigator.locks.request('dicom-migrator-' + id, { ifAvailable: true }, l => { if (!l) { ok(false); return; } return new Promise(go => { if (free) free(); free = go; held = id; ok(true); }); }).catch(() => ok(true))); }
  const letGo = () => { if (free) free(); free = null; held = ''; };

  // ---- the file: lines of JSON, packed with gzip. First what is known about the folder, then the tags, then the files in the order they are shown, and last the number of files
  const PART = 5000, plain = r => ({ ...r, value: r.how === 'map' ? [...r.value] : r.value }), back = r => ({ ...r, value: r.how === 'map' ? new Map(r.value) : r.value });
  const fileOf = p => 'DICOM-Migrator-session-' + DM.safe(p.name).slice(0, 40) + '-' + p.id.slice(0, 8) + '.gz';
  function* lines(c, more) {
    yield { app: 'DICOM Migrator', session: 1, name: c.name, when: +c.when, full: c.full, copiesName: c.copiesName, dirs: c.dirs, src: c.dirSrc, opened: [...c.opened || []], joined: [...c.joined], picks: [...c.picks], fixes: { names: [...c.fixes.names], rules: c.fixes.rules.map(plain), anon: c.fixes.anon }, ...more, rules: more.rules.map(r => r.map ? { ...r, map: [...r.map] } : r) };
    for (let k = 0; k < c.metas.length; k += PART) yield { m: c.metas.slice(k, k + PART) };
    const o = c.order; for (let k = 0; k < o.length; k += PART) { const x = { d: [], n: [], s: [], t: [], k: [], f: [], g: [], h: [], w: [], c: [], y: [], r: [] }; for (let j = k; j < Math.min(o.length, k + PART); j++) { const i = o[j]; x.d.push(c.dir[i]); x.n.push(c.names[i]); x.s.push(c.size[i]); x.t.push(c.time[i]); x.k.push(c.kind[i]); x.f.push(c.flag[i]); x.g.push(c.meta[i]); for (let q = 0; q < 4; q++) x.h.push(c.sop[i * 4 + q]); if (c.ill[i] || c.mend[i]) x.r.push([j, c.ill[i], c.mend[i]]); if (c.why.has(i)) x.w.push([j, c.why.get(i)]); if (c.now.has(i)) x.c.push([j, c.now.get(i)]); if (c.typed.has(i)) x.y.push([j, [...c.typed.get(i)]]); } yield x; }
    yield { end: o.length };
  }
  // The browser writes to a temporary file first, so the last good file stays until the new one is complete
  async function write(p, c, more) {
    const te = new TextEncoder(), it = lines(c, more), h = await p.home.getFileHandle(fileOf(p), { create: true });
    await new ReadableStream({ pull(s) { const x = it.next(); if (x.done) s.close(); else s.enqueue(te.encode(JSON.stringify(x.value) + '\n')); } }).pipeThrough(new CompressionStream('gzip')).pipeTo(await h.createWritable());
  }
  const drop = p => p.home.removeEntry(fileOf(p));
  // Gives a list that a new scan can compare with, see prev in catalog.js, and the rest of what was saved
  async function read(p, tick) {
    const r = (await (await p.home.getFileHandle(fileOf(p))).getFile()).stream().pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream()).getReader(), c = new Catalog(p.root), same = new Map(); let rest = [], head = null, end = -1;
    const line = s => {
      const x = JSON.parse(s); if (!head) { if (x.session !== 1) throw new Error('The file is from another version of the program.'); head = x; c.dirs = x.dirs; c.dirSrc = x.src; return; } if (x.m) { for (const m of x.m) c.metaId(m); return; } if ('end' in x) { end = x.end; return; }
      const at = c.n, n = x.n.length; c.grow(at + n); for (let j = 0; j < n; j++) c.names[at + j] = x.n[j]; c.dir.set(x.d, at); c.size.set(x.s, at); c.time.set(x.t, at); c.kind.set(x.k, at); c.flag.set(x.f, at); c.meta.set(x.g, at); c.sop.set(x.h, at * 4); c.n += n;
      for (const [i, a, b] of x.r || []) { c.ill[i] = a; c.mend[i] = b; } for (const [i, w] of x.w) c.why.set(i, w); for (const [i, m] of x.c) c.now.set(i, m); for (const [i, t] of x.y) { const k = JSON.stringify(t); if (!same.has(k)) same.set(k, new Map(t)); c.typed.set(i, same.get(k)); }
    };
    while (true) { const { done, value } = await r.read(); if (done) break; let a = 0, z; while ((z = value.indexOf('\n', a)) >= 0) { rest.push(value.slice(a, z)); line(rest.join('')); rest = []; a = z + 1; } rest.push(value.slice(a)); }
    if (!head || end !== c.n) throw new Error('The file is not complete.'); c.order = Int32Array.from({ length: c.n }, (_, i) => i); c.opened = new Set(head.opened); c.joined = new Set(head.joined); c.picks = new Map(head.picks); c.fixes = { names: new Map(head.fixes.names), rules: head.fixes.rules.map(back), anon: head.fixes.anon || null }; c.when = new Date(head.when); c.full = head.full;
    if (await alive(p.repaired)) { c.repaired = p.repaired; const have = new Set(await under(p.repaired)); for (let i = 0; i < c.n; i++) if (c.mend[i] & ~2 && !have.has(c.path(i))) c.unmend([i]); } else for (let i = 0; i < c.n; i++) if (c.mend[i] & ~2) c.unmend([i]);   // a repaired file that is gone: the original is read again
    if (await alive(p.unpacked)) c.unpacked = p.unpacked; else if (p.unpacked) c.opened.clear(); await copies(p, c, head, tick); c.cache.clear(); return { c, ...head, rules: head.rules.map(r => r.map ? { ...r, map: new Map(r.map) } : r) };
  }
  const alive = async d => { if (!d) return false; try { for await (const _ of d.keys()) break; return true; } catch (e) { if (e.name === 'NotFoundError') return false; throw e; } };
  async function under(dir, tick) { const o = [], todo = [[dir, '']]; while (todo.length) { const [d, at] = todo.pop(); for await (const [k, h] of d.entries()) if (h.kind === 'directory') todo.push([h, at + k + SEP]); else { o.push(at + k); if (tick && o.length % 1000 === 0) tick(o.length); } } return o; }
  // A copy that is gone has to be made again. One that was made just before the browser stopped is made again too, because nobody knows if it is right
  async function copies(p, c, head, tick) {
    let have = new Set(); if (await alive(p.copies)) { c.copies = p.copies; c.copiesName = head.copiesName; have = new Set(await under(p.copies, tick)); }
    for (let i = 0; i < c.n; i++) { const f = c.flag[i]; if (!(f & 12)) continue; const on = have.has(c.path(i)); if (f & 4 && !on) { c.flag[i] = f & ~4 | 8; c.now.delete(i); } else if (on && !(f & 4)) c.flag[i] = f | 4; }
  }

  // ---- lists beside the copies, that only grow. A file that another program has open gets a new name
  async function append(dir, name, head, blob) {
    for (let k = 1; ; k++) { const dot = name.lastIndexOf('.'), h = await dir.getFileHandle(k === 1 ? name : name.slice(0, dot) + ' ' + k + name.slice(dot), { create: true }); let w = null; try { const at = (await h.getFile()).size; w = await h.createWritable({ keepExistingData: true }); await w.write({ type: 'write', position: at, data: at ? blob : new Blob([head, blob]) }); await w.close(); return h.name; } catch (e) { if (w) try { await w.abort(); } catch { } if (k > 4 || e.name === 'QuotaExceededError') throw e; } }
  }
  // Old and new values of the copies that a job makes. The rows are written when the job ends
  const HEAD = ['When', 'File', 'Tag', 'Name', 'In the original', 'In the copy'];
  function changes(c) {
    const skip = DM.table('csv', HEAD, []).blob.size, parts = [], when = stamp(new Date()); let rows = []; const flush = () => { if (rows.length) parts.push(DM.table('csv', HEAD, rows).blob.slice(skip)); rows = []; };
    return { add(x) { if (x.back) rows.push([when, c.path(x.i), '', '', '', 'The original is used again']); else for (const y of x.changes) if (y.tag) rows.push([when, c.path(x.i), DM.show(y.tag), DM.nameOf(y.tag), y.old, y.raw ? '(cleaned)' : y.gone ? '' : y.neu]); if (rows.length > 5000) flush(); }, async save(dir, name) { flush(); if (parts.length) return append(dir, name, DM.table('csv', HEAD, []).blob, new Blob(parts)); } };
  }
  return { places, put, clear, find, hold, letGo, write, drop, read, alive, append, changes, fileOf };
})();
