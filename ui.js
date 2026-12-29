'use strict';
// Small parts that every page uses: text, numbers, lists, questions and the log. Text is never read as HTML
const $ = id => document.getElementById(id), all = q => [...document.querySelectorAll(q)];
const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const num = n => Math.round(n).toLocaleString('en-US'), plural = (n, s) => n === 1 ? '1 ' + s : num(n) + ' ' + (/(study|copy)$/.test(s) ? s.slice(0, -1) + 'ies' : s + 's');
const size = b => { for (const u of ['bytes', 'KB', 'MB', 'GB']) { if (b < 1000) return (b < 10 && u !== 'bytes' ? b.toFixed(1) : b.toFixed(0)) + ' ' + u; b /= 1000; } return b.toFixed(1) + ' TB'; };
const span = s => s < 60 ? Math.max(0, Math.round(s)) + ' s' : s < 3600 ? Math.floor(s / 60) + ' min ' + Math.round(s % 60) + ' s' : Math.floor(s / 3600) + ' h ' + Math.floor(s % 3600 / 60) + ' min', two = n => String(n).padStart(2, '0'), stamp = (d, sec) => d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + (sec ? ':' + two(d.getSeconds()) : '');
const vis = (e, on) => { if (typeof e === 'string') e = $(e); e.hidden = !on; };
const cell = (text, cls) => { const s = make('span', 't' + (cls ? ' ' + cls : ''), text); s.title = text; return s; };
const fileCell = (folder, name) => { const s = make('span', 'file'); s.append(make('span', '', folder), make('b', '', name)); s.title = folder + name; return s; };

// A long path keeps its beginning and its end. All of it is shown when the pointer rests on it
const pathSize = new ResizeObserver(l => l.forEach(x => fitPath(x.target)));
function fitPath(e) { const p = e.title, most = Math.floor(e.clientWidth / 7.3); let t = p; if (most > 8 && p.length > most) { const a = Math.max(3, Math.floor(most * .4)), z = most - a - 5; let i = p.lastIndexOf(SEP, a), j = p.indexOf(SEP, p.length - z); if (i < 1) i = a; if (j < 0) j = p.length - z; t = p.slice(0, i) + '\\...' + (p[j] === SEP ? '' : '\\') + p.slice(j); } if (e.textContent !== t) e.textContent = t; }
function setPath(id, p) { const e = $(id); if (!e.watched) { e.watched = true; pathSize.observe(e); } if (e.title !== p) e.title = p; fitPath(e); }

// ---- a list that only draws the rows that can be seen
// cols: { t: heading, w: width, draw(row, i) -> node, by(row) -> value to sort by, hide }. set: { label, select: '' | 'one' | 'many', on(selected), head: false, cls(row) }
class Grid {
  constructor(id, cols, set = {}) {
    const el = this.el = $(id); this.cols = cols; this.set_ = set; this.rows = []; this.src = []; this.sel = new Set(); this.cur = this.from = -1; this.h = set.head === false ? 34 : 36; el.classList.add('grid'); if (set.head === false) el.classList.add('plain'); if (set.select) { el.classList.add('pick'); el.tabIndex = 0; } el.setAttribute('role', 'grid'); el.setAttribute('aria-label', set.label); if (set.select === 'many') el.setAttribute('aria-multiselectable', 'true');
    this.head = make('div', 'head'); this.head.setAttribute('role', 'row'); this.view = make('div', 'view'); this.body = make('div', 'body'); this.view.append(this.body); if (set.head !== false) el.append(this.head); el.append(this.view); this.view.tabIndex = -1; this.heads(); this.view.addEventListener('scroll', () => this.paint()); new ResizeObserver(() => this.paint(true)).observe(this.view);
    if (set.select) { this.body.addEventListener('mousedown', e => { const l = e.target.closest('.line'); if (!l || e.button || e.target.closest('input, button')) return; if (e.shiftKey) e.preventDefault(); this.pick(+l.dataset.i, e.shiftKey, e.ctrlKey || e.metaKey); }); el.addEventListener('keydown', e => this.key(e)); }
  }
  heads() {
    const c = this.cols.filter(x => !x.hide); this.el.style.setProperty('--cols', c.map(x => /fr$/.test(x.w) ? 'minmax(0, ' + x.w + ')' : x.w).join(' ')); this.el.style.setProperty('--min', c.reduce((n, x) => n + (/px$/.test(x.w) ? parseInt(x.w) : c.length < 3 ? 90 : 120), 0) + 'px');
    this.head.replaceChildren(...c.map(x => { const h = make(x.by ? 'button' : 'span', '', x.t + (this.by === x ? this.down ? ' ▾' : ' ▴' : '')); h.setAttribute('role', 'columnheader'); if (x.by) { h.setAttribute('aria-sort', this.by !== x ? 'none' : this.down ? 'descending' : 'ascending'); h.onclick = () => { this.down = this.by === x && !this.down; this.by = x; this.sort(); this.heads(); this.view.scrollTop = 0; this.paint(true); }; } return h; }));
  }
  show(k, on) { if (!!this.cols[k].hide === on) { this.cols[k].hide = !on; this.heads(); this.paint(true); } }
  sort() { const f = this.by && this.by.by; this.rows = this.src; if (!f) return; const k = Array.from(this.src, (r, i) => [f(r), i]), d = this.down ? -1 : 1; k.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0) * d || a[1] - b[1]); this.rows = k.map(x => this.src[x[1]]); }
  // keep: the same list with other values, so the place and what is selected stay
  set(rows, keep) { this.src = rows; this.sort(); if (!keep) { this.sel.clear(); this.cur = this.from = -1; this.view.scrollTop = 0; } this.el.setAttribute('aria-rowcount', rows.length); this.full = rows.length * this.h; this.body.style.height = Math.min(this.full, 12e6) + 'px'; this.paint(true); }
  pick(i, range, more) {
    if (i < 0 || i >= this.rows.length) return; if (this.set_.select === 'one') range = more = false; if (range && this.from >= 0) { if (!more) this.sel.clear(); for (let k = Math.min(i, this.from); k <= Math.max(i, this.from); k++) this.sel.add(this.rows[k]); } else if (more) { if (this.sel.has(this.rows[i])) this.sel.delete(this.rows[i]); else this.sel.add(this.rows[i]); this.from = i; } else { this.sel.clear(); this.sel.add(this.rows[i]); this.from = i; }
    this.cur = i; this.paint(true); if (this.set_.on) this.set_.on(this.sel);
  }
  key(e) {
    if (e.target.closest('input, button')) return; const page = Math.max(1, Math.floor(this.view.clientHeight / this.h) - 1), n = this.rows.length, to = { ArrowDown: this.cur + 1, ArrowUp: Math.max(0, this.cur - 1), PageDown: Math.min(n - 1, this.cur + page), PageUp: Math.max(0, this.cur - page), Home: 0, End: n - 1 }[e.key];
    if (e.key === 'a' && (e.ctrlKey || e.metaKey) && this.set_.select === 'many') { e.preventDefault(); this.rows.forEach(r => this.sel.add(r)); this.paint(true); if (this.set_.on) this.set_.on(this.sel); return; } if (to === undefined) return; e.preventDefault(); if (to >= n) return; this.pick(to, e.shiftKey, false); const y = to * this.h, v = this.view; if (this.full <= 12e6) { if (y < v.scrollTop) v.scrollTop = y; else if (y + this.h > v.scrollTop + v.clientHeight) v.scrollTop = y + this.h - v.clientHeight; }
  }
  paint(again) {
    const v = this.view, high = v.clientHeight, tall = Math.min(this.full || 0, 12e6), top = Math.max(0, v.scrollTop), k = tall > high && this.full > tall ? (this.full - high) / (tall - high) : 1, at = Math.min(top * k, Math.max(0, this.full - high)), a = Math.max(0, Math.floor(at / this.h) - 4), z = Math.min(this.rows.length, Math.ceil((at + high) / this.h) + 4); if (!again && a === this.a && z === this.z && k === 1) return; this.a = a; this.z = z;
    const f = document.createDocumentFragment(), c = this.cols.filter(x => !x.hide), was = document.activeElement, on = was && was.tagName === 'INPUT' && this.body.contains(was) ? { row: was.closest('.line').row, a: was.type === 'text' ? was.selectionStart : null, b: was.type === 'text' ? was.selectionEnd : null, k: [...was.closest('.line').children].findIndex(x => x.contains(was)) } : null; let back = null;
    for (let i = a; i < z; i++) { const r = this.rows[i], l = make('div', 'line' + (this.set_.cls ? ' ' + this.set_.cls(r) : '')); l.row = r; l.dataset.i = i; l.setAttribute('role', 'row'); l.setAttribute('aria-rowindex', i + 1); if (this.set_.select) l.setAttribute('aria-selected', String(this.sel.has(r))); for (const x of c) { const n = x.draw(r, i); n.setAttribute('role', 'gridcell'); l.append(n); } l.style.top = i * this.h - at + top + 'px'; if (on && on.row === r) back = l; f.append(l); }
    this.body.replaceChildren(f); this.head.style.paddingRight = v.offsetWidth - v.clientWidth + 'px'; if (back && back.children[on.k]) { const e = back.children[on.k].querySelector('input'); if (e) { e.focus({ preventScroll: true }); if (on.a !== null) e.setSelectionRange(on.a, on.b); } }
  }
}

// ---- questions. The answer is false, true, the text that was written, or 'other'
// o: { ok, no: false = only one button, other, text: start value of the field, check(text) -> what is wrong, bad: true = cannot be answered with OK }
function ask(title, lines, o = {}) {
  const d = $('ask'), i = $('ask-in'), err = $('ask-err'); $('ask-title').textContent = title; $('ask-text').replaceChildren(...[].concat(lines).filter(Boolean).map(l => {
    if (l instanceof Node) return l; const p = make('p'), m = /^(.*)(See the log)\.$/s.exec(l); if (!m) { p.textContent = l; return p; } const b = make('button', 'link', m[2]); b.onclick = () => { d.close(''); $('l-show').value = '1'; show('log'); }; p.append(m[1], b, '.'); return p;
  })); $('ask-yes').textContent = o.ok || 'OK'; $('ask-yes').disabled = !!o.bad; vis('ask-no', o.no !== false); vis('ask-alt', !!o.other); $('ask-alt').textContent = o.other || ''; vis(i, o.text !== undefined); i.value = o.text || ''; err.textContent = '';
  return new Promise(ok => {
    const yes = () => { if (o.bad) return; const w = o.check ? o.check(i.value) : ''; if (w) { err.textContent = w; return; } d.close('yes'); }; d.returnValue = ''; d.onclose = () => ok(d.returnValue === 'yes' ? o.text !== undefined ? i.value : true : d.returnValue === 'other' ? 'other' : false); $('ask-yes').onclick = yes; $('ask-no').onclick = () => d.close(''); $('ask-alt').onclick = () => d.close('other'); i.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); yes(); } }; i.oninput = () => { err.textContent = ''; };
    if (d.open) d.close(''); d.showModal(); if (o.text !== undefined) { i.focus(); i.select(); } else (o.no === false ? $('ask-yes') : $('ask-no')).focus();
  });
}
const say = (title, lines) => ask(title, lines, { no: false }), problem = e => { const t = e && e.message || String(e); logAdd('Error', t); return say('That did not work', t); };

// ---- the log. It never holds names of patients. It is saved in the work folder with the rest of the work
const logRows = [], deeds = [];
function logAdd(kind, text) { logRows.push({ time: stamp(new Date(), true), kind, text }); if (logRows.length > 100000) logRows.splice(0, 1000); if (typeof page !== 'undefined' && page === 'log') drawLog(); }

// ---- files that the user gets
const SAVE = { xlsx: ['Excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], csv: ['CSV', 'text/csv'], json: ['JSON', 'application/json'], txt: ['Text', 'text/plain'], zip: ['Zip', 'application/zip'] };
function download(blob, name) { const a = make('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 600000); }
// Asks where first, then makes the file. The answer is the name, or '' when nothing was saved
async function saveAs(name, get) {
  const ext = name.slice(name.lastIndexOf('.') + 1); if (!window.showSaveFilePicker) { const b = await get(); if (!b) return ''; download(b, name); return name; } let h; try { h = await showSaveFilePicker({ id: 'lists', suggestedName: name, types: [{ description: SAVE[ext][0], accept: { [SAVE[ext][1]]: ['.' + ext] } }] }); } catch (e) { if (e.name === 'AbortError') return ''; throw e; }
  if (cat && cat.root && await cat.root.resolve(h)) { try { if (h.remove && !(await h.getFile()).size) await h.remove(); } catch { } throw new Error('The DICOM folder is only read. Choose another folder.'); } const b = await get(); if (!b) return ''; const w = await h.createWritable(); await w.write(b); await w.close(); return h.name;
}
// The text of a small file that the user chooses, or null
function readText(accept) { const p = $('pickfile'); p.accept = accept; p.multiple = false; p.value = ''; return new Promise(ok => { p.oncancel = () => ok(null); p.onchange = async () => { const f = p.files[0]; ok(f ? { name: f.name, text: await f.text() } : null); }; p.click(); }); }
