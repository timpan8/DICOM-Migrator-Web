'use strict';
// Runs in several workers at the same time: lists folders, reads files, saves copies, repairs and unpacks.
// The page starts it as a blob, so that the worker follows the same Content-Security-Policy as the page.
function DicomWorker(E) {
  const SPLIT = 200, OK = E.Kind.Ok; let atOnce = 12, full = false, wait = 60000, stop = false, running = 0, paused = null; const waiting = [];
  const metas = new Map(), dirs = new Map(); let out = null, last = 0, timer = 0;
  const slot = () => running < atOnce ? (running++, null) : new Promise(r => waiting.push(r)), free = () => { const w = waiting.shift(); if (w) w(); else running--; };
  const fresh = () => ({ t: 'read', dir: [], name: [], size: [], time: [], kind: [], flag: [], ill: [], meta: [], sop: [], why: [], old: [], metas: [], file: [], bytes: 0 });
  function flush() { if (timer) { clearTimeout(timer); timer = 0; } if (out && (out.name.length || out.bytes)) postMessage(out); out = null; last = performance.now(); }
  // old: the number the file had in the last scan, when it has not been changed since. Then it is not read again
  function add(dir, name, size, time, h, file, old, whole, ill) {
    if (!out) out = fresh(); const ok = old < 0 && (h.kind === OK || h.kind === E.Kind.Held); let m = -1; if (ok) { const v = h.meta(), k = v.join('\x1F'); m = metas.get(k); if (m === undefined) { m = metas.size; metas.set(k, m); out.metas.push(v); } }
    out.dir.push(dir); out.name.push(name); out.size.push(size); out.time.push(time); out.old.push(old); out.kind.push(old < 0 ? h.kind : 0); out.flag.push((ok && !h.hasMeta ? 1 : 0) | (whole ? 16 : 0)); out.ill.push(ill || 0); out.meta.push(m); out.why.push(old >= 0 || h.kind === OK ? '' : h.why); if (file) out.file.push(file);
    if (ok) out.sop.push(...E.hash(h.sop())); else out.sop.push(0, 0, 0, 0);
    if (out.name.length >= 1000 || performance.now() - last > 150) flush(); else if (!timer) timer = setTimeout(flush, 200);
  }
  // A disk that never answers must not stop everything else
  const soon = p => new Promise((ok, no) => { const t = setTimeout(() => no(Object.assign(new Error('The file did not answer in ' + Math.round(wait / 1000) + ' seconds'), { slow: true })), wait); p.then(v => { clearTimeout(t); ok(v); }, e => { clearTimeout(t); no(e); }); });
  const reader = f => (a, b) => soon((a === 0 && b >= f.size ? f : f.slice(a, b)).arrayBuffer()).then(x => new Uint8Array(x)), halt = () => stop;
  async function readFile(dir, name, handle, file, known) {
    const h = new E.Head(); let size = 0, time = 0, whole = false, ill = 0;
    try {
      const f = file || await soon(handle.getFile()); size = f.size; time = f.lastModified; if (known && known[0] === size && known[1] === time && (!full || known[3])) return add(dir, name, size, time, null, file, known[2], known[3]); const rd = reader(f); await h.load(size, rd); h.verdict();
      if (!full) await h.checkEnd(rd); else { if (await h.full(async (a, b) => { const x = await rd(a, b); if (!out) out = fresh(); out.bytes += x.length; if (!timer) timer = setTimeout(flush, 200); if (paused) await paused.p; return x; }, halt) === null) return; whole = h.kind !== E.Kind.NoAccess; } h.partial(); if (h.kind === OK || h.kind === E.Kind.Held) ill = (h.hasMeta ? 0 : 1) | (E.flawed(h) ? 4 : 0) | (await E.extra(h, rd) ? 32 : 0);
    } catch (e) { h.bad(E.Kind.NoAccess, e && e.slow ? e.message : e && e.name === 'NotFoundError' ? 'The file is gone' : 'The file cannot be read'); }
    add(dir, name, size, time, h, file, -1, whole, ill);
  }
  async function each(items, run) { const all = []; for (const x of items) { if (stop) break; if (paused) await paused.p; const w = slot(); if (w) await w; if (stop) { free(); break; } all.push(run(x).finally(free)); } await Promise.all(all); }
  const readMany = (dir, items) => each(items, x => readFile(dir, x[0], x[1], x[2], x[3]));
  async function list(m) {
    let sub = [], files = [], own = null, bad = '', found = 0; const known = m.known || new Map();
    try {
      for await (const [name, h] of m.handle.entries()) {
        if (stop) break; if (h.kind === 'directory') { sub.push([name, h]); if (sub.length >= 500) { postMessage({ t: 'sub', dir: m.dir, sub, again: m.again }); sub = []; } continue; }
        if (/\.(dmtmp|dmnew|crswap)$/.test(name)) continue;   // left over after a power failure
        if (m.skip && m.skip.has(name)) continue; files.push([name, h, null, known.get(name)]); found++; if (files.length >= (m.again ? 20 : SPLIT)) { if (!own && !m.again) own = files; else postMessage({ t: 'more', dir: m.dir, items: files }); files = []; }
      }
    } catch { bad = 'The folder cannot be read'; }
    if (sub.length) postMessage({ t: 'sub', dir: m.dir, sub, again: m.again }); postMessage({ t: 'found', n: m.again ? 0 : found }); if (m.again && files.length) { postMessage({ t: 'more', dir: m.dir, items: files }); files = []; } if (own) await readMany(m.dir, own); await readMany(m.dir, files); return bad;
  }

  // ---- one file of a job
  let roots = {};
  async function folderOf(src, path, make) { let k = src, d = roots[src]; for (const p of path) { k += '/' + p; let n = dirs.get(k); if (!n) { n = await d.getDirectoryHandle(p, { create: make }); if (dirs.size > 5000) dirs.clear(); dirs.set(k, n); } d = n; } return d; }
  async function source(x) {
    let f = x.file; if (!f && x.handle) f = await x.handle.getFile(); if (!f) f = await soon(folderOf(x.src, x.from || x.path, false).then(d => d.getFileHandle(x.name)).then(h => h.getFile()));
    if (x.src !== 'copies' && x.src !== 'blob' && x.src !== 'repaired' && (f.size !== x.size || f.lastModified !== x.time)) throw new Error('The file has changed since the scan. Scan again'); return f;
  }
  const texts = { QuotaExceededError: 'The disk is full', NotAllowedError: 'The browser is not allowed to write here', NotFoundError: 'The file or folder is gone', NoModificationAllowedError: 'The file is locked', NotReadableError: 'The file cannot be read' };
  const textOf = e => e && texts[e.name] || (e && e.message) || String(e), headOf = async f => { const h = new E.Head(); await h.load(f.size, reader(f)); return h; };
  const there = async (d, name) => { try { await d.getFileHandle(name); return true; } catch (e) { if (e.name === 'NotFoundError') return false; if (e.name === 'TypeMismatchError') return true; throw e; } };
  // Writes a whole file. The browser writes to a temporary file first, so a file with the right name is always complete.
  // fill(w) writes and gives the size. A new file that does not pass the test is removed: it must never look finished
  async function save(root, path, name, existed, fill, test) {
    const d = await folderOf(root, path, true); let w = null, made = false, over = false; if (!existed && root !== 'copies' && await there(d, name)) throw new Error('A file with this name is already there');
    try { const f = await d.getFileHandle(name, { create: true }); made = true; w = await f.createWritable(); const size = await fill(w); await w.close(); w = null; over = true; const n = await f.getFile(); if (n.size !== size) throw new Error('The copy is not complete'); if (test) await test(n); }
    catch (e) { if (w) try { await w.abort(); } catch { } if (made && (!existed || over)) { try { await d.removeEntry(name); } catch { } if (existed) e.gone = true; } throw e; }
  }
  const put = blob => async w => { await w.write(blob); return blob.size; };
  async function crc(blob) { let c = 0; for (let p = 0; p < blob.size; p += 4 << 20) c = E.crc(new Uint8Array(await blob.slice(p, p + (4 << 20)).arrayBuffer()), c); return c; }
  async function edit(x, m) {
    const f = await source(x), h = await headOf(f); if (h.kind !== OK) throw new Error(h.why); let ch, head; try { let rules = m.rules; if (rules.some(r => r.how === 'newid')) { const id = await E.newId(h.sop(), f); rules = rules.map(r => r.how === 'newid' ? { ...r, value: id } : r); } ch = E.plan(h, rules); if (rules.some(r => r.how === 'strip')) { const no = await E.washTail(h, reader(f)); if (no) throw new Error(no); } head = ch.length ? E.build(h, ch) : null; } catch (e) { e.fit = true; throw e; } if (!ch.length) { if (!x.copied) return { i: x.i }; if (!m.dry && !m.zip) try { await (await folderOf('copies', x.path, false)).removeEntry(x.name); } catch (e) { if (e.name !== 'NotFoundError') throw e; } return { i: x.i, back: true }; }   // the original is right as it is, so the copy is taken away
    const o = { i: x.i, changes: ch, size: head.length + f.size - (h.deflated ? 0 : h.bodyStart) }; if (m.dry) return o; const blob = await E.whole(h, head, f.slice(h.bodyStart), ch); o.size = blob.size;
    const test = async n => { const c = await headOf(n); await E.verify(h, c, head, ch); o.meta = c.meta(); o.head = !c.hasMeta; }; await test(blob);   // checked before an earlier copy is replaced, and again when it is on the disk
    if (m.zip) { o.blob = blob; o.crc = await crc(blob); } else await save('copies', x.path, x.name, !!x.copied, put(blob), test); return o;
  }
  async function copy(x, m) { const f = await source(x); if (m.zip) return { i: x.i, blob: f, crc: await crc(f), size: f.size }; await save('target', x.to, x.as, false, put(f)); return { i: x.i, size: f.size }; }
  // What is wrong with a file, and if it can be repaired
  const lookAt = (x, f) => E.lookAt(f.size, reader(f), { rel: x.path.concat(x.name).join('\\'), studyOf: () => x.study || '' });
  async function look(x) { const { ill, problem, detail, after, why, can, ask, part, was } = await lookAt(x, await source(x)); return { i: x.i, was: was ? E.hash(was) : null, look: { ill, problem, detail, after, why, can, ask, part } }; }
  async function repair(x, m) {
    const f = await source(x), r = await lookAt(x, f); if (!r.can) throw new Error(r.why || 'There is nothing to repair'); const fill = (n, v) => { const p = new Uint8Array(Math.min(n, 1 << 20)).fill(v), o = []; for (; n > 0; n -= p.length) o.push(n < p.length ? p.subarray(0, n) : p); return o; }, blob = new Blob(r.parts.flatMap(p => p instanceof Uint8Array ? [p] : Array.isArray(p) ? [f.slice(p[0], p[1])] : fill(p.fill, p.with))), o = { i: x.i, ill: r.ill, size: blob.size };
    const test = n => E.checkFix(r, n.size, reader(n), reader(f)); if (m.zip) { await test(blob); o.blob = blob; } else await save('repaired', x.path, x.name, true, put(blob), test); const h = await headOf(blob); h.verdict(); await h.checkEnd(reader(blob)); h.partial(); return Object.assign(o, { kind: h.kind, why: h.why, meta: h.meta(), sop: E.hash(h.sop()), head: !h.hasMeta });
  }
  // Does an archive have images? The names that images usually have are looked at first
  async function peek(x) {
    const f = await source(x), all = (await E.contents(f.size, reader(f))).filter(e => !/[\\/]$/.test(e.name)), n = all.length + (all.length === 1 ? ' file' : ' files'), yes = why => ({ i: x.i, images: true, why }); if (all.some(e => e.secret)) return yes('The archive has a password, ' + n); const rank = e => /\.(dcm|dicom|ima)$/i.test(e.name) ? 0 : /(^|[\\/])[^.\\/]+$/.test(e.name) ? 1 : /\.(zip|dicomzip)$/i.test(e.name) ? 2 : 3, l = all.map(e => [rank(e), e]).sort((a, b) => a[0] - b[0]).slice(0, 60);
    for (const [r, e] of l) {
      if (stop) return yes(''); if (r === 2) return yes('Another archive inside, ' + n); if (e.how !== 0 && e.how !== 8) return yes('May have images, ' + n); const v = new DataView(await f.slice(e.at, e.at + 30).arrayBuffer()); if (v.byteLength < 30 || v.getUint32(0, true) !== 0x04034B50) return yes('Damaged, ' + n); const from = e.at + 30 + v.getUint16(26, true) + v.getUint16(28, true); let s = f.slice(from, from + e.packed).stream(); if (e.how === 8) s = s.pipeThrough(new DecompressionStream('deflate-raw'));
      const d = s.getReader(), b = new Uint8Array(132); let k = 0; try { while (k < 132) { const p = await d.read(); if (p.done) break; b.set(p.value.subarray(0, 132 - k), k); k += p.value.length; } } catch { return yes('Damaged, ' + n); } d.cancel().catch(() => { }); if (k >= 132 && b[128] === 68 && b[129] === 73 && b[130] === 67 && b[131] === 77 || k > 8 && b[0] === 8 && b[1] === 0 && b[3] === 0) return yes('Images, ' + n);
    }
    return { i: x.i, images: all.length > 60, why: (all.length > 60 ? 'May have images, ' : 'No images, ') + n };
  }
  const fix = unpack;
  // Every file in an archive, to a folder of its own. Size and checksum must be right, otherwise the file is not kept
  async function unpack(x, m) {
    const f = await source(x), all = await E.contents(f.size, reader(f)), o = { i: x.i, made: 0, size: 0, out: [], bad: 0, why: '', errors: [] }, taken = new Set();
    for (const it of all) {
      if (stop) break; if (paused) await paused.p; if (/[\\/]$/.test(it.name)) continue; const to = E.inside(it.name); if (!to.length) continue;
      try {
        if (it.secret) throw Object.assign(new Error('The archive has a password'), { all: true }); if (it.how !== 0 && it.how !== 8) throw new Error('The browser cannot unpack this kind of archive'); const l = new DataView(await f.slice(it.at, it.at + 30).arrayBuffer()); if (l.byteLength < 30 || l.getUint32(0, true) !== 0x04034B50) throw new Error('Damaged in the archive: ' + it.name);
        const from = it.at + 30 + l.getUint16(26, true) + l.getUint16(28, true); let name = to.pop(), nr = 1; const key = n => to.concat(n).join('/').toUpperCase(), first = name; while (taken.has(key(name))) name = E.numbered(first, ++nr); taken.add(key(name));
        const pour = async write => {
          let s = f.slice(from, from + it.packed).stream(); if (it.how === 8) s = s.pipeThrough(new DecompressionStream('deflate-raw')); const r = s.getReader(), wrong = () => { r.cancel().catch(() => { }); return new Error('Damaged in the archive: ' + it.name); }; let n = 0, c = 0;
          while (true) { if (stop) { r.cancel().catch(() => { }); throw new Error('Stopped'); } let p; try { p = await r.read(); } catch { throw wrong(); } if (p.done) break; n += p.value.length; if (n > it.size) throw wrong(); c = E.crc(p.value, c); await write(p.value); } if (n !== it.size || c !== it.crc) throw wrong(); return n;
        };
        if (m.zip) { const parts = []; await pour(p => { parts.push(p); }); o.out.push({ name: x.to.concat(to, name).join('/'), blob: new Blob(parts), crc: it.crc }); } else await save('target', x.to.concat(to), name, false, w => pour(p => w.write(p))); o.made++; o.size += it.size;
      } catch (e) { if (stop) break; if (e && e.name === 'QuotaExceededError') throw e; const t = textOf(e); if (!o.bad++) o.why = t; if (o.errors.length < 100) o.errors.push(t); if (e.all) break; }   // the other files are still unpacked
    }
    if (o.bad) o.error = o.bad + (o.bad === 1 ? ' file' : ' files') + ' could not be unpacked. ' + o.why; return o;
  }
  // Two files with the same ID. All of both is read: samples would miss a difference. 1 = the same content, 0 = not, -1 = could not be read
  async function pair(x) {
    try { const a = await source(x.a), b = await source(x.b); if (a.size !== b.size) return { i: x.i, eq: 0 }; for (let p = 0; p < a.size; p += 1 << 20) { if (stop) return { i: x.i, eq: -1 }; const [u, v] = await Promise.all([a, b].map(f => f.slice(p, p + (1 << 20)).arrayBuffer().then(y => new Uint8Array(y)))); if (u.length !== v.length) return { i: x.i, eq: -1 }; for (let k = 0; k < u.length; k++) if (u[k] !== v[k]) return { i: x.i, eq: 0 }; } return { i: x.i, eq: 1 }; }
    catch { return { i: x.i, eq: -1 }; }
  }
  // One DICOM file as pictures or as a film
  async function convert(x, m) {
    const f = await source(x), h = await headOf(f), rd = reader(f); if (!E.hasPicture(h)) return { i: x.i, none: true }; const n = E.frames(h), film = n > 1 && m.films, o = { i: x.i, made: 0, size: 0, film, out: [] };
    const one = async (blob, frame, ending) => { const p = E.pictureName(h, x.path.concat(x.name).join('\\'), { layout: m.layout, ids: m.ids, frame, ending }).split('/'); let name = p.pop(); if (x.nr > 1) name = E.numbered(name, x.nr); if (m.zip) o.out.push({ name: p.concat(name).join('/'), blob, crc: await crc(blob) }); else await save('target', p, name, false, put(blob)); o.made++; o.size += blob.size; };
    if (film) { const b = await E.film(h, rd, { max: m.max, stop: halt }); if (stop || !b) throw new Error('Stopped'); await one(b, 0, 'mp4'); return o; } for (let k = 0; k < n; k++) { if (stop) throw new Error('Stopped'); if (paused) await paused.p; const p = await E.picture(h, rd, { frame: k, max: m.max }); await one(m.ending === 'png' ? await E.png(p) : await E.jpg(p), k, m.ending); } return o;
  }
  // One image for the screen. The last file is remembered, so the next frame of a film is fast
  let seen = null; async function view(m) { const key = [m.x.src, ...m.x.path, m.x.name, m.x.size, m.x.time].join('/'); if (!seen || seen.key !== key || m.x.file && seen.file !== m.x.file) { roots = m.roots; dirs.clear(); const f = await source(m.x), h = await headOf(f); if (!E.hasPicture(h)) throw new Error('The file has no image'); seen = { key, file: m.x.file, h, rd: reader(f) }; } return E.picture(seen.h, seen.rd, { frame: m.frame, max: m.max }); }
  // Values of any tags, for a list
  async function pick(x, m) { const h = await headOf(await source(x)); if (!h.E.length) throw new Error(h.why); return { i: x.i, v: m.tags.map(t => h.str(t)) }; }
  async function work(m) {
    const done = [], run = { edit, copy, fix, pair, pick, look, repair, peek, convert }[m.t]; let at = performance.now(); const send = () => { if (done.length) postMessage({ t: 'saved', items: done.splice(0) }); at = performance.now(); };
    if (m.t === 'rows') { const rows = new Map(); let n = 0, bad = ''; await each(m.items, async x => { try { const h = await headOf(await source(x)); if (!h.E.length) throw new Error(h.why); const one = E.rowsOf(h); n++; E.mergeRows(rows, one); } catch (e) { bad = textOf(e); } }); postMessage({ t: 'saved', items: [{ rows, n, bad, count: m.items.length }] }); return; }
    await each(m.items, x => run(x, m).catch(e => ({ i: x.i, error: textOf(e), full: e && e.name === 'QuotaExceededError', gone: !!(e && e.gone), fit: !!(e && e.fit) })).then(r => { done.push(r); if (performance.now() - at > 200) send(); })); send();
  }
  onmessage = async e => {
    const m = e.data; if (m.t === 'stop') { stop = true; if (paused) { paused.go(); paused = null; } return; } if (m.t === 'pause') { if (m.on && !paused) { let go; const p = new Promise(r => go = r); paused = { p, go }; } else if (!m.on && paused) { paused.go(); paused = null; } return; }
    if (m.t === 'setup') { roots = m.roots || {}; atOnce = m.atOnce || 12; wait = m.wait || 60000; full = !!m.full; dirs.clear(); return; }
    if (m.t === 'view') { try { const p = await view(m); postMessage(p, [p.data.buffer]); } catch (x) { seen = null; postMessage({ error: textOf(x) }); } return; }
    let bad = ''; try { if (m.t === 'list') bad = await list(m); else if (m.t === 'files') await readMany(m.dir, m.items); else await work(m); } catch (x) { bad = textOf(x); } flush(); postMessage({ t: 'done', id: m.id, dir: m.dir, bad });
  };
}
