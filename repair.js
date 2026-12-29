'use strict';
// Finds out what is wrong with a file and how it can be made whole again. A translation of Medic and JpegEnd in the Windows program, with the same rules and texts, and the new files are the same byte for byte.
// Adds its functions to E, which is what DicomEngine() gives. Never changes anything itself, and when it is not certain the file is refused
function DicomRepair(E) {
  const { join, ascii, trim, Latin, LONG, UNKNOWN, isDate, charset } = E.base, { Kind, Head, nameOf, dictVr, show } = E;
  // What is wrong with a file. Several can be true at once. Lost: cannot be repaired
  const ILL = { Header: 1, Ext: 2, Tags: 4, Format: 8, Ids: 16, Junk: 32, Cut: 64, Lost: 128 };
  const MARK = 'INCOMPLETE IMAGE', IMP = '1.2.840.10008.1.2', EXP = '1.2.840.10008.1.2.1', BIG = '1.2.840.10008.1.2.2', DEFL = '1.2.840.10008.1.2.1.99', TOP = 16 << 20;   // TOP: so much of a damaged file is read at most to find the image
  const code = s => s.charCodeAt(0) << 8 | s.charCodeAt(1), table = s => { const t = new Uint8Array(65536); for (const x of s.split(' ')) t[code(x)] = 1; return t; }, vrText = v => String.fromCharCode(v >> 8, v & 255);
  const known = table('AE AS AT CS DA DS DT FD FL IS LO LT OB OD OF OL OV OW PN SH SL SQ SS ST SV TM UC UI UL UN UR US UT UV'), text = table('AE AS CS DA DS DT IS LO LT PN SH ST TM UC UI UR UT'), longText = table('LT ST UT'), UN = code('UN'), OB = code('OB'), OW = code('OW'), SQ = code('SQ'), UI = code('UI'), DA = code('DA');
  const name = t => nameOf(t) || show(t), num = n => String(n).replace(/\B(?=(\d{3})+$)/g, ','), u32 = (b, p, big) => (big ? b[p] << 24 | b[p + 1] << 16 | b[p + 2] << 8 | b[p + 3] : b[p] | b[p + 1] << 8 | b[p + 2] << 16 | b[p + 3] << 24) >>> 0;
  const size = n => { if (n < 100000) return num(n) + ' bytes'; if (n >= 9950000) return num(Math.floor((n + 500000) / 1e6)) + ' MB'; const t = Math.floor((n + 50000) / 100000); return Math.floor(t / 10) + '.' + t % 10 + ' MB'; };
  const bytesOf = s => { const o = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); o[i] = c < 128 ? c : 63; } return o; }, pad = (v, c) => { const o = new Uint8Array(v.length + 1); o.set(v); o[v.length] = c; return o; }, even = s => { const d = bytesOf(s); return d.length & 1 ? pad(d, 0) : d; };
  const CLOSE = [0xFE, 0xFF, 0xDD, 0xE0, 0, 0, 0, 0], EMPTY = [0xFE, 0xFF, 0, 0xE0, 0, 0, 0, 0], CHANGED = 'The file was changed by another program', FAILED = 'The check of the new file failed';
  const white = /^[\t-\r \x85\xA0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+|[\t-\r \x85\xA0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+$/g;
  // Capital letters as Windows makes them: always one for one, so made IDs are the same as those of the Windows program
  const upper = s => { let o = ''; for (const c of s) { const k = c.codePointAt(0); if (k === 0x131) { o += c; continue; } if (k >= 0x1F80 && k < 0x1FB0 && !(k & 8)) { o += String.fromCodePoint(k + 8); continue; } if (k === 0x1FB3 || k === 0x1FC3 || k === 0x1FF3) { o += String.fromCodePoint(k + 9); continue; } const u = c.toUpperCase(); o += u.length === c.length ? u : c; } return o; };

  // SHA-256 in pieces. The one in browsers wants everything at once, and a file may be hundreds of MB
  const K = new Int32Array(64), H0 = new Int32Array(8); { let n = 0; const part = x => (x - Math.floor(x)) * 4294967296 | 0; for (let p = 2; n < 64; p++) { let prime = true; for (let d = 2; d * d <= p; d++) if (p % d === 0) { prime = false; break; } if (!prime) continue; if (n < 8) H0[n] = part(Math.sqrt(p)); K[n++] = part(Math.cbrt(p)); } }
  class Sha {
    constructor() { this.h = Int32Array.from(H0); this.w = new Int32Array(64); this.rest = new Uint8Array(64); this.k = 0; this.n = 0; }
    add(b) { let p = 0; this.n += b.length; if (this.k) { const c = Math.min(64 - this.k, b.length); this.rest.set(b.subarray(0, c), this.k); this.k += c; p = c; if (this.k < 64) return this; this.block(this.rest, 0); this.k = 0; } for (; p + 64 <= b.length; p += 64) this.block(b, p); if (p < b.length) { this.rest.set(b.subarray(p)); this.k = b.length - p; } return this; }
    block(b, p) {
      const w = this.w, h = this.h; for (let i = 0; i < 16; i++, p += 4) w[i] = b[p] << 24 | b[p + 1] << 16 | b[p + 2] << 8 | b[p + 3]; for (let i = 16; i < 64; i++) { const x = w[i - 15], y = w[i - 2]; w[i] = w[i - 16] + w[i - 7] + ((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ x >>> 3) + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ y >>> 10) | 0; }
      let a = h[0], c = h[1], d = h[2], e = h[3], f = h[4], g = h[5], i = h[6], j = h[7]; for (let k = 0; k < 64; k++) { const t = j + ((f >>> 6 | f << 26) ^ (f >>> 11 | f << 21) ^ (f >>> 25 | f << 7)) + (f & g ^ ~f & i) + K[k] + w[k] | 0, u = ((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & c ^ a & d ^ c & d) | 0; j = i; i = g; g = f; f = e + t | 0; e = d; d = c; c = a; a = t + u | 0; }
      h[0] += a; h[1] += c; h[2] += d; h[3] += e; h[4] += f; h[5] += g; h[6] += i; h[7] += j;
    }
    end() { const n = this.n, z = new Uint8Array((this.k < 56 ? 64 : 128) - this.k); z[0] = 0x80; const v = new DataView(z.buffer); v.setUint32(z.length - 8, Math.floor(n / 536870912)); v.setUint32(z.length - 4, n * 8 >>> 0); this.add(z); const o = new Uint8Array(32), d = new DataView(o.buffer); this.h.forEach((x, i) => d.setInt32(4 * i, x)); return o; }
  }
  // The same words always give the same ID, on every computer
  function newUid(...from) { const d = new Sha().add(new TextEncoder().encode('DICOM Migrator repair 1\n' + from.join('\n'))).end(); d[6] = d[6] & 15 | 0x80; d[8] = d[8] & 63 | 128; let v = 0n; for (let i = 0; i < 16; i++) v = v << 8n | BigInt(d[i]); return '2.25.' + v; }

  // ---- a quick look at every image during the scan
  const isId = t => t === 0x00080016 || t === 0x00080018 || t === 0x0020000D || t === 0x0020000E;
  function uid(b, p, n) { if (!n || n > 64) return false; for (let i = p; i < p + n; i++) if (b[i] !== 46 && (b[i] < 48 || b[i] > 57)) return false; return b[p] !== 46 && b[p + n - 1] !== 46; }
  const valid = s => uid(bytesOf(s), 0, s.length);
  // 2020.01.02 as 20200102, "" when it is not such a date
  function oldDate(b, p) { if (b[p + 4] !== b[p + 7] || (b[p + 4] !== 46 && b[p + 4] !== 45 && b[p + 4] !== 47)) return ''; const s = ascii(b, p, p + 4) + ascii(b, p + 5, p + 7) + ascii(b, p + 8, p + 10); return isDate(s) ? s : ''; }
  // What is wrong with one tag: 0 nothing, 1 characters that are not allowed, 2 odd length, 3 wrong type, 4 the old way to write a date, 5 an ID that is not valid
  function flaw(b, tag, vr, p, len, expl) {
    const g = tag >>> 16; if (g & 1 || g < 8 || g >= 0x7FE0 || len === UNKNOWN || !(tag & 0xFFFF)) return 0; let v = vr;
    if (!expl) { const dict = dictVr(tag); if (dict === 'UN') return len & 1 ? 2 : 0; v = code(dict); }
    else if (v !== UN && (!known[v] || text[v] || v === OB || v === OW)) { const d = code(dictVr(tag)); if (d !== UN && d !== v && text[d] && (text[v] || !known[v] || v === OB || v === OW)) return 3; if (!known[v]) return 3; }
    if (text[v] && len > 0) {
      let q = p + len; while (q > p && (b[q - 1] === 0 || b[q - 1] === 32)) q--; const lt = longText[v]; for (let i = p; i < q; i++) { const c = b[i]; if (c < 32 && c !== 27 && !(lt && (c === 9 || c === 10 || c === 12 || c === 13))) return 1; }
      if (v === UI && q > p && isId(tag) && !uid(b, p, q - p)) return 5; if (v === DA && q - p === 10 && oldDate(b, p)) return 4;
    }
    return len & 1 && (text[v] || v === OB || v === UN) ? 2 : 0;
  }
  function none(h, t) { const i = h.find(t); if (i < 0) return true; const e = h.E[i]; if (!e.len || e.len === UNKNOWN) return true; for (let k = e.val; k < e.end; k++) if (h.B[k] !== 0 && h.B[k] !== 32) return false; return true; }
  // Is there something in the tags that can be repaired? Only what is already in memory, so it costs nothing
  function flawed(h) { if (h.deflated) return false; if (h.hasMeta && h.find(0x00020010) < 0) return true; for (const e of h.E) if (e.pos >= h.dataStart && flaw(h.B, e.tag, e.vr, e.val, e.len, h.explicit)) return true; return none(h, 0x00080018) || none(h, 0x0020000D) || none(h, 0x0020000E); }
  // The image was filled out by this program and is not complete
  function incomplete(h) { const i = h.find(0x00204000); if (i < 0 || h.E[i].len < MARK.length) return false; for (let k = 0; k < MARK.length; k++) if (h.B[h.E[i].val + k] !== MARK.charCodeAt(k)) return false; return true; }

  // Reads small parts of the file. What is in memory is used first, and a little more than needed is read, so that many small pieces after each other are quick. An error from the disk is marked, because it says nothing about the file
  function reader(len, read, h) {
    let near = new Uint8Array(0), at = 0; const disk = async (a, e) => { try { return await read(a, e); } catch (x) { throw Object.assign(new Error('The file cannot be read'), { disk: true, cause: x }); } };
    return async (from, count, ahead) => {
      const to = Math.min(len, from + count); if (to <= from) return new Uint8Array(0); if (h && !h.deflated && to <= h.N) return h.B.subarray(from, to); if (from >= at && to <= at + near.length) return near.subarray(from - at, to - at);
      if (!ahead) return disk(from, to); near = await disk(from, Math.min(len, from + Math.max(count, 4096))); at = from; return near.subarray(0, to - from);
    };
  }
  // The pieces of a compressed image: place, length that is there and length that it should have. end: after the last whole piece, or after the end mark when cut is false. good: false = what follows is not a piece
  async function items(get, p, len) {
    const l = []; while (true) {
      const no = good => ({ l, end: p, cut: true, good }); if (p + 8 > len) return no(true); const t = await get(p, 8, true); if (t.length < 8) return no(true); const tag = ((t[0] | t[1] << 8) << 16 | t[2] | t[3] << 8) >>> 0, n = u32(t, 4);
      if (tag === 0xFFFEE0DD) return { l, end: p + 8, cut: false, good: true }; if (tag !== 0xFFFEE000) return no(false); if (p + 8 + n > len) { l.push([p, len - p - 8, n]); return no(true); } l.push([p, n, n]); p += 8 + n; if (l.length > 5000000) return { l, end: p - 8 - n, cut: true, good: false };
    }
  }
  // Is everything after the image tags or zeros? good: how far it is
  async function after(get, p, len, expl, big) {
    let good = p; const no = () => ({ ok: false, good }); while (p < len) {
      let b = await get(p, 4096); const n = b.length; if (b.every(x => !x)) { for (let q = p + n; q < len; q += b.length) { b = await get(q, 1 << 20); if (!b.length) break; if (!b.every(x => !x)) return no(); } return { ok: true, good }; }
      if (n < 8) return no(); const g = big ? b[0] << 8 | b[1] : b[0] | b[1] << 8; if (g < 0x7FE0 || g === 0xFFFE) return no(); let v = p + 8, l;
      if (expl) { const vr = b[4] << 8 | b[5]; if (!known[vr]) return no(); if (LONG.has(vr)) { if (n < 12) return no(); l = u32(b, 8, big); v = p + 12; } else l = big ? b[6] << 8 | b[7] : b[6] | b[7] << 8; } else l = u32(b, 4, big);
      if (l === UNKNOWN || v + l > len) return no(); p = good = v + l;
    } return { ok: true, good };
  }
  async function endOf(h, get) {
    if (h.fileLen - h.pixelPos >= 8) { const t = h.tail && h.tail.length >= 8 ? h.tail.subarray(-8) : await get(h.fileLen - 8, 8); if (t.length === 8 && CLOSE.every((c, i) => t[i] === c)) return h.fileLen; }   // nearly always. tail: the end of the file, when checkEnd has already read it
    const x = await items(get, h.pixelPos, h.fileLen); return x.cut ? -1 : x.end;
  }
  // Bytes after the image that are neither tags nor empty. Reads only when there is something after it
  async function extra(h, read) { if (h.deflated || h.pixelPos <= 0) return false; const get = reader(h.fileLen, read, h), end = h.pixelLen === UNKNOWN ? await endOf(h, get) : h.pixelPos + h.pixelLen; if (end <= 0 || end >= h.fileLen) return false; return !(await after(get, end, h.fileLen, h.explicit, h.big)).ok; }

  // ---- one file at a time
  const PIXEL = t => t === 0x7FE00010 || t === 0x7FE00008 || t === 0x7FE00009, USUAL = new Set([8, 0x10, 0x12, 0x14, 0x18, 0x20, 0x22, 0x28, 0x32, 0x38, 0x3A, 0x40, 0x42, 0x44, 0x46, 0x48, 0x50, 0x54, 0x60, 0x62, 0x68, 0x70, 0x72, 0x88, 0x100, 0x400, 0x2050, 0x3006, 0x4008, 0x5200, 0x5400]), usual = g => USUAL.has(g) || (g & 0xFF00) === 0x6000;
  const family = t => /\.4\.8[01]$/.test(t) ? 'jls' : /\.4\.9[0-3]$/.test(t) ? 'j2k' : t === '1.2.840.10008.1.2.5' ? 'rle' : t.startsWith('1.2.840.10008.1.2.4.5') || t.endsWith('.4.70') ? 'jpeg' : t;
  const kindOf = t => t === 0x00080018 ? 'image' : t === 0x0020000D ? 'study' : t === 0x0020000E ? 'series' : 'SOP class', bit = (tag, pos) => ({ tag, vr: 0, pos, val: 0, end: 0, len: 0, neu: null, as: '' });   // neu: another value. as: another VR
  const strict = () => { throw new Error('The tags cannot be understood'); }, fresh = () => ({ ill: 0, problem: '', detail: '', after: '', why: '', can: false, part: false, same: true, ask: false, whole: false, parts: [], head: null, tail: [], from: 0, take: 0, fill: 0, with: 0, pixelAt: -1, pixelTake: 0, pixelLen: 0, sop: '', was: '', ts: '', marked: false });
  const problem = i => i & ILL.Cut ? 'Cut off' : i & ILL.Lost ? 'Damaged' : i & ILL.Format ? 'Wrong format in the header' : i & ILL.Tags ? 'Damaged tags' : i & ILL.Ids ? 'Missing ID' : i & ILL.Junk ? 'Extra data at the end' : i & ILL.Header ? 'Missing header' : 'No .dcm in the name';
  function say(x, i, detail, then) { x.ill |= i; if (detail) x.detail = x.detail ? x.detail + '. ' + detail : detail; if (then) x.after = x.after ? x.after + '. ' + then : then; }

  class Medic {
    constructor(len, read, rel, studyOf) { this.h = new Head(); this.len = len; this.read = read; this.get = reader(len, read, this.h); this.rel = rel; this.studyOf = studyOf; this.x = fresh(); this.ts = this.mClass = this.mSop = ''; this.first = 0; this.reread = this.bot = this.expl = this.big = this.more = false; this.set(''); }
    set(t) { this.ts = t; this.big = t === BIG; this.expl = t !== IMP; this.l = []; this.lost = []; this.said = []; this.pix = null; this.spots = 0; }
    say(i, detail, then) { say(this.x, i, detail, then); }
    lose(why) { const x = this.x; x.ill |= ILL.Lost; if (this.first === Kind.CutOff) x.ill |= ILL.Cut; x.detail = this.h.why || x.detail; x.why = why; }
    async run() {
      const h = this.h, x = this.x; let k = await h.load(this.len, this.read); if (k === Kind.Ok) k = await h.checkEnd(this.read); this.first = k; this.b = h.B; this.n = h.N; const why = h.why;
      if (k === Kind.NoAccess) return this.lose(why); if (k === Kind.Empty) return this.lose('There is nothing in the file'); if (k === Kind.Zip || k === Kind.NotDicom) return this.lose('This is not a DICOM file');
      if (h.deflated || h.ts === DEFL) { if (k !== Kind.Ok) return this.lose('All of the file is compressed in one piece, so a damaged file of this kind cannot be opened'); if (!h.str(0x0020000D) || !h.str(0x0020000E)) return this.lose('All of the file is compressed in one piece. The program does not change files of this kind'); return; }
      const image = h.E.length > 0 && h.pixelPos > 0 && h.E[h.E.length - 1].val === h.pixelPos && !h.guessed;
      if (k === Kind.Ok || image) { this.ts = h.ts; this.expl = h.explicit; this.big = h.big; for (const e of h.E) { if (e.pos < h.dataStart) continue; const p = { ...bit(e.tag, e.pos), vr: e.vr, len: e.len, val: e.val, end: e.end }; this.l.push(p); if (h.pixelPos > 0 && e.val === h.pixelPos) this.pix = p; } }
      else if (!await this.rebuild(why)) { if (k === Kind.CutOff) x.ill |= ILL.Cut; if (k === Kind.CutOff && this.l.length) x.why = 'The file ends before the image begins'; return; }
      x.was = this.str(0x00080018); if (!this.clean()) return; if (!await this.ids()) return; if (!this.pix) { if (!this.str(0x00080060)) return this.lose('It has neither an image nor a type of examination, so nobody knows what it is'); if (k === Kind.CutOff) return this.lose('The file ends before the image begins'); }
      if (!await this.body()) return; if (h.hasMeta && !this.reread && h.find(0x00020010) < 0) this.say(ILL.Header, 'The header does not say how the file is stored', 'The header is written again'); if (!h.hasMeta && !this.reread) this.say(ILL.Header, !x.ill ? 'The file has no DICOM file header' : '', 'The header is added'); if (x.ill) this.build();
    }
    find(t) { return this.l.find(p => p.tag === t) || null; }
    str(t) { const p = this.find(t); return !p ? '' : trim(p.neu ? ascii(p.neu, 0, p.neu.length) : p.len === UNKNOWN ? '' : ascii(this.b, p.val, p.end)); }
    raw(t) { const p = this.find(t); return !p || (p.len === UNKNOWN && !p.neu) ? '' : trim(p.neu ? Latin.read(p.neu, 0, p.neu.length) : Latin.read(this.b, p.val, p.end)); }
    u16(p) { const b = this.b; return this.big ? b[p] << 8 | b[p + 1] : b[p] | b[p + 1] << 8; }
    u32(p) { return u32(this.b, p, this.big); }
    tag(p) { return (this.u16(p) << 16 | this.u16(p + 2)) >>> 0; }
    us(t) { const p = this.find(t); return !p || p.len < 2 || p.len === UNKNOWN ? 0 : this.u16(p.val); }
    // Whole numbers of 64 bits, as in the Windows program, because the text may hold any number
    frames() { const m = /^[\t-\r ]*([+-]?\d+)[\t-\r ]*\0*$/.exec(this.str(0x00280008).split('\\')[0]), v = m ? BigInt(m[1].replace('+', '')) : 1n; return v > 0n && v < 1n << 63n ? v : 1n; }
    // The bytes that a picture without compression must have. 0 = the tags do not say
    expect() { const w = v => BigInt.asIntN(64, v), s = BigInt(this.us(0x00280100)); let a = w(BigInt(this.us(0x00280010) * this.us(0x00280011) * Math.max(1, this.us(0x00280002))) * this.frames()); if (this.str(0x00280004) === 'YBR_FULL_422') a = w(a / 3n * 2n); return Number(s === 1n ? w(a + 7n) / 8n : w(a * ((s + 7n) / 8n))); }

    // ---- a file whose tags or header cannot be read as they are: the way to read it that fits all of the file is looked for
    async rebuild(why) {
      const x = this.x; while (true) {
        this.more = false; this.set(this.ts); if (await this.attempt(why)) return true;
        if (!this.more || this.n >= this.len || this.n >= TOP) { x.ill |= ILL.Lost; x.detail = why; if (!x.why) x.why = 'What comes after the damage cannot be found'; return false; } x.why = ''; x.ill = 0; x.detail = x.after = '';
        const want = Math.min(this.len, Math.max(1 << 20, Math.min(TOP, this.n * 4))); this.b = join([this.b.subarray(0, this.n), await this.get(this.n, want - this.n)]); this.n = this.b.length; if (this.n < want) throw Object.assign(new Error(CHANGED), { disk: true });   // more of the file is needed to be sure
      }
    }
    async attempt(why) {
      const b = this.b, n = this.n, x = this.x; let own = '', start = 0, p = 0, meta = true; this.reread = false; if (n >= 132 && b[128] === 0x44 && b[129] === 0x49 && b[130] === 0x43 && b[131] === 0x4D) p = 132; else if (n > 4 && b[0] === 0x44 && b[1] === 0x49 && b[2] === 0x43 && b[3] === 0x4D) { p = 4; this.reread = true; }
      // the header at the beginning, as far as it can be read
      while (p + 8 <= n && b[p] === 2 && b[p + 1] === 0) { this.big = false; const e = this.one(p, true); if (!e || e.len === UNKNOWN || e.end > n || e.len > 1 << 20) { meta = false; break; } const v = trim(ascii(b, e.val, e.end)); if (e.tag === 0x00020010) own = v; if (e.tag === 0x00020002) this.mClass = v; if (e.tag === 0x00020003) this.mSop = v; p = e.end; }
      start = p; if (!meta || !this.begins(p)) { let q = -1; for (let i = p; i < Math.min(n - 16, p + 8192); i++) if (this.begins(i)) { q = i; break; } if (q < 0) { if (p + 16 > n) x.why = 'There are no tags after the header'; return false; } start = q; this.reread = true; if (!own) own = this.written(p, q); }
      // the ways to store tags. The one that the header says comes first, and one that fits all of the file without any repair is preferred
      let use = ''; const fits = []; for (const t of new Set([own === IMP ? IMP : own === BIG ? BIG : EXP, EXP, IMP, BIG])) { this.set(t); if (this.walk(start, false)) fits.push(t); }
      if (own && !own.startsWith('1.2.840.10008.1.2')) { x.why = 'The image is stored in the own format of a manufacturer'; return false; } if (fits.length) use = fits[0]; else { use = known[b[start + 4] << 8 | b[start + 5]] ? b[start] === 0 && b[start + 1] === 8 ? BIG : EXP : IMP; this.set(use); if (!this.walk(start, true)) return false; }
      if (fits.length) { this.set(use); if (!this.walk(start, false)) return false; } if (this.reread) this.say(ILL.Header, 'The file header is damaged', 'The header is written again');
      const plain = own === IMP || own === EXP || own === BIG; if (this.pix && this.pix.len === UNKNOWN) {
        if (use !== EXP) { x.why = 'The image is compressed, but the tags are stored in a way that is not allowed for that'; return false; } const seen = await this.sniff(); if (plain || !own) { if (!seen) { x.why = 'The image is compressed, and what is in it does not say how'; return false; } own = seen; this.say(ILL.Format, 'The image is compressed, but the header does not say how', 'The header says how the image is compressed'); } else if (seen && family(seen) !== family(own)) { own = seen; this.say(ILL.Format, 'The image is compressed in another way than the header says', 'The header is corrected'); }
        this.ts = own;
      }
      else { if ((own && !plain && this.pix && own.startsWith('1.2.840.10008.1.2.4')) || own === '1.2.840.10008.1.2.5') { x.why = 'The header says that the image is compressed, but it is not stored that way'; return false; } if (own && own !== use) this.say(ILL.Format, 'The header says another format than the tags have', 'The header is corrected to the format of the tags'); this.ts = use; }
      for (const [a, c] of this.said) this.say(ILL.Tags, a, c); if (!x.ill) this.say(ILL.Header, why, 'The header is written again'); this.reread = true; return this.certain();
    }
    // Some transfer syntax that stands as text in a damaged header
    written(p, q) { const s = Latin.read(this.b, p, q); for (let i = s.indexOf(IMP); i >= 0; i = s.indexOf(IMP, i + 1)) { const t = /^[.\d]*/.exec(s.slice(i))[0]; if (t === IMP || t === EXP || t === BIG || t.startsWith('1.2.840.10008.1.2.4.') || t === '1.2.840.10008.1.2.5') return t; } return ''; }
    // Can the tags begin here?
    begins(p) { const b = this.b; if (p + 16 > this.n) return false; const be = b[p] === 0 && b[p + 1] === 8; if (!be && !(b[p] === 8 && b[p + 1] === 0)) return false; for (const s of be ? [BIG] : [EXP, IMP]) { this.big = s === BIG; this.expl = s !== IMP; if (this.chain(p, 0, 3)) return true; } return false; }
    // More of the file is needed to know. Always gives null
    short() { if (this.n < this.len) this.more = true; return null; }
    // One tag exactly as it stands. null = it cannot be one
    one(p, ex) {
      const b = this.b, n = this.n; if (p < 0) return null; if (p + 8 > n) return this.short(); const g = this.u16(p); if (g === 0 || g === 0xFFFE) return null; const r = bit(this.tag(p), p), t = r.tag;
      if (ex) { r.vr = b[p + 4] << 8 | b[p + 5]; if (!known[r.vr]) return null; if (LONG.has(r.vr)) { if (p + 12 > n) return this.short(); r.len = this.u32(p + 8); r.val = p + 12; } else { r.len = this.u16(p + 6); r.val = p + 8; } }
      else { r.len = this.u32(p + 4); r.val = p + 8; if (!(g & 1) && !nameOf(t) && !usual(g)) return null; }
      if (PIXEL(t)) { r.end = r.val; return r.len !== UNKNOWN || !ex || r.vr === OB || r.vr === OW || r.vr === UN ? r : null; }
      if (r.len === UNKNOWN) { if (ex && r.vr !== SQ && r.vr !== UN) return null; r.end = this.skip(r.val, ex && r.vr !== UN, 0); return r.end < 0 ? null : r; } r.end = r.val + r.len; if (r.end > this.len) return null; if (r.end > n) { this.more = true; return null; } return r;
    }
    // Past the end of a list with unknown length. -1 = it cannot be one
    skip(p, ex, depth) {
      if (depth > 40) return -1; const n = this.n, no = () => { this.short(); return -1; }; while (true) {
        if (p + 8 > n) return no(); const t = this.tag(p), k = this.u32(p + 4); if (t === 0xFFFEE0DD) return p + 8; if (t !== 0xFFFEE000) return -1; p += 8; if (k !== UNKNOWN) { if (p + k > this.len) return -1; if (p + k > n) return no(); p += k; continue; }
        while (true) { if (p + 8 > n) return no(); if (this.tag(p) === 0xFFFEE00D) { p += 8; break; } p = this.inner(p, ex, depth); if (p < 0) return -1; }
      }
    }
    inner(p, ex, depth) {
      const b = this.b; let k, vr = 0, v = p + 8; if (ex) { vr = b[p + 4] << 8 | b[p + 5]; if (!known[vr]) return -1; if (LONG.has(vr)) { if (p + 12 > this.n) return -1; k = this.u32(p + 8); v = p + 12; } else k = this.u16(p + 6); } else k = this.u32(p + 4);
      if (k === UNKNOWN) return this.skip(v, ex && vr !== UN, depth + 1); if (v + k > this.len) return -1; if (v + k > this.n) { this.more = true; return -1; } return v + k;
    }
    ends(p) { const len = this.len; if (p === len) return true; if (p > len || len > this.n || len - p > 65536) return false; for (let i = p; i < len; i++) if (this.b[i]) return false; return true; }
    // Do steps more tags follow each other from here? To the image or the end of the file is always enough
    chain(p, prev, steps) { while (steps-- > 0) { if (this.ends(p)) return prev !== 0; const e = this.one(p, this.expl); if (!e || e.tag <= prev || e.tag >>> 16 < 8) return false; if (PIXEL(e.tag)) return true; prev = e.tag; p = e.end; } return true; }
    // Reads all tags up to the image. mend: damaged places are left out or corrected when what follows is certain
    walk(p, mend) {
      const l = this.l, x = this.x, add = e => { l.push(e); prev = e.tag; p = e.end; }, told = (e, a, c) => { this.said.push([a, c]); }; let prev = 0; while (true) {
        if (this.ends(p)) return l.length > 0; let e = this.one(p, this.expl); if (e && e.tag > prev && e.tag >>> 16 >= 8) {
          if (PIXEL(e.tag)) { if (!this.image(e, mend)) return false; l.push(e); this.pix = e; return true; }
          if (!mend || this.chain(e.end, e.tag, 1) || (this.seems(e.end, e.tag) && this.sound(e))) { add(e); continue; }
        } else { e = null; if (!mend) return false; }
        if (this.more && this.n < Math.min(this.len, TOP)) return false; if (++this.spots > 20) { x.why = 'Too much of the file is damaged'; return false; }
        if (e) {   // the tag can be read, but not what comes after it
          const y = this.other(e.end, e.tag); if (y && this.sound(e)) { l.push(e); add(y); told(y, 'The type of ' + name(y.tag) + ' is damaged', 'The type of ' + name(y.tag) + ' is corrected'); continue; }
          const q = this.next(e.val, e.tag), dict = dictVr(e.tag); if (q < 0) return false; if (e.vr === SQ || (!this.expl && dict === 'SQ')) { this.leave(prev, q, name(e.tag)); p = q; continue; }
          const isText = this.expl ? text[e.vr] : dict !== 'UN' && text[code(dict)], size = q - e.val; if (isText && (q < e.end || (q === e.end + 1 && e.len & 1)) && nameOf(e.tag) && this.plain(e.val, q) && size <= 10240) { if (!this.sure(e.tag, e.len, e.val, q)) return false; e.end = q; e.len = size; e.neu = this.b.slice(e.val, q); if (size & 1) e.neu = pad(e.neu, 32); add(e); told(e, 'The length of ' + name(e.tag) + ' is wrong', 'The length of ' + name(e.tag) + ' is corrected'); continue; }
          this.leave(prev, q, q > e.end ? '' : name(e.tag)); p = q; continue;   // when the length is too small nobody knows where the value ends, so it is not kept
        }
        let y = this.other(p, prev); if (y) { add(y); told(y, 'The type of ' + name(y.tag) + ' is damaged', 'The type of ' + name(y.tag) + ' is corrected'); continue; } const q = this.next(p + 1, prev); if (q < 0) return false;
        y = this.long(p, q, prev); if (y) { if (!this.sure(y.tag, this.expl ? this.u16(p + 6) : this.u32(p + 4), y.val, q)) return false; add(y); told(y, 'The length of ' + name(y.tag) + ' is wrong', 'The length of ' + name(y.tag) + ' is corrected'); continue; } this.leave(prev, q, ''); p = q;
      }
    }
    leave(prev, q, s) { const to = this.tag(q); this.lost.push([prev, to]); const w = s || 'Something between ' + show(prev) + ' and ' + show(to); this.said.push([w + ' is damaged and cannot be read', w + ' is left out']); }
    plain(p, q) { const b = this.b; while (q > p && (b[q - 1] === 0 || b[q - 1] === 32)) q--; for (let i = p; i < q; i++) if (b[i] < 32 && b[i] !== 27 && b[i] !== 9 && b[i] !== 10 && b[i] !== 13) return false; return true; }
    sound(e) { const v = this.expl ? e.vr : code(dictVr(e.tag)); if (e.len === UNKNOWN) return true; if (text[v]) return this.plain(e.val, e.end); return (v !== 0x5553 && v !== 0x5353) || !(e.len & 1); }
    // The same tag read as if only its type is damaged. Only when exactly one way fits all that follows
    other(p, prev) {
      if (!this.expl || p + 12 > this.n) return null; const t = this.tag(p); if (t <= prev || t >>> 16 < 8 || PIXEL(t) || !nameOf(t)) return null; const dict = dictVr(t); if (dict === 'SQ') return null; let got = null;
      for (const [at, v] of [[p + 8, this.u16(p + 6)], [p + 8, this.u32(p + 4)], [p + 12, this.u32(p + 8)]]) { const end = at + v; if (end > this.n || !this.chain(end, t, 1000000)) continue; if (got) { if (got.end !== end) return null; continue; } const e = { ...bit(t, p), val: at, end, len: v, vr: UN, as: dict, neu: this.b.slice(at, end) }, tx = dict !== 'UN' && text[code(dict)]; if (tx && !this.plain(at, end)) return null; if (v & 1) e.neu = pad(e.neu, tx && dict !== 'UI' ? 32 : 0); got = e; }
      return got;
    }
    // Does a well-known tag of the right type begin here, whatever its length says?
    seems(p, prev) { if (p + 8 > this.n) return false; const t = this.tag(p); if (t <= prev || !nameOf(t)) return false; const d = dictVr(t); return d !== 'UN' && (!this.expl || (this.b[p + 4] << 8 | this.b[p + 5]) === code(d)); }
    // The length that is written does not fit the value. When it could be the true length, some of the value has been lost, and for these tags that would be another patient or another image
    sure(tag, len, p, q) {
      const x = this.x, b = this.b; if (tag !== 0x00100010 && tag !== 0x00100020 && !isId(tag)) return true; if (!(len & 1) && len <= (tag === 0x00100010 ? 200 : 64)) { x.why = name(tag) + ' may not be complete'; return false; }
      while (q > p && (b[q - 1] === 0 || b[q - 1] === 32)) q--; if (isId(tag) && !uid(b, p, q - p)) { x.why = name(tag) + ' is damaged'; return false; } return true;
    }
    // A text whose length points outside the file, but where the next tag is found. Tags have bytes that are never in a text, so nothing else can be hidden in it
    long(p, q, prev) {
      if (p + 8 > q) return null; const t = this.tag(p), dict = dictVr(t), d = code(dict); if (t <= prev || !nameOf(t) || dict === 'UN' || !text[d] || LONG.has(d) || (this.expl && (this.b[p + 4] << 8 | this.b[p + 5]) !== d)) return null; const size = q - p - 8; if (size > 10240 || !this.plain(p + 8, q)) return null;
      const e = { ...bit(t, p), val: p + 8, end: q, len: size, vr: this.expl ? d : 0, neu: this.b.slice(p + 8, q) }; if (size & 1) e.neu = pad(e.neu, dict === 'UI' ? 0 : 32); return e;
    }
    // The first place from p where a tag begins and everything after it can be read to the image or the end
    next(p, prev) { const low = Math.max(8, prev >>> 16); for (let q = p; q + 8 <= this.n && q < p + (1 << 20); q++) { const g = this.u16(q); if (g < low || g > 0x7FE0) continue; const e = this.one(q, this.expl); if (!e || e.tag <= prev || (!nameOf(e.tag) && !usual(g) && !(g & 1))) continue; if (this.chain(q, prev, 1000000) && this.toEnd(q)) return q; } this.short(); return -1; }
    // The tags from here must end with an image, or with the end of the file
    toEnd(p) { while (true) { if (this.ends(p)) return true; const e = this.one(p, this.expl); if (!e) return false; if (PIXEL(e.tag)) return e.len === UNKNOWN ? this.item(e.val) : e.val + e.len <= this.len + 1 || this.len - e.val > 0; p = e.end; } }
    item(p) { const b = this.b; return p + 8 <= this.n && b[p] === 0xFE && b[p + 1] === 0xFF && b[p + 2] === 0 && b[p + 3] === 0xE0; }
    image(e, mend) {
      if (e.len === UNKNOWN) return this.item(e.val); const want = this.expect(), have = this.len - e.val; if (e.val + e.len > this.len + 1) { if (want > 0 && have >= want && have <= want + 1) { e.len = have; e.neu = new Uint8Array(0); this.said.push(['The length of the image is wrong', 'The length of the image is corrected']); return mend; } return want > 0 && Math.abs(want - e.len) <= 1; } return !mend || want === 0 || Math.abs(want - e.len) <= 1;
    }
    // After damage: nothing that says who the animal is or how the picture is read may be among what was lost
    certain() {
      const x = this.x, no = w => { x.why = w; return false; }, pix = this.pix; if (this.said.length) {
        for (const t of [0x00100010, 0x00100020]) if (!this.find(t)) return no(name(t) + ' may have been among what was damaged');
        if (!pix && !['SR', 'PR', 'KO'].includes(this.str(0x00080060))) return no('The image may have been among what was damaged');   // these three never have an image
      }
      for (const [a, z] of this.lost) { for (const t of [0x00080005, 0x00100010, 0x00100020]) if (t > a && t < z && !this.find(t)) return no((t === 0x00080005 ? 'The character set' : name(t)) + ' may have been among what was damaged'); if ((a < 0x00280000 && z > 0x00280000) || a >>> 16 === 0x28) { if (pix && (!this.us(0x00280010) || !this.us(0x00280011) || !this.us(0x00280100))) return no('The size of the image is among what was damaged'); } }
      if (this.lost.length && pix && pix.len !== UNKNOWN && (this.expect() === 0 || Math.abs(this.expect() - pix.len) > 1)) return no('The size of the image does not fit after the damage'); return true;
    }
    // How the image is compressed, from its first bytes. "" = not certain
    async sniff() {
      const it = [], get = this.get; for (let p = this.pix.val; it.length < 2;) { if (p + 8 > this.len) return ''; const t = await get(p, 8, true); if (t.length < 8 || t[0] !== 0xFE || t[1] !== 0xFF || t[2] !== 0 || t[3] !== 0xE0) return ''; const n = u32(t, 4); it.push([p, Math.min(n, this.len - p - 8)]); p += 8 + n; }
      const d = await get(it[1][0] + 8, Math.min(65536, it[1][1])), m = d.length, T = '1.2.840.10008.1.2.4.'; if (m < 64) return '';
      if (d[0] === 0xFF && d[1] === 0x4F) { for (let i = 2; i + 14 < m;) { if (d[i] !== 0xFF || d[i + 1] === 0x90 || d[i + 1] === 0x93) return ''; if (d[i + 1] === 0x52) return d[i + 13] === 1 && this.str(0x00282110) !== '01' ? T + '90' : d[i + 13] <= 1 ? T + '91' : ''; i += 2 + (d[i + 2] << 8 | d[i + 3]); } return ''; }
      if (d[0] === 0xFF && d[1] === 0xD8) {
        let sof = 0, prec = 0; for (let i = 2; i + 9 < m;) {
          if (d[i] !== 0xFF) return ''; const k = d[i + 1]; if (k === 0xFF) { i++; continue; } const lng = d[i + 2] << 8 | d[i + 3]; if (lng < 2) return ''; if ((k >= 0xC0 && k <= 0xC3) || k === 0xF7) { sof = k; prec = d[i + 4]; }
          else if (k === 0xDA) { const at = i + 5 + 2 * d[i + 4]; if (at >= m) return ''; return sof === 0xC3 ? T + (d[at] === 1 ? '70' : '57') : sof === 0xF7 ? T + (d[at] === 0 ? '80' : '81') : sof === 0xC0 && prec === 8 ? T + '50' : sof === 0xC1 || sof === 0xC0 ? T + '51' : ''; } i += 2 + lng;
        } return '';
      }
      const seg = u32(d, 0); if (seg === Math.max(1, this.us(0x00280002)) * Math.floor((this.us(0x00280100) + 7) / 8) && seg <= 15 && u32(d, 4) === 64) { for (let i = seg + 1; i < 16; i++) if (u32(d, 4 * i)) return ''; return '1.2.840.10008.1.2.5'; } return '';
    }

    // ---- the values of the tags
    // A wrong length can make a value swallow the tags after it. The file can still be read, but the patient or the IDs are then inside another value. Lists may have such tags in them
    over() {
      const b = this.b, n = this.n; for (const p of this.l) {
        if (p === this.pix || p.len === UNKNOWN || p.end - p.val < 8 || p.vr === SQ || dictVr(p.tag) === 'SQ' || (p.val + 4 <= n && this.u16(p.val) === 0xFFFE)) continue;
        for (let i = p.val, to = Math.min(p.end, n) - 8; i <= to; i++) {
          const g = this.u16(i); if (!usual(g) && g !== 0x7FE0) continue; const t = this.tag(i); if (t === 0x7FE00010) { if (!this.expl || b[i + 4] === 0x4F || b[i + 4] === 0x55) return name(p.tag); continue; } if (this.expl) { const v = b[i + 4] << 8 | b[i + 5]; if (known[v] && nameOf(t) && v === code(dictVr(t))) return name(p.tag); continue; }
          const id = t === 0x00100010 || t === 0x00100020 || t === 0x00080018 || t === 0x0020000D || t === 0x0020000E, pic = t === 0x00280010 || t === 0x00280011 || (t >= 0x00280100 && t <= 0x00280103), k = this.u32(i + 4); if ((id && k <= 256) || (pic && k === 2)) return name(p.tag);
        }
      } return '';
    }
    clean() {
      const x = this.x, b = this.b, over = this.over(), lost = w => { x.ill |= ILL.Lost; x.why = w; return false; }; if (over) return lost(over + ' runs over the tags that follow it');
      for (const p of this.l) {
        if (p.neu || p === this.pix) continue; let k = flaw(b, p.tag, p.vr, p.val, p.len, this.expl); if (!k) continue; const s = name(p.tag); let dict = dictVr(p.tag), v = b.slice(p.val, p.val + p.len), vr = this.expl ? p.vr : code(dict);
        if (k === 3) {
          if (dict !== 'UN' && text[code(dict)] && !this.plain(p.val, p.end)) dict = 'UN'; p.as = dict; this.say(ILL.Tags, s + ' has the wrong type (' + vrText(p.vr) + ')', 'The type of ' + s + ' is corrected'); vr = code(dict); p.neu = v; if (dict === 'UN') { if (v.length & 1) p.neu = pad(v, 0); continue; } k = flaw(b, p.tag, vr, p.val, p.len, true); if (k === 0 || k === 3) continue;
        }
        if (k === 1) {
          let q = v.length; while (q > 0 && (v[q - 1] === 0 || v[q - 1] === 32)) q--; const lt = longText[vr], o = v.subarray(0, q).filter(c => !(c < 32 && c !== 27 && !(lt && (c === 9 || c === 10 || c === 12 || c === 13)))), gone = q - o.length;
          if (p.tag === 0x00100020 || p.tag === 0x00100010) { let z = q, y = 0; while (z > 0 && v[z - 1] <= 32) z--; while (y < z && (v[y] >= 32 || v[y] === 27)) y++; if (y < z) { x.ask = true; this.say(ILL.Tags, '', s + " changes from '" + this.seen(v, z) + "' to '" + this.seen(o, o.length).replace(white, '') + "'"); } }
          v = o; this.say(ILL.Tags, s + ' contains characters that are not allowed', gone === 1 ? 'One such character is removed from ' + s : num(gone) + ' such characters are removed from ' + s); if (isId(p.tag) && v.length && !uid(v, 0, v.length)) k = 5;
        }
        if (k === 4) { v = bytesOf(oldDate(v, 0)); this.say(ILL.Tags, s + ' is written in an old way', s + ' is the same date, written as YYYYMMDD'); }
        if (k === 2) this.say(ILL.Tags, s + ' has an odd length', s + ' gets an even length');
        if (k === 5) {
          const old = trim(ascii(v, 0, v.length)), t = old.replace(/^\.+|\.+$/g, ''); let id = t; if (!(valid(t) && t === old.replace(/ /g, ''))) { if (p.tag === 0x00080016) return lost('The kind of image (SOP class) is not valid'); id = newUid('id', old); }
          v = bytesOf(id); this.say(ILL.Ids, 'The ' + kindOf(p.tag) + ' ID is not valid', 'The ' + kindOf(p.tag) + ' gets a valid ID, the same for all files that had this one');
        }
        if (v.length & 1) v = pad(v, vr === UI || vr === OB || vr === UN ? 0 : 32); p.neu = v;
      } return true;
    }
    // The value as it can be shown: control characters as <1F>
    seen(v, n) { const s = charset(this.str(0x00080005)).read(v, 0, n).replace(/[\x00-\x1F]/g, c => '<' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0') + '>'); return s.length > 80 ? s.slice(0, 80) + '...' : s; }
    async content() { const s = new Sha(); for (let p = 0; p < this.len;) { const b = await this.get(p, 1 << 20); if (!b.length) break; s.add(b); p += b.length; } return Array.from(s.end(), c => c.toString(16).toUpperCase().padStart(2, '0')).join('-'); }
    put(t, v) { let d = bytesOf(v), p = this.find(t); const vr = dictVr(t); if (d.length & 1) d = pad(d, vr === 'UI' ? 0 : 32); if (!p) { p = bit(t, -1); let i = 0; while (i < this.l.length && this.l[i].tag < t) i++; this.l.splice(i, 0, p); } p.neu = d; p.as = vr; return p; }
    async ids() {
      const h = this.h, x = this.x; if (h.hasMeta && !this.reread) for (let i = 0; i < h.E.length && h.E[i].pos < h.dataStart; i++) { if (h.E[i].tag === 0x00020002) this.mClass = h.at(i); if (h.E[i].tag === 0x00020003) this.mSop = h.at(i); }
      if (!this.pix && !this.str(0x00080060)) return true;
      if (!this.str(0x00080016)) { if (!valid(this.mClass)) { x.ill |= ILL.Lost; if (!x.detail) x.detail = 'The kind of image (SOP class) is missing'; x.why = 'Nothing in the file says what kind of image it is (SOP class)'; return false; } this.put(0x00080016, this.mClass); this.say(ILL.Ids, 'The kind of image (SOP class) is missing', 'The kind of image is taken from the file header'); }
      if (!this.str(0x00080018)) { if (valid(this.mSop)) { this.put(0x00080018, this.mSop); this.say(ILL.Ids, 'The image has no ID', 'The image ID is taken from the file header'); } else { this.put(0x00080018, newUid('image', await this.content())); this.say(ILL.Ids, 'The image has no ID', 'The image gets a new ID'); } }
      const raw = t => this.raw(t), cut = this.rel.lastIndexOf('\\'), dir = cut < 0 ? '' : upper(this.rel.slice(0, cut)), who = [0x00100020, 0x00100010, 0x00100030].map(raw).join('|'), when = [0x00080020, 0x00080030, 0x00080050, 0x00200010].map(raw).join('|'), series = this.str(0x0020000E); let study = this.str(0x0020000D);
      if (!study) {
        const s = series && this.studyOf ? this.studyOf(series) || '' : ''; if (s) { study = s; this.say(ILL.Ids, 'The study ID is missing', 'The study ID is taken from other images in the same series'); }
        else { const clear = raw(0x00080020) && (raw(0x00100020) || raw(0x00080050)); study = newUid('study', who, when, clear ? '' : dir); this.say(ILL.Ids, 'The study ID is missing', clear ? 'The study gets a new ID, the same for all its images' : 'The study gets a new ID, the same for all images in the folder'); } this.put(0x0020000D, study);
      }
      if (!series) { const nr = raw(0x00200011); this.put(0x0020000E, newUid('series', study, raw(0x00080060), nr, raw(0x0008103E), raw(0x00080031), nr ? '' : dir)); this.say(ILL.Ids, 'The series ID is missing', 'The series gets a new ID, the same for all its images'); } return true;
    }

    // ---- the image and what comes after it
    async body() {
      const x = this.x, pix = this.pix, len = this.len; if (!pix) { let e = 0; for (const p of this.l) if (p.pos >= 0) e = Math.max(e, p.end); x.from = e; x.take = len - e; return true; }
      x.pixelAt = x.from = pix.val; x.pixelLen = pix.len; if (pix.len === UNKNOWN) return this.packed(); const have = len - pix.val; if (have < pix.len) {
        if (pix.len - have === 1) { x.take = x.pixelTake = have; return true; }   // only the padding, which no program needs
        const rows = Number(BigInt.asIntN(64, BigInt(this.us(0x00280010)) * this.frames())), line = rows > 0 ? Math.floor(pix.len / rows) : 0, want = this.expect(), no = w => { x.ill |= ILL.Cut; x.detail = this.endsAfter(have); return this.no(w); }; if (want === 0 || Math.abs(want - pix.len) > 1) return no('The size of the image does not fit its tags, so it cannot be filled out'); if (have < Math.max(line, 1)) return no('Nothing of the image is left');
        x.take = x.pixelTake = have; x.fill = pix.len - have; const mono = this.str(0x00280004) === 'MONOCHROME1'; if (mono && this.us(0x00280100) === 8 && this.us(0x00280101) === 8) x.with = 255;
        this.partial(this.endsAfter(have), size(x.fill) + ' of ' + size(pix.len) + ' of the image are missing and are ' + (x.with === 0 && mono ? 'white' : 'black')); return true;
      }
      x.pixelTake = pix.len; x.take = have; await this.junk(pix.val + pix.len, this.expl, this.big); return true;
    }
    async junk(end, expl, big) { const x = this.x, len = this.len; if (end >= len) return; const { ok, good } = await after(this.get, end, len, expl, big); if (ok) return; x.take = good - this.pix.val; this.say(ILL.Junk, size(len - good) + ' after the image do not belong to it', 'What is after the image is removed'); }
    no(why) { const x = this.x; x.ill |= ILL.Lost; if (this.first === Kind.CutOff) x.ill |= ILL.Cut; if (!x.detail) x.detail = this.h.why; x.why = why; return false; }
    endsAfter(have) { const all = this.len - have + this.pix.len; return 'Ends after ' + (all < 100000 ? num(this.len) : size(this.len)) + ' of ' + size(all); }
    partial(detail, what) {
      const x = this.x; x.part = true; this.say(ILL.Cut, detail, 'Can be opened, but part of the image is missing'); const old = this.raw(0x00204000), note = MARK + '. ' + what + '. Filled out by DICOM Migrator.', p = this.put(0x00204000, note); if (old && note.length + 1 + old.length < 10240) { const c = join([bytesOf(note + ' '), Latin.write(old)]); p.neu = c.length & 1 ? pad(c, 32) : c; }
      this.put(0x00080018, newUid('part', this.str(0x00080018), what, String(this.len)));   // other pixels are another image, and it must never take the place of the whole one
    }
    async bytes(at, count) { const d = await this.get(at, count, count < 4096); if (d.length !== count) throw Object.assign(new Error(CHANGED), { disk: true }); return d; }
    async packed() {
      const x = this.x, pix = this.pix, len = this.len, { l: it, end, cut, good: known } = await items(this.get, pix.val, len); if (!known) return this.no('The pieces of the compressed image cannot be found');
      if (!cut) { x.pixelTake = end - pix.val; x.take = len - pix.val; await this.junk(end, true, false); return true; }
      x.detail = ''; const kind = family(this.ts), says = 'Ends in the middle of the image', frames = this.frames(), last = it[it.length - 1], torn = it.length > 0 && last[1] < last[2], whole = it.length - (torn ? 1 : 0);
      if (!torn && whole >= 2 && (kind === 'rle' ? BigInt(whole - 1) === frames : await this.closed(it[whole - 1], kind) && (frames === 1n || BigInt(whole - 1) === frames))) { x.take = x.pixelTake = end - pix.val; x.tail = CLOSE; this.say(ILL.Cut, 'Only the mark after the image is missing', 'All of the image is there. The mark is added'); return true; }
      if (frames > 1n) {
        let good = 0; for (let i = 1; i < whole; i++) { if (kind !== 'rle' && (!await this.opens(it[i], kind) || !await this.closed(it[i], kind))) return this.no('The pictures in the file are cut in several pieces each, and the last ones are missing'); good++; } if (!good) return this.no('Not one whole picture is left'); if (BigInt(good) >= frames) return this.no('The number of pictures does not fit the tags');
        x.pixelAt = x.from = it[1][0]; x.take = x.pixelTake = it[good][0] + 8 + it[good][1] - x.from; x.tail = CLOSE; this.bot = true; this.put(0x00280008, String(good)); this.partial(says, num(frames - BigInt(good)) + ' of ' + num(frames) + ' pictures are missing'); x.after = x.after.split('part of the image is missing').join('only ' + num(good) + ' of ' + num(frames) + ' pictures are left'); return true;
      }
      // one JPEG picture: the codes that are missing are written, so every program can open it
      if (kind === 'jpeg' && it.length >= 2) {
        let sum = 0; for (const i of it.slice(1)) sum += i[1]; if (sum > 512 * 1048576) return this.no('The image is too large'); const l = []; for (const i of it.slice(1)) l.push(await this.bytes(i[0] + 8, i[1])); const r = jpegEnd(l.length > 1 ? join(l) : l[0]); if (!r || r.left > 99 || !decodes(r.out)) return this.no('The compressed image cannot be opened without its end');
        x.pixelAt = x.from = pix.val; x.take = 0; const t = new Uint8Array(24 + r.out.length); t.set(EMPTY); t.set(EMPTY, 8); new DataView(t.buffer).setUint32(12, r.out.length, true); t.set(r.out, 16); t.set(CLOSE, t.length - 8); x.tail = t; x.pixelTake = 0; this.partial(says, 'About ' + r.left + ' percent of the image are missing'); return true;
      } return this.no('The compressed image cannot be opened without its end');
    }
    async opens(i, kind) { if (i[1] < 4) return false; const d = await this.bytes(i[0] + 8, 2); return d[0] === 0xFF && d[1] === (kind === 'j2k' ? 0x4F : 0xD8); }
    async closed(i, kind) { if ((kind !== 'jpeg' && kind !== 'jls' && kind !== 'j2k') || i[1] < 8) return false; const d = await this.bytes(i[0] + 8 + i[1] - 6, 6); let k = 6; while (k > 2 && d[k - 1] === 0) k--; return d[k - 2] === 0xFF && d[k - 1] === 0xD9; }

    // ---- the new beginning of the file
    build() {
      const x = this.x, h = this.h, b = this.b, o = [], groups = new Set(); let changed = x.fill > 0 || x.tail.length > 0 || (x.ill & ~(ILL.Header | ILL.Ext)) !== 0; const sop = this.str(0x00080018); x.sop = sop; x.ts = this.ts; for (const p of this.l) if (p.neu) groups.add(p.tag >>> 16);
      const start = (tag, vr, n, expl, big) => { const long = expl && LONG.has(code(vr)), a = new Uint8Array(long ? 12 : 8), d = new DataView(a.buffer); d.setUint16(0, tag >>> 16, !big); d.setUint16(2, tag & 0xFFFF, !big); if (!expl) d.setUint32(4, n, !big); else { a[4] = vr.charCodeAt(0); a[5] = vr.charCodeAt(1); if (long) d.setUint32(8, n, !big); else { if (n > 65534) strict(); d.setUint16(6, n, !big); } } return a; };
      if (h.hasMeta && !this.reread && h.str(0x00020003) === sop && h.str(0x00020010) === this.ts) o.push(b.subarray(0, h.dataStart));
      else { const m = []; for (const [t, vr, v] of [[0x00020001, 'OB', new Uint8Array([0, 1])], [0x00020002, 'UI', even(this.str(0x00080016))], [0x00020003, 'UI', even(sop)], [0x00020010, 'UI', even(this.ts)], [0x00020012, 'UI', even('1.2.826.0.1.3680043.10.1457.1')]]) m.push(start(t, vr, v.length, true, false), v); const g = join(m), n = new Uint8Array(4); new DataView(n.buffer).setUint32(0, g.length, true); o.push(h.hasMeta ? b.subarray(0, 128) : new Uint8Array(128), bytesOf('DICM'), start(0x00020000, 'UL', 4, true, false), n, g); }
      for (const p of this.l) {
        if (p === this.pix) { o.push(p.neu ? start(p.tag, p.vr ? vrText(p.vr) : 'OW', p.len, this.expl, this.big) : b.subarray(p.pos, p.val)); if (this.bot) o.push(EMPTY); continue; }
        if (!(p.tag & 0xFFFF) && (groups.has(p.tag >>> 16) || this.lost.length)) { changed = true; continue; }   // the length of the group is no longer right, and nobody needs it
        if (p.neu) o.push(start(p.tag, p.as || (p.vr ? vrText(p.vr) : dictVr(p.tag)), p.neu.length, this.expl, this.big), p.neu); else o.push(b.subarray(p.pos, p.end));
      }
      if (this.lost.length) changed = true; x.same = !changed; x.head = join(o); x.marked = x.part || incomplete(h);
      if (x.head.length) x.parts.push(x.head); if (x.take) x.parts.push([x.from, x.from + x.take]); if (x.fill) x.parts.push({ fill: x.fill, with: x.with }); x.tail = Uint8Array.from(x.tail); if (x.tail.length) x.parts.push(x.tail);
    }
  }
  // len: the size of the file. read(from, to) gives the bytes of that part. rel: where the file lies below the DICOM folder, with \ between the parts. ext: .dcm is wanted at the end of the name. studyOf: series ID -> study ID in the other files, "" when it is not known
  // parts of the answer: the new file, as Uint8Array, [from, to] of the old file, or { fill, with }
  async function lookAt(len, read, { rel = '', ext = false, studyOf = null } = {}) {
    const m = new Medic(len, read, rel, studyOf); let x = m.x; try { await m.run(); } catch (e) { x = fresh(); x.ill = ILL.Lost; x.detail = m.h.why; x.why = e.disk ? e.message : 'The tags cannot be understood'; }
    const can = () => !x.why && x.ill !== 0 && !(x.ill & ILL.Lost); if (ext && (can() || !x.ill)) { const only = !x.ill; say(x, ILL.Ext, '', 'The name gets .dcm at the end'); if (only) { x.whole = true; x.parts = [[0, len]]; } } x.can = can(); if (!x.can) x.parts = []; x.problem = problem(x.ill); x.len = len; return x;
  }
  const sizeOf = x => x.parts.reduce((n, p) => n + (p instanceof Uint8Array ? p.length : Array.isArray(p) ? p[1] - p[0] : p.fill), 0);
  // Reads the new file back. Throws when anything is not exactly as it should be. old reads the file that was repaired. Without it everything but the image itself is compared
  async function checkFix(x, len, read, old) {
    const no = t => { throw new Error(FAILED + (t ? ': ' + t : '')); }, equal = async (a, b, n) => { for (let p = 0; p < n;) { const c = Math.min(1 << 20, n - p), [u, v] = await Promise.all([old(a + p, a + p + c), read(b + p, b + p + c)]); if (u.length !== c || v.length !== c) return false; for (let i = 0; i < c; i++) if (u[i] !== v[i]) return false; p += c; } return true; };
    if (x.whole) { if (len !== x.len || (old && !await equal(0, 0, len))) no(); return; } if (len !== sizeOf(x)) throw new Error('The copy is not complete');
    const y = new Head(); if (await y.load(len, read) !== Kind.Ok || await y.checkEnd(read) !== Kind.Ok) no(y.why);
    if (!y.hasMeta || y.str(0x00020010) !== y.ts || y.str(0x00020003) !== y.str(0x00080018) || y.sop() !== x.sop || y.pixelPos < 0 !== x.pixelAt < 0 || (x.pixelAt >= 0 && y.pixelLen !== x.pixelLen) || flawed(y) || await extra(y, read) || incomplete(y) !== x.marked) no();
    if (y.N < x.head.length - 16) no(); for (let i = 0, m = Math.min(y.N, x.head.length); i < m; i++) if (y.B[i] !== x.head[i]) no();
    if (old && x.pixelAt >= 0 && x.pixelTake > 0 && x.take > 0 && !await equal(x.pixelAt, y.pixelPos + (x.pixelLen === UNKNOWN && x.pixelAt === x.from && x.tail.length > 0 && x.part ? 8 : 0), x.pixelTake)) no('the image is not the same');
  }

  // ---- JPEG pictures that are cut off
  const huge = (w, h, n) => w * h * n > 536870912;
  // Writes the codes that are missing at the end of a cut off JPEG picture (sequential or lossless, one part), so it has all its lines. null = it cannot be done. left: how much was missing, in percent
  function jpegEnd(b) {
    const N = b.length, at = i => i < N ? b[i] : strict(); let q = 2, ri = 0, sof = 0, w = 0, h = 0, nc = 0; const dc = [], ac = [], id = [], hs = [], vs = []; if (N < 100 || b[0] !== 255 || b[1] !== 0xD8) return null;
    const codes = (a, e) => { if (a + 16 > e) return null; const t = { min: new Int32Array(17), max: new Int32Array(17).fill(-1), ptr: new Int32Array(17), val: null, zero: -1, zeroLen: 0, end: 0 }; let c = 0, n = 0; for (let k = 1; k <= 16; k++) { const m = b[a + k - 1]; if (m) { t.ptr[k] = n; t.min[k] = c; c += m; t.max[k] = c - 1; n += m; } c <<= 1; } a += 16; if (a + n > e) return null; t.val = b.subarray(a, t.end = a + n); for (let k = 1; k <= 16; k++) if (t.max[k] >= 0) for (let v = t.min[k]; v <= t.max[k]; v++) if (t.val[t.ptr[k] + v - t.min[k]] === 0) { t.zero = v; t.zeroLen = k; } return t; };
    while (true) {
      if (q + 4 > N || b[q] !== 255) return null; const m = b[q + 1]; if (m === 255) { q++; continue; } const l = b[q + 2] << 8 | b[q + 3]; let a = q + 4; const e = q + 2 + l; if (e > N || l < 2) return null; q = e;
      if (m === 0xC4) while (a < e) { const t = b[a++], x = codes(a, e); if (!x || (t & 15) > 3) return null; a = x.end; (t >> 4 ? ac : dc)[t & 3] = x; }
      else if (m === 0xC0 || m === 0xC1 || m === 0xC3) { sof = m; h = at(a + 1) << 8 | at(a + 2); w = at(a + 3) << 8 | at(a + 4); nc = at(a + 5); if ((nc !== 1 && nc !== 3) || !h || !w) return null; for (let i = 0; i < nc; i++) { id[i] = at(a + 6 + 3 * i); hs[i] = at(a + 7 + 3 * i) >> 4; vs[i] = b[a + 7 + 3 * i] & 15; if (nc === 1) hs[0] = vs[0] = 1; if (hs[i] < 1 || vs[i] < 1 || hs[i] > 4 || vs[i] > 4) return null; } }
      else if (m >= 0xC2 && m <= 0xCF && m !== 0xC8 && m !== 0xCC) return null; else if (m === 0xDD) ri = at(a) << 8 | at(a + 1);
      else if (m === 0xDA) {
        if (!sof || at(a) !== nc) return null; const less = sof === 0xC3, d = [], c = []; let hm = 1, vm = 1; for (let i = 0; i < nc; i++) { const t = at(a + 2 + 2 * i); if (b[a + 1 + 2 * i] !== id[i]) return null; const x = dc[t >> 4 & 3], y = ac[t & 3]; if (!x || x.zero < 0 || (!less && (!y || y.zero < 0))) return null; hm = Math.max(hm, hs[i]); vm = Math.max(vm, vs[i]); for (let k = less ? 1 : hs[i] * vs[i]; k > 0; k--) { d.push(x); c.push(y); } }
        if ((less && (hm > 1 || vm > 1)) || huge(w, h, nc)) return null; return rest(b, q, d, c, less ? w * h : Math.floor((w + 8 * hm - 1) / (8 * hm)) * Math.floor((h + 8 * vm - 1) / (8 * vm)), ri, less);
      }
    }
  }
  function rest(b, q, d, c, all, ri, less) {
    const N = b.length; let P = q, B = 0, out = false, done = 0, goodP = q, goodB = 0, rst = 0;
    const next = () => { if (P >= N) { out = true; return 0; } const v = b[P] >> 7 - B & 1; if (b[P] === 255 && (P + 1 >= N || b[P + 1] !== 0)) { out = true; return 0; } if (++B === 8) { B = 0; P += b[P] === 255 ? 2 : 1; } return v; }, skip = n => { while (n-- > 0) next(); };
    const sym = t => { let v = 0; for (let k = 1; k <= 16; k++) { v = v << 1 | next(); if (out) return -1; if (t.max[k] >= 0 && v <= t.max[k]) return t.val[t.ptr[k] + v - t.min[k]]; } return -2; };
    while (done < all) {
      if (ri > 0 && done > 0 && done % ri === 0) { if (B > 0) { P += b[Math.min(P, N - 1)] === 255 ? 2 : 1; B = 0; } while (P + 1 < N && b[P] === 255 && b[P + 1] === 255) P++; if (P + 2 > N) break; if (b[P] !== 255 || b[P + 1] !== 0xD0 + (rst & 7)) return null; P += 2; rst++; goodP = P; goodB = 0; }
      for (let i = 0; i < d.length && !out; i++) {
        const z = sym(d[i]); if (z === -2 || z > 16) return null; if (out) break; if (z < 16) skip(z); if (less) continue;
        for (let k = 1; k < 64 && !out; k++) { const v = sym(c[i]); if (v === -2) return null; if (out) break; const s = v & 15; if (!s) { if (v >> 4 < 15) break; k += 15; continue; } k += v >> 4; if (k > 63) return null; skip(s); }
      }
      if (out) { if (P + 1 < N && b[P] === 255 && b[P + 1] !== 0 && b[P + 1] !== 0xD9) return null; break; } done++; goodP = P; goodB = B;
    }
    const left = Math.ceil(100 * (all - done) / all); if (left > 99) return { left, out: null }; let o = new Uint8Array(N + 1024), k = goodP, acc = goodB > 0 ? b[goodP] >> 8 - goodB : 0, n = goodB; o.set(b.subarray(0, goodP));
    const byte = v => { if (k === o.length) { const x = new Uint8Array(k * 2); x.set(o); o = x; } o[k++] = v; }, put = (v, size) => { for (let i = size - 1; i >= 0; i--) { acc = acc << 1 | v >> i & 1; if (++n === 8) { byte(acc); if (acc === 255) byte(0); acc = 0; n = 0; } } }, fill = () => { while (n > 0) put(1, 1); };
    const had = goodP >= 2 && b[goodP - 2] === 255 && b[goodP - 1] >= 0xD0 && b[goodP - 1] <= 0xD7; for (let i = done; i < all; i++) { if (ri > 0 && i > 0 && i % ri === 0 && !(i === done && had)) { fill(); byte(255); byte(0xD0 + (i / ri - 1 & 7)); } for (let j = 0; j < d.length; j++) { put(d[j].zero, d[j].zeroLen); if (!less) put(c[j].zero, c[j].zeroLen); } }
    fill(); byte(255); byte(0xD9); if (k & 1) byte(0); return { left, out: o.slice(0, k) };
  }

  // Can the picture be opened? The same checks as the decoder of the Windows program (sequential and lossless), but no picture is made
  function decodes(b) { try { return decode(b, b.length); } catch (e) { if (e instanceof RangeError || e instanceof TypeError || e === decodes) return false; throw e; } }
  function decode(b, end) {
    const bad = () => { throw decodes; }, u16 = a => a + 2 > end ? bad() : b[a] << 8 | b[a + 1]; let q = 0, w = 0, h = 0, p = 0, sof = -1, ri = 0, cs = null, hmax = 1, vmax = 1, mw = 0, mh = 0, adobe = -1, jfif = false; const dc = [], ac = [], qt = [];
    const huff = (at, e) => {
      if (at + 16 > e) bad(); const max = new Int32Array(18), ptr = new Int32Array(17), look = new Int32Array(1024); let sum = 0, next = 0; for (let k = 1; k <= 16; k++) { const c = b[at + k - 1]; ptr[k] = sum - next; sum += c; next += c; if (next > 1 << k) bad(); max[k] = c ? next - 1 : -1; next <<= 1; } if (sum > 256 || at + 16 + sum > e) bad();
      const val = b.subarray(at + 16, at + 16 + sum); for (let i = 0; i < 1024; i++) for (let k = 1; k <= 10; k++) { const v = i >> 10 - k; if (v <= max[k]) { look[i] = k << 8 | val[ptr[k] + v]; break; } } return { max, ptr, look, val, used: 16 + sum };
    };
    // Bits up to the next marker, taken 8 at a time until there are more than 48. What is read after the marker is counted in fake, so data that is missing is always noticed
    const ring = new Uint8Array(16); let to = 0, n = 0, fake = 0, Q = 0;
    const more = () => { while (n <= 48) { let v = 0; if (Q < end) { v = b[Q]; if (v !== 255) Q++; else if (Q + 1 < end && b[Q + 1] === 0) Q += 2; else { v = 0; fake += 8; } } else fake += 8; ring[to] = v; to = to + 1 & 15; n += 8; } }, peek = k => { const s = to * 8 - n + 128 & 127, i = s >> 3; return (ring[i] << 16 | ring[i + 1 & 15] << 8 | ring[i + 2 & 15]) >> 24 - (s & 7) - k & (1 << k) - 1; };
    const sym = t => { if (n < 16) more(); const c = t.look[peek(10)]; if (c) { n -= c >> 8; return c & 255; } for (let k = 11; k <= 16; k++) { const v = peek(k); if (v <= t.max[k]) { n -= k; return t.val[t.ptr[k] + v]; } } return bad(); }, ext = k => { if (!k) return 0; if (n < k) more(); const v = peek(k); n -= k; return v < 1 << k - 1 ? v + 1 - (1 << k) : v; };
    const check = () => { if (n < fake) bad(); }, finish = () => { check(); if (n - fake > 23) bad(); let left = 0; while (Q < end && !(b[Q] === 255 && Q + 1 < end && b[Q + 1] !== 0)) { Q++; if (++left > 2) bad(); } n = fake = 0; }, restart = nr => { finish(); while (Q + 1 < end && b[Q] === 255 && b[Q + 1] === 255) Q++; if (Q + 1 >= end || b[Q + 1] !== 0xD0 + (nr & 7)) bad(); Q += 2; };
    const size = (m, a, e) => {
      if (cs || e - a < 6) bad(); sof = m; p = b[a]; h = u16(a + 1); w = u16(a + 3); const nc = b[a + 5], less = m === 0xC3; if (e - a < 6 + 3 * nc || !w || !h || (nc !== 1 && nc !== 3) || (less ? p < 2 || p > 16 : p !== 8 && (p !== 12 || m === 0xC0)) || huge(w, h, nc)) bad(); const x = [];
      for (let i = 0; i < nc; i++) { const c = { id: b[a + 6 + 3 * i], H: b[a + 7 + 3 * i] >> 4, V: b[a + 7 + 3 * i] & 15, tq: b[a + 8 + 3 * i] & 3, seen: 0, pred: 0 }; if (c.H < 1 || c.H > 4 || c.V < 1 || c.V > 4) bad(); if (nc === 1) c.H = c.V = 1; hmax = Math.max(hmax, c.H); vmax = Math.max(vmax, c.V); if (x.some(y => y.id === c.id)) bad(); x.push(c); }
      if (less && (hmax > 1 || vmax > 1)) bad(); mw = Math.floor((w + 8 * hmax - 1) / (8 * hmax)); mh = Math.floor((h + 8 * vmax - 1) / (8 * vmax)); if (!less) for (const c of x) { if (hmax % c.H || vmax % c.V) bad(); c.W = Math.floor((w * c.H + hmax - 1) / hmax); c.Hh = Math.floor((h * c.V + vmax - 1) / vmax); } cs = x;
    };
    const lossless = (s, sel, pt) => {
      if (sel < 1 || sel > 7 || pt >= p || (ri > 0 && ri % w)) bad(); const k = s.length, lines = ri / w, lim = ~((1 << p - pt) - 1), first = 1 << p - pt - 1; let rst = 0, over = 0, top = true, was = new Int32Array(w * k), now = new Int32Array(w * k); for (const c of s) if (c.dc.val.some(v => v > 16)) bad();
      for (let y = 0; y < h; y++) {
        if (y > 0) { top = false; if (lines > 0 && y % lines === 0) { restart(rst++); top = true; } }
        for (let o = 0; o < now.length; o++) {
          const z = sym(s[o % k].dc), diff = z === 16 ? 32768 : ext(z); let v; if (o < k) v = top ? first : was[o]; else if (top || sel === 1) v = now[o - k]; else { const ra = now[o - k], rb = was[o], rc = was[o - k]; v = sel === 2 ? rb : sel === 3 ? rc : sel === 4 ? ra + rb - rc : sel === 5 ? ra + (rb - rc >> 1) : sel === 6 ? rb + (ra - rc >> 1) : ra + rb >> 1; }
          v = v + diff & 0xFFFF; over |= v; now[o] = v;
        }
        check(); if (over & lim) bad(); const t = was; was = now; now = t;
      } finish();
    };
    const scan = (a, e) => {
      const k = b[a]; if (!cs || a >= end || k < 1 || k > cs.length || e - a !== 4 + 2 * k) bad(); const s = [], ss = b[a + 1 + 2 * k], se = b[a + 2 + 2 * k], ah = b[a + 3 + 2 * k] >> 4, al = b[a + 3 + 2 * k] & 15, less = sof === 0xC3;
      for (let i = 0; i < k; i++) { const c = cs.find(x => x.id === b[a + 1 + 2 * i]), t = b[a + 2 + 2 * i]; if (!c || s.includes(c) || t >> 4 > 3 || (t & 15) > 3 || c.seen++) bad(); c.dc = dc[t >> 4]; c.ac = ac[t & 15]; c.pred = 0; if (!c.dc || (!less && !c.ac)) bad(); s.push(c); }
      Q = q; n = fake = 0; if (less) { lossless(s, ss, al); q = Q; return; } if (ss !== 0 || se !== 63 || ah || al) bad(); for (const c of s) if (!qt[c.tq]) bad();
      const one = k === 1, uw = one ? s[0].W + 7 >> 3 : mw, uh = one ? s[0].Hh + 7 >> 3 : mh; let count = 0, rst = 0;
      for (let y = 0; y < uh; y++) {
        for (let x = 0; x < uw; x++) {
          if (ri > 0 && count === ri) { restart(rst++); count = 0; for (const c of s) c.pred = 0; } count++;
          for (const c of s) for (let u = one ? 1 : c.H * c.V; u > 0; u--) { const z = sym(c.dc); if (z > 15) bad(); c.pred += ext(z); if (c.pred > 65535 || c.pred < -65535) bad(); for (let i = 1; i < 64; i++) { const v = sym(c.ac), f = v & 15, r = v >> 4; if (!f) { if (r < 15) { if (r) bad(); break; } i += 15; if (i > 63) bad(); continue; } i += r; if (i > 63) bad(); ext(f); } }
        } check();
      } finish(); q = Q;
    };
    if (end < 4 || b[0] !== 255 || b[1] !== 0xD8) bad(); q = 2; while (true) {
      if (q + 2 > end) { if (cs) break; bad(); } if (b[q] !== 255) bad(); const m = b[q + 1]; if (m === 255) { q++; continue; } q += 2; if (m === 0xD9) break; if ((m >= 0xD0 && m <= 0xD8) || m === 1) bad(); const l = u16(q); let a = q + 2; const e = q + l; if (l < 2 || e > end) bad(); q = e;
      if (m === 0xC0 || m === 0xC1 || m === 0xC3) size(m, a, e); else if (m === 0xC4) while (a < e) { const t = b[a++]; if ((t & 15) > 3 || t >> 4 > 1) bad(); const x = huff(a, e); a += x.used; (t >> 4 ? ac : dc)[t & 3] = x; }
      else if (m === 0xDB) while (a < e) { const t = b[a++], k = t >> 4 ? 2 : 1; if ((t & 15) > 3 || t >> 4 > 1 || a + 64 * k > e) bad(); a += 64 * k; qt[t & 3] = true; } else if (m === 0xDD) { if (l !== 4) bad(); ri = u16(a); } else if (m === 0xDA) scan(a, e);
      else if (m === 0xE0) { if (e - a >= 5 && ascii(b, a, a + 5) === 'JFIF\0') jfif = true; } else if (m === 0xEE) { if (e - a >= 12 && ascii(b, a, a + 5) === 'Adobe') adobe = b[a + 11]; } else if (m < 0xE0 && m !== 0xDE && m !== 0xDF) bad();
    }
    if (!cs || cs.some(c => !c.seen)) bad(); if (cs.length === 3 && sof !== 0xC3 && (hmax > 1 || vmax > 1) && (adobe === 0 || (cs[0].id === 82 && cs[1].id === 71 && cs[2].id === 66))) bad(); return true;
  }
  return Object.assign(E, { ILL, flawed, extra, incomplete, lookAt, checkFix, newUid });
}
if (typeof module !== 'undefined') module.exports = DicomRepair;
