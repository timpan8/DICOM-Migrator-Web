'use strict';
const $ = id => document.getElementById(id), all = q => [...document.querySelectorAll(q)];
const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };   // text is never read as HTML
const num = n => Math.round(n).toLocaleString('en-US'), plural = (n, s) => num(n) + ' ' + (n === 1 ? s : s.endsWith('y') ? s.slice(0, -1) + 'ies' : s + 's');
const room = b => b < 1e6 ? num(Math.ceil(b / 1e3)) + ' KB' : b < 1e9 ? (b / 1e6).toFixed(1) + ' MB' : (b / 1e9).toFixed(1) + ' GB';
const canSave = 'showDirectoryPicker' in window;
let cat = null, names = [], work = null, page = 'scan', busy = '', plan = null, rules = [], levels = ['Clinic', 'Patient ID', 'Study date', '(none)'], tab = 'all', view = null, tagRows = [], wake = null, sortP = null;

// ---- a list that only draws the rows that are visible
class Grid {
  constructor(el, head, draw) { this.el = el; this.draw = draw; this.rows = []; this.h = 36; const top = make('div', 'head'); for (const t of head) top.append(t instanceof Node ? t : make('span', t === 'Files' ? 'num' : t === '' ? 'how' : '', t)); this.body = make('div'); this.body.style.position = 'relative'; this.empty = make('div', 'empty'); el.append(top, this.empty, this.body); el.addEventListener('scroll', () => this.paint()); new ResizeObserver(() => this.paint()).observe(el); }
  set(rows, empty) { this.rows = rows; this.empty.textContent = empty || 'Nothing here'; this.empty.hidden = rows.length > 0; this.full = rows.length * this.h; this.body.style.height = Math.min(this.full, 12e6) + 'px'; this.paint(true); }
  paint(again) {
    const view = this.el.clientHeight, tall = Math.min(this.full || 0, 12e6), top = Math.max(0, this.el.scrollTop), k = tall > view && this.full > tall ? (this.full - view) / (tall - view) : 1, at = Math.min(top * k, Math.max(0, this.full - view)), a = Math.max(0, Math.floor(at / this.h) - 4), z = Math.min(this.rows.length, Math.ceil((at + view) / this.h) + 4); if (!again && a === this.a && z === this.z && k === 1) return; this.a = a; this.z = z;
    const f = document.createDocumentFragment(); for (let i = a; i < z; i++) { const r = this.draw(this.rows[i], i); r.classList.add('line'); r.style.top = i * this.h - at + top + 'px'; f.append(r); } this.body.replaceChildren(f);
  }
}
const cells = (...t) => { const r = make('div'); for (const x of t) { const s = make('span', '', x); s.title = x; r.append(s); } return r; };

// ---- dialog
function ask(title, text, yes, no) { const d = $('ask'); $('ask-title').textContent = title; $('ask-text').textContent = text; $('ask-yes').textContent = yes || 'OK'; $('ask-no').hidden = no === false; return new Promise(ok => { d.returnValue = ''; d.onclose = () => ok(d.returnValue === 'yes'); $('ask-yes').onclick = () => d.close('yes'); $('ask-no').onclick = () => d.close(''); d.showModal(); }); }
const say = (title, text) => ask(title, text, 'OK', false);
const problem = e => say('That did not work', e && e.message || String(e));

// ---- one job at a time
async function job(name, run) {
  if (busy) return; busy = name; $('stop').disabled = false; $('stopbar').hidden = name === 'Scanning'; try { wake = await navigator.wakeLock.request('screen'); } catch { wake = null; } refresh();
  try { return await run(); } catch (e) { await problem(e); } finally { busy = ''; $('stopbar').hidden = true; drawRules(); if (wake) wake.release().catch(() => { }); refresh(); }
}
const stopJob = () => { if (cat) cat.stop(); $('stop').disabled = true; $('stop-text').textContent = 'Stopping…'; };
function progress(bar, r) { const b = $(bar); b.hidden = false; b.max = r.total || 1; b.value = r.done; $('stop-text').textContent = busy + ': ' + num(r.done) + ' of ' + num(r.total); }

// ---- scan
async function choose() { if (busy) return; if (!canSave) { $('picker').value = ''; $('picker').click(); return; } let d; try { d = await showDirectoryPicker({ id: 'dicom', mode: 'read' }); } catch (e) { if (e.name !== 'AbortError') problem(e); return; } open(d); }
async function open(dir, files) {
  if (busy) return; if (dir && work && await mayWrite(dir, work)) work = null; if (cat && cat.where('changed').length && !await ask('Leave the changed files?', 'The copies are kept, but the page forgets which files were changed.', 'Continue')) return;
  cat = new Catalog(dir, files); names = []; plan = view = sortP = null; tagRows = []; const t0 = performance.now(); let last = 0; const c = cat; showTags();
  const show = () => { const s = (performance.now() - t0) / 1000; $('s-text').textContent = num(c.n) + ' files read' + (s > 1 ? ', ' + num(c.n / s) + ' per second' : ''); tiles(); };
  await job('Scanning', async () => { show(); await c.scan(() => { const now = performance.now(); if (now - last > 200) { last = now; show(); } }); const old = new Map(links); names = DM.suggest(c.clinicNames()); for (const r of names) if (old.has(r.name)) { r.clinic = old.get(r.name); r.how = 'Chosen'; } });
  const s = (performance.now() - t0) / 1000; $('s-text').textContent = (c.stopped ? 'Stopped. The numbers only cover the files that were read. ' : '') + plural(c.n, 'file') + ' read in ' + (s < 60 ? s.toFixed(1) + ' seconds' : Math.floor(s / 60) + ' min ' + Math.round(s % 60) + ' s') + (c.live.size ? ', ' + room(c.live.size) + ' of images' : ''); tiles(); refresh();
}
const links = new Map();   // what the user has decided, kept when the folder is scanned again
function tiles() {
  const t = cat.total || cat.live, end = !!cat.total && !busy, x = [['Images', t.images], ['Studies', t.studies], ['Patients', t.patients], ['Clinic names', cat.total ? names.length : undefined, 'Link names', 'clinics'], ['Broken files', t.broken, 'Show', 'broken'], ['Duplicates', t.dups, 'Show', 'dup'], ['Header missing', t.noMeta, 'Show', 'meta'], ['Without .dcm', t.noExt, 'Show', 'ext'], ['Archives', t.zips, 'Show', 'zip'], ['Not DICOM', t.others, 'Show', 'other']];
  $('tiles').replaceChildren(...x.map(([n, v, go, to]) => { const b = make(go ? 'button' : 'div', 'tile'); b.append(make('b', v ? '' : 'zero', v === undefined ? '–' : num(v)), make('span', '', n)); if (go) { b.disabled = !end || !v; if (end && v) b.append(make('span', 'go', go)); b.onclick = () => { if (to === 'clinics') show('clinics'); else { tab = to; show('files'); } }; } return b; }));
  const bad = $('s-bad'); bad.hidden = !cat.badDirs.length; if (cat.badDirs.length) bad.textContent = plural(cat.badDirs.length, 'folder') + ' could not be read: ' + cat.badDirs.slice(0, 5).map(d => d[0] || cat.name).join(', ') + (cat.badDirs.length > 5 ? '…' : '');
}

// ---- clinics
const clinicMap = () => { const m = new Map(); for (const r of names) { if (r.clinic && r.how !== 'Suggestion') m.set(r.name, r.clinic); } return m; };
const wrongNames = () => { const m = clinicMap(); for (const [k, v] of m) if (k === v) m.delete(k); return m; };
const box = make('input'); box.type = 'checkbox'; box.setAttribute('aria-label', 'Select all'); const picked = new Set();
const nameGrid = new Grid($('c-list'), [box, 'Name in the files', 'Files', 'Clinic', ''], r => {
  const l = make('div'), b = make('input'), i = make('input'); b.type = 'checkbox'; b.checked = picked.has(r); b.setAttribute('aria-label', 'Select ' + r.name); b.onchange = () => { if (b.checked) picked.add(r); else picked.delete(r); selection(); }; const n = make('span', r.name ? '' : 'muted', r.name || '(no name in the files)'); n.title = r.name;
  i.value = r.clinic; i.setAttribute('list', 'clinics'); i.setAttribute('aria-label', 'Clinic for ' + (r.name || 'files without a name')); i.disabled = !!busy; i.onchange = () => { link([r], i.value); }; l.append(b, n, make('span', 'num', num(r.files)), i, make('span', 'how ' + r.how, r.how)); return l;
});
box.onchange = () => { picked.clear(); if (box.checked) nameGrid.rows.forEach(r => picked.add(r)); drawNames(); };
function link(rows, clinic) { clinic = clinic.trim(); for (const r of rows) { r.clinic = clinic; r.how = clinic ? 'Chosen' : ''; links.set(r.name, clinic); } plan = sortP = null; drawNames(); }
function selection() { $('c-sel').hidden = !picked.size; $('c-count').textContent = plural(picked.size, 'name') + ' selected'; }
function drawNames() {
  const q = $('c-find').value.trim().toLowerCase(), s = names.filter(r => r.how === 'Suggestion').length; nameGrid.set(names.filter(r => (!$('c-only').checked || r.how === 'Suggestion') && (!q || r.name.toLowerCase().includes(q) || r.clinic.toLowerCase().includes(q))), cat && cat.total ? 'No names match' : 'Scan the files first');
  const cl = [...new Set(names.filter(r => r.how !== 'Suggestion' && r.clinic).map(r => r.clinic))].sort(); $('clinics').replaceChildren(...cl.slice(0, 1000).map(c => { const o = make('option'); o.value = c; return o; })); $('c-accept').disabled = !s; $('c-accept').textContent = s ? 'Accept ' + plural(s, 'suggestion') : 'Accept suggestions'; $('c-msg').textContent = names.length ? plural(names.length, 'name') + ' in ' + plural(cl.length, 'clinic') : ''; selection();
}

// ---- change tags
const HOWS = [['set', 'Set to'], ['replace', 'Replace text'], ['prefix', 'Add before'], ['suffix', 'Add after'], ['trim', 'Remove extra spaces'], ['empty', 'Empty']];
const editable = [...DM.DICT].filter(([t, x]) => !DM.locked(t, x[0]));
const tagText = t => DM.show(t) + ' ' + DM.nameOf(t);
function tagOf(s) { s = s.trim(); const t = DM.parseTag(s.slice(0, 9)) || DM.parseTag(s); if (t) return t; const x = editable.find(e => e[1][1].toLowerCase() === s.toLowerCase()); return x ? x[0] : 0; }
function drawRules() {
  $('g-rules').replaceChildren(...rules.map((r, k) => {
    const d = make('div', 'rule'), t = make('input'), h = make('select'), f = make('input'), v = make('input'), x = make('button', '', 'Remove'); t.setAttribute('list', 'tags'); t.placeholder = 'Tag'; t.value = r.tag; f.placeholder = 'Text to find'; f.value = r.find; v.placeholder = 'New value'; v.value = r.value; t.setAttribute('aria-label', 'Tag'); h.setAttribute('aria-label', 'Change'); f.setAttribute('aria-label', 'Text to find'); v.setAttribute('aria-label', 'New value'); for (const [a, b] of HOWS) { const o = make('option', '', b); o.value = a; h.append(o); } h.value = r.how;
    const look = () => { f.disabled = r.how !== 'replace'; v.disabled = r.how === 'trim' || r.how === 'empty'; }; look(); const on = () => { r.tag = t.value; r.how = h.value; r.find = f.value; r.value = v.value; look(); plan = null; drawChange(); }; for (const e of [t, h, f, v]) e.oninput = on; x.onclick = () => { rules.splice(k, 1); plan = null; drawRules(); drawChange(); }; d.append(t, h, f, v, x); return d;
  }));
}
function currentRules() {
  const o = [], m = wrongNames(); if ($('g-names').checked && m.size) o.push({ tag: 0x00080080, how: 'map', value: m });
  for (const r of rules) { if (!r.tag.trim()) continue; const t = tagOf(r.tag); if (!t) throw new Error('Unknown tag: ' + r.tag + '. Choose one in the list or write a number, for example 0010,0020.'); if (DM.locked(t, DM.dictVr(t) === 'UN' ? 'LO' : DM.dictVr(t))) throw new Error(tagText(t) + ' cannot be changed.'); const v = r.how === 'empty' || r.how === 'trim' ? '' : r.value, bad = r.how === 'set' ? DM.check(t, DM.dictVr(t), v) : ''; if (bad) throw new Error(bad); if (r.how === 'replace' && !r.find) throw new Error('Write the text to find for ' + tagText(t) + '.'); o.push({ tag: t, how: r.how, find: r.find, value: v }); } return o;
}
const diffGrid = new Grid($('g-list'), ['File', 'Tag', 'Before', 'After'], c => cells(cat.names[c.i], DM.nameOf(c.tag) || DM.show(c.tag), c.old || '(empty)', c.neu || '(empty)'));
function drawErrors(id, r) { $(id).replaceChildren(...(r ? r.errors.slice(0, 100) : []).map(e => make('li', '', (e[0] ? e[0] + ': ' : '') + e[1]))); }
function drawChange() {
  const m = wrongNames(); let n = 0; for (const r of names) if (m.has(r.name)) n += r.files; $('g-names-text').textContent = !names.length ? 'Scan the files first.' : m.size ? plural(m.size, 'name') + ' in ' + plural(n, 'file') + ' get the name of the clinic.' : 'All files already have the name of their clinic.';
  const some = ($('g-names').checked && m.size > 0) || rules.some(r => r.tag.trim()); $('g-test').disabled = !cat || !cat.total || !!busy || !some; $('g-save').disabled = !plan || !plan.changed || !!busy; $('g-save').textContent = canSave ? 'Save copies' + (work ? '' : '…') : 'Save copies as a zip file'; $('g-add').disabled = !!busy; $('g-names').disabled = !!busy; all('#g-rules input, #g-rules select, #g-rules button').forEach(e => { if (busy) e.disabled = true; });
  $('g-list').hidden = !plan || !plan.sample.length; if (plan) diffGrid.set(plan.sample); drawErrors('g-errors', plan); if (!busy) { $('g-bar').hidden = true; $('g-msg').textContent = plan ? (plan.stopped ? 'Stopped. ' : '') + plural(plan.changed, 'file') + ' will change, ' + room(plan.need) + ' is needed.' + (plan.failed ? ' ' + plural(plan.failed, 'file') + ' cannot be changed.' : '') : some ? 'Do a test run first. It changes nothing.' : ''; }
}
async function testRun() { let l; try { l = currentRules(); } catch (e) { return problem(e); } if (!l.length) return; plan = null; const r = await job('Test run', () => cat.edit(cat.where('ok'), l, true, false, s => progress('g-bar', s))); if (r) { r.rules = l; plan = r.stopped ? null : r; } drawChange(); if (r && r.stopped) $('g-msg').textContent = 'Stopped. Do the test run again.'; }
// Asks for a place to save the first time. The same folder is used everywhere
async function needWork() { if (!canSave || work) return true; return changeWork(); }
async function changeWork() { let d; try { d = await showDirectoryPicker({ id: 'work', mode: 'readwrite' }); if (await d.requestPermission({ mode: 'readwrite' }) !== 'granted') return false; const bad = await mayWrite(cat && cat.root, d); if (bad) { await say('Choose another folder', bad); return false; } } catch (e) { if (e.name !== 'AbortError') problem(e); return false; } work = d; refresh(); return true; }
async function copiesFolder() { if (canSave && !cat.copies) { cat.copies = await newFolder(work, 'Copies'); cat.copiesName = work.name + SEP + cat.copies.name; } }
function result(id, r, what, place) { $(id).textContent = (r.full ? 'The disk is full. ' : r.stopped ? 'Stopped. ' : '') + what + (place ? ' in ' + place : '') + '.' + (r.failed ? ' ' + plural(r.failed, 'file') + ' failed.' : ''); }
function download(blob, name) { const a = make('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 600000); }
async function saveCopies() {
  if (!plan || !await needWork() || !await ask('Save ' + plural(plan.changed, 'copy') + '?', 'The changed files are saved as copies' + (canSave ? ' in ' + (cat.copiesName || work.name + SEP + 'Copies') : ' in a zip file') + '. They need ' + room(plan.need) + '. The browser cannot see how much space is free.\nThe original files are not changed.', 'Save')) return;
  const l = plan.rules, hits = plan.hits, r = await job('Saving copies', async () => { await copiesFolder(); const x = await cat.edit(hits, l, false, !canSave, s => progress('g-bar', s)); if (!canSave && x.out.length) download(zipOf(x.out), 'Copies.zip'); return x; }); if (!r) return; plan = sortP = null; drawChange(); drawErrors('g-errors', r); result('g-msg', r, plural(r.changed, 'copy') + ' saved and checked', canSave ? cat.copiesName : '');
}

// ---- files and tags
const TABS = [['all', 'All'], ['broken', 'Broken'], ['dup', 'Duplicates'], ['meta', 'Header missing'], ['ext', 'Without .dcm'], ['zip', 'Archives'], ['other', 'Not DICOM'], ['changed', 'Changed']];
const fileGrid = new Grid($('f-list'), ['File', 'Status'], i => { const k = cat.kind[i], r = cells(cat.path(i), (cat.flag[i] & 4 ? 'Changed copy' : k >= 2 && k <= 5 && cat.why.get(i) || cat.what(i))); r.setAttribute('role', 'button'); r.tabIndex = 0; r.setAttribute('aria-selected', String(view && view.i === i)); r.onclick = () => openFile(i); r.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFile(i); } }; return r; });
let findT = 0;
function drawFiles() {
  const c = cat && cat.total; $('f-tabs').replaceChildren(...TABS.map(([k, n]) => { const l = c ? cat.where(k).length : 0; if (k !== 'all' && !l && k !== tab) return ''; const b = make('button', '', n + (c ? ' ' + num(l) : '')); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(k === tab)); b.onclick = () => { tab = k; drawFiles(); }; return b; }));
  const q = $('f-find').value.trim().toLowerCase(); let l = c ? cat.where(tab) : []; if (q) { const hit = new Map(), f = i => { const m = cat.kind[i] === 0 ? cat.tags(i) : null; if (cat.names[i].toLowerCase().includes(q) || cat.dirs[cat.dir[i]].toLowerCase().includes(q)) return true; if (!m) return false; let h = hit.get(m); if (h === undefined) { h = [m[11], m[12], m[7]].some(x => x.toLowerCase().includes(q)); hit.set(m, h); } return h; }; l = l.filter(f); }
  fileGrid.set(l, c ? 'No files match' : 'Scan the files first'); $('f-msg').textContent = c ? plural(l.length, 'file') : '';
}
async function openFile(i) {
  if (tagRows.some(r => r.value !== r.old) && !await ask('Leave without saving?', 'The changes in this file are not saved.', 'Leave')) return; view = { i }; fileGrid.paint(true); const h = new DM.Head(), mine = view; let f = null;
  try { f = await cat.open(i); await h.load(f.size, async (a, b) => new Uint8Array(await f.slice(a, b).arrayBuffer())); } catch { h.why = 'The file cannot be read'; h.E = []; } if (view !== mine) return; view.h = h; view.size = f ? f.size : 0; tagRows = [];
  h.E.forEach((e, k) => { if ((e.tag & 0xFFFF) === 0) return; const vr = h.vrOf(k), s = e.tag >>> 16 === 0x7FE0 ? '(image)' : vr === 'SQ' ? '(list of tags)' : h.at(k); tagRows.push({ tag: e.tag, vr, old: s, value: s, locked: DM.locked(e.tag, vr) || h.kind !== 0 || h.deflated }); }); showTags();
}
function showTags() {
  const h = view && view.h; $('t-foot').hidden = !h || h.kind !== 0 || h.deflated; if (!h) { $('t-head').textContent = 'Select a file to see its tags.'; $('t-list').replaceChildren(); return; }
  $('t-head').textContent = cat.path(view.i) + ', ' + room(view.size) + (h.why && h.kind ? '. ' + h.why : cat.flag[view.i] & 4 ? '. This is the changed copy' : ''); $('t-list').replaceChildren(...tagRows.map(r => {
    const d = make('div', 'tag'), w = make('span', 'was'); d.append(make('span', 'muted', DM.show(r.tag)), make('span', '', DM.nameOf(r.tag) || r.vr)); if (r.locked) { d.append(make('span', '', r.value)); return d; } const i = make('input'); i.value = r.value; i.setAttribute('aria-label', DM.nameOf(r.tag) || DM.show(r.tag));
    const look = () => { const bad = r.value === r.old ? '' : DM.check(r.tag, r.vr, r.value); r.bad = bad; w.classList.toggle('bad', !!bad); w.textContent = bad || (r.value === r.old ? '' : 'Was ' + (r.old || 'empty')); w.hidden = !w.textContent; tagButtons(); }; i.oninput = () => { r.value = i.value; look(); }; d.append(i, w); look(); return d;
  })); tagButtons();
}
function tagButtons() { const n = tagRows.filter(r => r.value !== r.old).length; $('t-save').disabled = !n || !!busy || tagRows.some(r => r.bad); $('t-undo').disabled = !n; $('t-save').textContent = canSave ? 'Save copy' + (work ? '' : '…') : 'Download copy'; }
async function saveFile() {
  const ch = tagRows.filter(r => r.value !== r.old); if (!ch.length || !await needWork()) return; const i = view.i, l = ch.map(r => ({ tag: r.tag, how: 'set', find: '', value: r.value })); if (!await ask('Save a copy?', ch.map(r => (DM.nameOf(r.tag) || DM.show(r.tag)) + ': ' + (r.old || '(empty)') + ' → ' + (r.value || '(empty)')).join('\n') + '\nThe original file is not changed.', 'Save')) return;
  const r = await job('Saving a copy', async () => { await copiesFolder(); return cat.edit([i], l, false, !canSave, null); }); if (!r) return; if (r.failed) return say('The copy was not saved', r.errors[0][1]); if (r.out.length) download(r.out[0].blob, cat.names[i]); plan = sortP = null; tagRows = []; drawFiles(); await openFile(i); $('f-msg').textContent = canSave ? 'Saved in ' + cat.copiesName : 'Saved as a download';
}

// ---- sort
const chosen = () => levels.filter(l => l !== '(none)');
function drawSort() {
  if (!$('o-levels').children.length) for (let k = 0; k < 4; k++) { const l = make('label', '', 'Folder ' + (k + 1)), s = make('select'); for (const x of ['(none)', ...DM.LEVELS]) s.append(make('option', '', x)); s.value = levels[k]; s.onchange = () => { levels[k] = s.value; sortP = null; drawSort(); }; l.append(s); $('o-levels').append(l); }
  all('#o-levels select').forEach(s => { s.disabled = !!busy; }); const c = cat && cat.total && !busy, l = chosen(); if (c && l.length && !sortP) sortP = cat.sortPlan(l, clinicMap()); const p = l.length ? sortP : null; if (busy) { $('o-go').disabled = true; return; }
  $('o-example').textContent = p && p.list.length ? [...p.to[0], p.as[0]].join(SEP) : '–'; $('o-count').textContent = p ? plural(p.list.length, 'image') + ' in ' + plural(p.folders, 'folder') + ', ' + room(p.bytes) : cat ? 'Choose at least one folder level' : 'Scan the files first'; $('o-go').disabled = !p || !p.list.length; $('o-go').textContent = canSave ? 'Copy' + (work ? '' : '…') : 'Save as a zip file'; $('o-bar').hidden = true;
}
async function sortNow() {
  const p = sortP; if (!p || !await needWork() || !await ask('Copy ' + plural(p.list.length, 'image') + '?', (canSave ? 'To a new folder named Sorted in ' + work.name : 'To a zip file') + '. The copies need ' + room(p.bytes) + '. The browser cannot see how much space is free.\nThe original files are not changed.', 'Copy')) return; let place = '';
  const r = await job('Copying', async () => { let t = null; if (canSave) { t = await newFolder(work, 'Sorted'); place = work.name + SEP + t.name; } else if (p.bytes > ZIP_MAX) throw new Error('A zip file can hold 4 GB. Choose a smaller folder.'); const x = await cat.sort(p, t, !canSave, s => progress('o-bar', s)); if (!canSave && x.out.length) download(zipOf(x.out), 'Sorted.zip'); return x; }); if (!r) return; drawErrors('o-errors', r); result('o-msg', r, plural(r.done - r.failed, 'image') + ' copied', place);
}

// ---- pages
function show(p) { page = p; for (const s of all('main > section')) s.hidden = s.id !== 'p-' + p; for (const b of all('nav [data-page]')) { if (b.dataset.page === p) { b.setAttribute('aria-current', 'page'); if (innerWidth <= 760) b.scrollIntoView({ block: 'nearest', inline: 'center' }); } else b.removeAttribute('aria-current'); } refresh(); document.querySelector('main').scrollTop = 0; }
function refresh() {
  const c = !!cat; $('start').hidden = c; $('result').hidden = !c; $('s-name').textContent = c ? cat.name : ''; $('s-bar').hidden = busy !== 'Scanning'; $('s-stop').hidden = busy !== 'Scanning'; $('s-again').hidden = $('s-other').hidden = busy === 'Scanning'; $('s-again').disabled = $('s-other').disabled = !!busy; $('s-next').hidden = !c || !cat.total || !cat.live.images; if (c && page === 'scan') tiles();
  for (const e of all('.where')) { const s = canSave ? e.closest('#p-sort') ? 'Sorted' : 'Copies' : ''; e.replaceChildren(!canSave ? 'Saved as a zip file. The original files are never changed.' : work ? 'Saved in ' + (s === 'Copies' && cat && cat.copiesName || work.name + SEP + s) + '. Nothing that is already there is overwritten. ' : 'You choose where to save. Subfolders and names stay the same as in the DICOM folder. '); if (s === 'Sorted' && !work) e.textContent = 'You choose where to save.'; if (work && !busy && !(cat && cat.copies)) { const b = make('button', '', 'Change folder…'); b.onclick = changeWork; e.append(b); } }
  if (page === 'clinics') { $('c-link').disabled = !!busy; drawNames(); } if (page === 'change') drawChange(); if (page === 'files') { drawFiles(); tagButtons(); } if (page === 'sort') drawSort(); $('e-go').disabled = !c || !cat.total || !!busy;
}
function theme(d) { document.documentElement.classList.toggle('dark', d); $('theme').textContent = d ? 'Light mode' : 'Dark mode'; }

function begin() {
  let t = null; try { t = localStorage.getItem('dicom-migrator-theme'); } catch { } const m = matchMedia('(prefers-color-scheme: dark)'); theme(t ? t === 'dark' : m.matches); m.onchange = () => { if (!t) theme(m.matches); }; $('theme').onclick = () => { t = document.documentElement.classList.contains('dark') ? 'light' : 'dark'; theme(t === 'dark'); try { localStorage.setItem('dicom-migrator-theme', t); } catch { } };
  for (const b of all('[data-page]')) b.onclick = () => show(b.dataset.page); for (const b of all('[data-go]')) b.onclick = () => show(b.dataset.go); $('fallback').hidden = canSave; $('drophint').hidden = !canSave; $('choose').onclick = $('s-other').onclick = choose; $('s-stop').onclick = $('stop').onclick = stopJob; $('s-next').onclick = () => show('clinics');
  $('s-again').onclick = () => { if (cat.root) open(cat.root); else choose(); }; $('picker').onchange = () => { const f = [...$('picker').files]; if (f.length) open(null, f); else say('No files', 'The folder is empty.'); };
  $('c-find').oninput = drawNames; $('c-only').onchange = drawNames; $('c-accept').onclick = () => { for (const r of names) if (r.how === 'Suggestion') { r.how = 'Chosen'; links.set(r.name, r.clinic); } plan = sortP = null; drawNames(); }; $('c-link').onclick = () => { if (!$('c-name').value.trim()) return $('c-name').focus(); const l = [...picked]; picked.clear(); box.checked = false; link(l, $('c-name').value); $('c-name').value = ''; }; $('c-name').onkeydown = e => { if (e.key === 'Enter') $('c-link').click(); };
  $('tags').replaceChildren(...editable.map(([t]) => { const o = make('option'); o.value = tagText(t); return o; })); $('g-names').onchange = () => { plan = null; drawChange(); }; $('g-add').onclick = () => { rules.push({ tag: '', how: 'set', find: '', value: '' }); drawRules(); $('g-rules').lastChild.firstChild.focus(); }; $('g-test').onclick = testRun; $('g-save').onclick = saveCopies;
  $('f-find').oninput = () => { clearTimeout(findT); findT = setTimeout(drawFiles, 200); }; $('t-undo').onclick = () => { tagRows = tagRows.filter(r => !r.added); for (const r of tagRows) r.value = r.old; showTags(); }; $('t-save').onclick = saveFile;
  $('t-add').onclick = () => { const x = tagOf($('t-new').value), vr = DM.dictVr(x) === 'UN' ? 'LO' : DM.dictVr(x); if (!x || DM.locked(x, vr)) return say('This tag cannot be added', 'Choose one in the list or write a number, for example 0010,0020.'); if (!tagRows.some(r => r.tag === x)) { tagRows.push({ tag: x, vr, old: '', value: '', added: true, locked: false }); tagRows.sort((a, b) => a.tag - b.tag); } $('t-new').value = ''; showTags(); $('t-list').children[tagRows.findIndex(r => r.tag === x)].querySelector('input')?.focus(); };
  $('o-go').onclick = sortNow; $('e-go').onclick = () => { try { const w = document.querySelector('[name=what]:checked').value, f = $('e-fmt').value, r = cat.list(w, f, clinicMap()); download(r.blob, 'DICOM ' + w + '.' + f); $('e-msg').textContent = plural(r.rows, 'row') + ' saved.'; } catch (e) { problem(e); } };
  addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drop'); }); addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
  addEventListener('drop', async e => { e.preventDefault(); document.body.classList.remove('drop'); if (busy) return; const x = [...e.dataTransfer.items].find(i => i.kind === 'file'); if (!x) return; if (!x.getAsFileSystemHandle || !canSave) return say('Use the button', 'This browser cannot read a folder that is dropped here.'); try { const h = await x.getAsFileSystemHandle(); if (h.kind !== 'directory') return say('Drop a folder', 'This is a single file.'); show('scan'); await open(h); } catch (x) { problem(x); } });
  addEventListener('beforeunload', e => { if (busy || (cat && cat.total && cat.n)) e.preventDefault(); }); if (navigator.serviceWorker && location.protocol.startsWith('http')) navigator.serviceWorker.register(safeUrl.createScriptURL('sw.js')).catch(() => { }); drawRules(); show('scan');
}
if (top === self) begin(); else document.body.replaceChildren(make('p', '', 'DICOM Migrator does not run inside another page.'));
