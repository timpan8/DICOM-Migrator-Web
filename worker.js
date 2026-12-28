'use strict';
// Runs in several workers at the same time: lists folders, reads the beginning of files, saves copies.
// The page starts it as a blob, so that the worker follows the same Content-Security-Policy as the page.
function DicomWorker(E) {
  const AT_ONCE = 12, SPLIT = 200; let stop = false, running = 0; const waiting = [];
  const metas = new Map(), dirs = new Map(); let out = null, last = 0, timer = 0;
  const slot = () => running < AT_ONCE ? (running++, null) : new Promise(r => waiting.push(r)); const free = () => { const w = waiting.shift(); if (w) w(); else running--; };
  const fresh = () => ({ t: 'read', dir: [], name: [], size: [], time: [], kind: [], flag: [], meta: [], sop: [], why: [], metas: [], file: [] });
  function flush() { if (timer) { clearTimeout(timer); timer = 0; } if (out && out.name.length) { postMessage(out); } out = null; last = performance.now(); }
  function add(dir, name, size, time, h, file) {
    if (!out) out = fresh(); let m = -1; if (h.kind === E.Kind.Ok) { const v = h.meta(), k = v.join('\x1F'); m = metas.get(k); if (m === undefined) { m = metas.size; metas.set(k, m); out.metas.push(v); } }
    out.dir.push(dir); out.name.push(name); out.size.push(size); out.time.push(time); out.kind.push(h.kind); out.flag.push(h.kind === E.Kind.Ok && !h.hasMeta ? 1 : 0); out.meta.push(m); out.why.push(h.kind === E.Kind.Ok ? '' : h.why); if (file) out.file.push(file);
    if (h.kind === E.Kind.Ok) out.sop.push(...E.hash(h.sop())); else out.sop.push(0, 0, 0, 0);
    if (out.name.length >= 1000 || performance.now() - last > 150) flush(); else if (!timer) timer = setTimeout(flush, 200);
  }
  const reader = f => (a, b) => (a === 0 && b >= f.size ? f : f.slice(a, b)).arrayBuffer().then(x => new Uint8Array(x));
  async function readFile(dir, name, handle, file) {
    const h = new E.Head(); let size = 0, time = 0;
    try { const f = file || await handle.getFile(); size = f.size; time = f.lastModified; await h.load(size, reader(f)); h.verdict(); } catch (e) { h.bad(E.Kind.NoAccess, e && e.name === 'NotFoundError' ? 'The file is gone' : 'The file cannot be read'); }
    add(dir, name, size, time, h, file);
  }
  async function readMany(dir, items) { const all = []; for (const x of items) { if (stop) break; const w = slot(); if (w) await w; all.push(readFile(dir, x[0], x[1], x[2]).finally(free)); } await Promise.all(all); }
  async function list(m) {
    let sub = [], files = [], own = null, bad = '', found = 0;
    try {
      for await (const [name, h] of m.handle.entries()) {
        if (stop) break; if (h.kind === 'directory') { sub.push([name, h]); if (sub.length >= 500) { postMessage({ t: 'sub', dir: m.dir, sub }); sub = []; } continue; }
        if (/\.(dmtmp|dmnew|crswap)$/.test(name)) continue;   // left over after a power failure
        files.push([name, h]); found++; if (files.length >= SPLIT) { if (!own) own = files; else postMessage({ t: 'more', dir: m.dir, items: files }); files = []; }
      }
    } catch { bad = 'The folder cannot be read'; }
    if (sub.length) postMessage({ t: 'sub', dir: m.dir, sub }); postMessage({ t: 'found', n: found }); if (own) await readMany(m.dir, own); await readMany(m.dir, files); return bad;
  }

  // ---- saving
  async function folderOf(root, path, make) { let k = make ? '>' : '<', d = root; for (const p of path) { k += '/' + p; let n = dirs.get(k); if (!n) { n = await d.getDirectoryHandle(p, { create: make }); if (dirs.size > 5000) dirs.clear(); dirs.set(k, n); } d = n; } return d; }
  let roots = {};
  async function source(x) {
    let f = x.file; if (!f) { const d = await folderOf(roots[x.src], x.path, x.src === 'copies'); f = await (await d.getFileHandle(x.name)).getFile(); }
    if (x.src === 'root' && (f.size !== x.size || f.lastModified !== x.time)) throw new Error('The file has changed since the scan. Scan again'); return f;
  }
  const texts = { QuotaExceededError: 'The disk is full', NotAllowedError: 'The browser is not allowed to write here', NotFoundError: 'The file or folder is gone', NoModificationAllowedError: 'The file is locked', NotReadableError: 'The file cannot be read' };
  const textOf = e => e && texts[e.name] || (e && e.message) || String(e);
  // Writes a whole file. The browser writes to a temporary file first, so a file with the right name is always complete
  async function save(kind, path, name, blob, existed, test) {
    const d = await folderOf(roots[kind], path, true); let w = null, made = false;
    if (!existed) { let there = true; try { await d.getFileHandle(name); } catch (e) { if (e.name !== 'NotFoundError') throw e; there = false; } if (there) throw new Error('A file with this name is already there'); }
    try { const f = await d.getFileHandle(name, { create: true }); made = true; w = await f.createWritable(); await w.write(blob); await w.close(); w = null; const n = await f.getFile(); if (n.size !== blob.size) throw new Error('The copy is not complete'); if (test) await test(n); return true; }
    catch (e) { if (w) try { await w.abort(); } catch { } if (made && !existed) try { await d.removeEntry(name); } catch { } throw e; }
  }
  const T = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? c >>> 1 ^ 0xEDB88320 : c >>> 1; T[i] = c; }
  async function crc(blob) { let c = 0xFFFFFFFF; for (let p = 0; p < blob.size; p += 4 << 20) { const b = new Uint8Array(await blob.slice(p, p + (4 << 20)).arrayBuffer()); for (let i = 0; i < b.length; i++) c = c >>> 8 ^ T[(c ^ b[i]) & 255]; } return (c ^ 0xFFFFFFFF) >>> 0; }
  async function edit(x, rules, dry, zip) {
    const f = await source(x), h = new E.Head(); if (await h.load(f.size, reader(f)) !== E.Kind.Ok) throw new Error(h.why); const ch = E.plan(h, rules); if (!ch.length) return { i: x.i }; const head = E.build(h, ch);
    const o = { i: x.i, changes: ch, size: head.length + f.size - h.bodyStart }; if (dry) return o; const blob = new Blob([head, f.slice(h.bodyStart)]);
    const test = async n => { const c = new E.Head(); if (await c.load(n.size, reader(n)) !== E.Kind.Ok) throw new Error('The check of the new file failed: ' + c.why); for (const y of ch) if (c.str(y.tag) !== y.neu.replace(/^ +| +$/g, '')) throw new Error('The check of the new file failed: ' + E.show(y.tag)); o.meta = c.meta(); };
    if (zip) { await test(blob); o.blob = blob; o.crc = await crc(blob); } else await save('copies', x.path, x.name, blob, x.src === 'copies', test); return o;
  }
  async function copy(x, zip) { const f = await source(x); if (zip) return { i: x.i, blob: f, crc: await crc(f), size: f.size }; await save('sorted', x.to, x.as, f, false, null); return { i: x.i, size: f.size }; }
  async function work(m) {
    const done = [], all = []; let at = performance.now(); const send = () => { if (done.length) postMessage({ t: 'saved', items: done.splice(0) }); at = performance.now(); };
    for (const x of m.items) { if (stop) break; const w = slot(); if (w) await w; all.push((m.t === 'edit' ? edit(x, m.rules, m.dry, m.zip) : copy(x, m.zip)).catch(e => ({ i: x.i, error: textOf(e), full: e && e.name === 'QuotaExceededError' })).then(r => { done.push(r); free(); if (performance.now() - at > 200) send(); })); } await Promise.all(all); send();
  }
  onmessage = async e => {
    const m = e.data; if (m.t === 'stop') { stop = true; return; } if (m.t === 'roots') { roots = m.roots; dirs.clear(); return; }
    let bad = ''; try { if (m.t === 'list') bad = await list(m); else if (m.t === 'files') await readMany(m.dir, m.items); else await work(m); } catch (x) { bad = textOf(x); } flush(); postMessage({ t: 'done', dir: m.dir, bad });
  };
}
