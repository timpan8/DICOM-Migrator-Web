'use strict';
// Reads and changes DICOM files. A translation of Head, Tags, Editor and SortJob in the Windows program, with the same rules and texts.
// Everything is inside one function, so the page can start its workers from the same code (see worker.js).
function DicomEngine() {
  const Kind = { Ok: 0, NotDicom: 1, CutOff: 2, Damaged: 3, NoAccess: 4, Empty: 5, Zip: 6, Clash: 7, Held: 8, Left: 9 };   // Clash: another image has the same ID but other content. Left: another image with the same ID was chosen. Held: a part of the image was missing and has been filled out
  const PLAIN = new Set(['1.2.840.10008.1.2', '1.2.840.10008.1.2.1', '1.2.840.10008.1.2.2']), FIRST = 16 * 1024, MAXHEAD = 512 * 1024 * 1024, UNKNOWN = 0xFFFFFFFF;
  const TABLE = '00020010 UI Transfer syntax|00080005 CS Character set|00080008 CS Image type|00080012 DA Instance creation date|00080013 TM Instance creation time|00080016 UI SOP class|00080018 UI SOP instance UID|00080020 DA Study date|00080021 DA Series date|00080022 DA Acquisition date|00080023 DA Content date|00080030 TM Study time|00080031 TM Series time|00080032 TM Acquisition time|00080033 TM Content time|00080050 SH Accession number|00080060 CS Modality|00080064 CS Conversion type|00080068 CS Presentation intent|00080070 LO Manufacturer|00080080 LO Clinic name (institution)|00080081 ST Clinic address|00080090 PN Referring vet|00081010 SH Station|00081030 LO Study description|0008103E LO Series description|00081040 LO Department|00081048 PN Physician of record|00081050 PN Performing physician|00081060 PN Reading physician|00081070 PN Operator|00081090 LO Model|00100010 PN Patient name|00100020 LO Patient ID|00100021 LO Issuer of patient ID|00100030 DA Birth date|00100032 TM Birth time|00100040 CS Sex|00101000 LO Other patient IDs|00101001 PN Other patient names|00101010 AS Age|00101020 DS Size|00101030 DS Weight|00101040 LO Address|00102154 SH Phone|00102160 SH Ethnic group|00102201 LO Species|00102203 CS Neutered|00102292 LO Breed|00102297 PN Owner|00102298 CS Owner role|00104000 LT Patient comments|00120063 LO De-identification method|00180015 CS Body part|00180050 DS Slice thickness|00180060 DS KVP|00181000 LO Serial number|00181020 LO Software version|00181030 LO Protocol|00185100 CS Patient position|00185101 CS View position|0020000D UI Study instance UID|0020000E UI Series instance UID|00200010 SH Study ID|00200011 IS Series number|00200012 IS Acquisition number|00200013 IS Image number|00200020 CS Patient orientation|00200060 CS Laterality|00201206 IS Series in study|00201208 IS Images in study|00201209 IS Images in series|00204000 LT Image comments|00280002 US Samples per pixel|00280004 CS Photometric interpretation|00280008 IS Number of frames|00280010 US Rows|00280011 US Columns|00280030 DS Pixel spacing|00280100 US Bits allocated|00280101 US Bits stored|00280102 US High bit|00280103 US Pixel representation|00281050 DS Window center|00281051 DS Window width|00281052 DS Rescale intercept|00281053 DS Rescale slope|00282110 CS Lossy compression|00321032 PN Requesting physician|00321033 LO Requesting service|00321060 LO Requested procedure|00324000 LT Study comments|00380010 LO Admission ID|00380500 LO Patient state|00400254 LO Performed procedure|00401001 SH Requested procedure ID|7FE00010 OW Image';
  const DICT = new Map(); for (const s of TABLE.split('|')) DICT.set(parseInt(s.slice(0, 8), 16), [s.slice(9, 11), s.slice(12)]);
  // Tags that are kept for every file after a scan
  const META = [0x00020010, 0x00080005, 0x00080016, 0x00080020, 0x00080050, 0x00080060, 0x00080070, 0x00080080, 0x00081010, 0x00081030, 0x0008103E, 0x00100010, 0x00100020, 0x00100030, 0x00100040, 0x00102201, 0x00102297, 0x0020000D, 0x0020000E];
  const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0');
  const group = t => t >>> 16, low = t => t & 0xFFFF;
  const show = t => hex(group(t), 4) + ',' + hex(low(t), 4);
  const nameOf = t => { const x = DICT.get(t); return x ? x[1] : (group(t) & 1) ? 'Private tag' : low(t) === 0 ? 'Group length' : ''; };
  const dictVr = t => { const x = DICT.get(t); return x ? x[0] : low(t) === 0 ? 'UL' : 'UN'; };
  const parseTag = s => { const h = s.replace(/[,() ]/g, ''); return /^[0-9a-fA-F]{8}$/.test(h) ? parseInt(h, 16) : 0; };
  const vr2 = s => s.charCodeAt(0) << 8 | s.charCodeAt(1);
  const LONG = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV'].map(vr2)), SQ = vr2('SQ'), UN = vr2('UN');
  const LOCKED = new Set(['SQ', 'UI', 'OB', 'OW', 'UN', 'US', 'UL', 'SS', 'SL', 'FL', 'FD', 'AT', 'OF', 'OD', 'OL', 'OV']);
  // Values that identify the image or describe its pixels are never edited
  const locked = (t, vr) => { const g = group(t); return g < 8 || g === 0x0028 || g === 0x7FE0 || (g & 1) === 1 || LOCKED.has(vr) || t === 0x00080005 || t === 0x00080060; };
  const MAXLEN = { AE: 16, CS: 16, SH: 16, DS: 16, LO: 64, PN: 194, IS: 12, DA: 8, TM: 16, AS: 4, ST: 1024, LT: 10240 };
  function isDate(v) {
    if (!/^\d{8}$/.test(v)) return false; const y = +v.slice(0, 4), m = +v.slice(4, 6), d = +v.slice(6); if (y < 1 || m < 1 || m > 12 || d < 1) return false;
    return d <= [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  }
  // "" when the value fits the tag, otherwise what is wrong
  function check(tag, vr, v) {
    if (!v.length) return ''; if (vr === 'DA' && !isDate(v)) return 'Write the date as YYYYMMDD, for example 20190314';
    const m = MAXLEN[vr] || 0; if (m) for (const one of vr === 'ST' || vr === 'LT' || vr === 'UT' ? [v] : v.split('\\')) if (one.length > m) return 'At most ' + m + ' characters fit in ' + (nameOf(tag) || show(tag)); return '';
  }

  // ---- text
  const encs = new Map();
  function oneByte(label, iso) {
    // Browsers read ISO 8859 as the Windows variant. The control characters 80-9F are put back, as in the Windows program
    const t = new Array(256); let d = null; if (label) try { d = new TextDecoder(label); } catch { }
    for (let i = 0; i < 256; i++) t[i] = i < 128 || !d || (iso && i < 160) ? String.fromCharCode(i) : d.decode(new Uint8Array([i])); const back = new Map(); t.forEach((c, i) => { if (c !== '\uFFFD' && !back.has(c)) back.set(c, i); });
    return { single: true, read(b, a, e) { let s = ''; for (let i = a; i < e; i++) s += t[b[i]]; return s; }, write(s) { const o = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) { const c = back.get(s[i]); if (c === undefined) return null; o[i] = c; } return o; } };
  }
  const Latin = oneByte('', false);
  function manyBytes(label, utf) {
    const d = new TextDecoder(label, { ignoreBOM: true }); let back = null;
    // Browsers can only write UTF-8. For the others the table is built by reading every pair of bytes once
    const table = () => { back = new Map(); for (let a = 0x81; a < 0xFF; a++) for (let b = 0x40; b < 0xFF; b++) { const c = d.decode(new Uint8Array([a, b])); if (c.length === 1 && c !== '\uFFFD' && !back.has(c)) back.set(c, a << 8 | b); } };
    return { utf, read: (b, a, e) => d.decode(b.subarray(a, e)), write(s) { if (utf) { const o = new TextEncoder().encode(s); return s === d.decode(o) ? o : null; } if (!/[^\x00-\x7F]/.test(s)) return Latin.write(s); if (label === 'iso-2022-jp') return null; if (!back) table(); const o = []; for (const c of s) { const x = c.charCodeAt(0) < 128 ? c.charCodeAt(0) : back.get(c); if (x === undefined) return null; if (x > 255) o.push(x >> 8); o.push(x & 255); } return new Uint8Array(o); } };
  }
  const plainText = { ...Latin, none: true }, unknownText = { ...Latin, unknown: true };
  // none: no character set, or only plain letters. unknown: only plain letters can be written
  function charset(cs) {
    let e = encs.get(cs); if (e) return e; const x = cs.split('\\').map(y => y.trim()).filter(y => y).pop() || '', m = /^ISO.*IR[ _-]*(\d+)$/.exec(x), iso = n => oneByte('iso-8859-' + n, true);
    try {
      if (!x) e = plainText; else if (x === 'GB18030' || x === 'GBK') e = manyBytes('gb18030'); else switch (m ? +m[1] : 0) {
        case 6: e = plainText; break; case 100: e = Latin; break; case 101: e = iso(2); break; case 109: e = iso(3); break; case 110: e = iso(4); break; case 144: e = iso(5); break; case 127: e = iso(6); break; case 126: e = iso(7); break; case 138: e = iso(8); break; case 148: e = iso(9); break; case 203: e = iso(15); break;
        case 13: e = manyBytes('shift_jis'); break; case 166: e = oneByte('windows-874', false); break; case 87: case 159: e = manyBytes('iso-2022-jp'); break; case 149: e = manyBytes('euc-kr'); break; case 192: e = manyBytes('utf-8', true); break; default: e = unknownText;
      }
    } catch { e = unknownText; }
    encs.set(cs, e); return e;
  }
  const trim = s => { let a = 0, e = s.length; while (a < e && (s[a] === ' ' || s[a] === '\0')) a++; while (e > a && (s[e - 1] === ' ' || s[e - 1] === '\0')) e--; return s.slice(a, e); };
  const ascii = (b, a, e) => { let s = ''; for (let i = a; i < e; i++) s += b[i] < 128 ? String.fromCharCode(b[i]) : '?'; return s; };
  const up = c => c >= 65 && c <= 90;
  const STRANGE = 'The tags cannot be understood', missing = n => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
  const number = (v, single) => { if (!isFinite(v)) return isNaN(v) ? 'NaN' : v > 0 ? '∞' : '-∞'; if (Object.is(v, -0)) return '-0'; let s = String(v); if (single) for (let p = 1; p < 10; p++) { const x = Number(v.toPrecision(p)); if (Math.fround(x) === v) { s = String(x); break; } } return s; };

  // One piece of a compressed image
  const item = (b, p) => ({ tag: ((b[p] | b[p + 1] << 8) << 16 | b[p + 2] | b[p + 3] << 8) >>> 0, len: (b[p + 4] | b[p + 5] << 8 | b[p + 6] << 16 | b[p + 7] << 24) >>> 0 });
  // What may follow the image: nothing, zeros or more tags
  const after = (t, p) => { let q = p; while (q < t.length && !t[q]) q++; const g = t[p] | t[p + 1] << 8; return q === t.length || (t.length - p >= 8 && g >= 0x7FE0 && g !== 0xFFFE); };
  async function flow(bytes, through, most) {
    const src = new Blob([bytes]).stream().pipeThrough(through).getReader(), parts = []; let n = 0;
    while (true) { const { done, value } = await src.read(); if (done) break; n += value.length; if (n > (most || MAXHEAD)) { src.cancel().catch(() => { }); throw Object.assign(new Error('too large'), { packed: true }); } parts.push(value); }
    const o = new Uint8Array(n); let at = 0; for (const x of parts) { o.set(x, at); at += x.length; } return o;
  }

  // Unpacks deflate and says how much of the input was used, for files where something follows the compressed part. null = the input ends too early
  function unpack(b) {
    const END = {}, wrong = () => { throw Object.assign(new Error('damaged'), { packed: true }); }; let p = 0, hold = 0, have = 0, n = 0, o = new Uint8Array(Math.max(65536, b.length * 4));
    const take = c => { while (have < c) { if (p >= b.length) throw END; hold |= b[p++] << have; have += 8; } const v = hold & (1 << c) - 1; hold >>>= c; have -= c; return v; }, room = c => { if (n + c > MAXHEAD) wrong(); if (n + c > o.length) { const x = new Uint8Array(Math.max(n + c, o.length * 2)); x.set(o); o = x; } };
    const tree = l => { const count = new Uint16Array(16), at = new Uint16Array(16), sym = new Uint16Array(l.length); let left = 1; for (const x of l) count[x]++; count[0] = 0; for (let i = 1; i < 16; i++) { left = left * 2 - count[i]; if (left < 0) wrong(); at[i] = at[i - 1] + count[i - 1]; } l.forEach((x, i) => { if (x) sym[at[x]++] = i; }); return { count, sym }; };
    const read = t => { let code = 0, first = 0, at = 0; for (let i = 1; i < 16; i++) { code |= take(1); const c = t.count[i]; if (code - c < first) return t.sym[at + code - first]; at += c; first = first + c << 1; code <<= 1; } return wrong(); };
    const L = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], X = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0], F = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    try {
      for (let last = 0; !last;) {
        last = take(1); const how = take(2); let a, d; if (how === 3) wrong(); if (how === 0) { hold = have = 0; if (p + 4 > b.length) return null; const c = b[p] | b[p + 1] << 8; if ((c ^ 0xFFFF) !== (b[p + 2] | b[p + 3] << 8)) wrong(); p += 4; if (p + c > b.length) return null; room(c); o.set(b.subarray(p, p + c), n); n += c; p += c; continue; }
        if (how === 1) { a = tree(Array.from({ length: 288 }, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)); d = tree(new Array(30).fill(5)); } else {
          const nl = take(5) + 257, nd = take(5) + 1, nc = take(4) + 4, l = new Array(19).fill(0); if (nl > 286 || nd > 30) wrong(); for (let i = 0; i < nc; i++) l[[16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15][i]] = take(3); const t = tree(l), all = [];
          while (all.length < nl + nd) { const s = read(t); if (s < 16) all.push(s); else { let v = 0, c; if (s === 16) { if (!all.length) wrong(); v = all[all.length - 1]; c = 3 + take(2); } else c = s === 17 ? 3 + take(3) : 11 + take(7); if (all.length + c > nl + nd) wrong(); while (c--) all.push(v); } } if (!all[256]) wrong(); a = tree(all.slice(0, nl)); d = tree(all.slice(nl));
        }
        while (true) { let s = read(a); if (s === 256) break; if (s < 256) { room(1); o[n++] = s; continue; } s -= 257; if (s > 28) wrong(); const len = L[s] + take(X[s]), k = read(d); if (k > 29) wrong(); const far = F[k] + take(k < 4 ? 0 : (k >> 1) - 1); if (far > n) wrong(); room(len); for (let i = 0; i < len; i++, n++) o[n] = o[n - far]; }
      }
    } catch (e) { if (e === END) return null; throw e; } return { out: o.slice(0, n), used: p };
  }

  // The tags of one file, never the image
  class Head {
    constructor() { this.clear(0); }
    clear(len) { this.B = null; this.N = 0; this.fileLen = len; this.E = []; this.dataStart = 0; this.hasMeta = this.explicit = this.big = this.deflated = this.unordered = this.guessed = false; this.raw = null; this.ts = ''; this.pixelPos = -1; this.pixelLen = 0; this.kind = Kind.Ok; this.why = ''; this.need = 0; this.enc = null; }
    // read(from, to) gives the bytes of that part of the file
    async load(len, read) {
      this.clear(len); if (len === 0) return this.bad(Kind.Empty, 'The file is empty');
      try {
        this.B = await read(0, Math.min(FIRST, len)); this.N = this.B.length;
        while (true) {
          this.need = 0; let k = this.parse();
          if (k === -1) { this.E = []; if (!await this.inflate()) return this.bad(Kind.CutOff, 'The file is cut off: the end of its compressed data is missing'); k = this.parse(true); return this.need ? this.bad(Kind.CutOff, 'The file is cut off') : this.kind = k; }
          if (!this.need) return this.kind = k; if (this.N >= len) return this.bad(Kind.CutOff, 'The file is cut off');
          const want = Math.min(len, Math.max(this.need + 16384, this.N * 2)); if (want > MAXHEAD) return this.bad(Kind.Damaged, 'The header is too large');
          const more = await read(this.N, want); if (!more.length) return this.bad(Kind.CutOff, 'The file is cut off'); const b = new Uint8Array(this.N + more.length); b.set(this.B); b.set(more, this.N); this.B = b; this.N = b.length;
        }
      } catch (e) { this.E = []; return e instanceof RangeError || e instanceof TypeError || e.packed ? this.bad(Kind.Damaged, STRANGE) : this.bad(Kind.NoAccess, e && e.name === 'NotFoundError' ? 'The file is gone' : 'The file cannot be read'); }
    }
    bad(k, w) { this.why = w; return this.kind = k; }
    u16(p) { const b = this.B; return this.big ? b[p] << 8 | b[p + 1] : b[p] | b[p + 1] << 8; }
    u32(p) { const b = this.B; return (this.big ? b[p] << 24 | b[p + 1] << 16 | b[p + 2] << 8 | b[p + 3] : b[p] | b[p + 1] << 8 | b[p + 2] << 16 | b[p + 3] << 24) >>> 0; }
    // One element header. null = more bytes are needed, false = not valid
    read(p, expl) {
      if (p + 8 > this.N) { this.need = p + 8; return null; } const e = { tag: (this.u16(p) << 16 | this.u16(p + 2)) >>> 0, vr: 0, pos: p, val: 0, end: 0, len: 0 }, b = this.B;
      if (group(e.tag) === 0xFFFE || !expl) { e.len = this.u32(p + 4); e.val = p + 8; return e; }
      if (!up(b[p + 4]) || !up(b[p + 5])) return false; e.vr = b[p + 4] << 8 | b[p + 5];
      if (LONG.has(e.vr)) { if (p + 12 > this.N) { this.need = p + 12; return null; } e.len = this.u32(p + 8); e.val = p + 12; } else { e.len = this.u16(p + 6); e.val = p + 8; } return e;
    }
    // Past the end of a sequence with unknown length. -1 = more bytes, -2 = damaged
    skipSeq(p, expl, depth) {
      if (depth > 40) return -2;
      while (true) {
        let e = this.read(p, false); if (!e) return e === null ? -1 : -2; if (e.tag === 0xFFFEE0DD) return p + 8; if (e.tag !== 0xFFFEE000) return -2;
        if (e.len !== UNKNOWN) { if (e.len > this.fileLen || e.len > MAXHEAD) return -2; p += 8 + e.len; continue; } p += 8;
        while (true) {
          e = this.read(p, expl); if (!e) return e === null ? -1 : -2; if (e.tag === 0xFFFEE00D) { p += 8; break; }
          if (e.len === UNKNOWN) { p = this.skipSeq(e.val, expl && e.vr !== UN, depth + 1); if (p < 0) return p; } else { if (e.len > this.fileLen || e.len > MAXHEAD) return -2; p = e.val + e.len; }
        }
      }
    }
    // -1 = the tags are compressed
    parse(inflated) {
      const b = this.B; let p = 0, e; const more = Kind.CutOff; this.E = []; this.big = this.unordered = this.guessed = false;
      if (!inflated) {
        this.ts = ''; this.hasMeta = false; if (this.N >= 4 && b[0] === 0x44 && b[1] === 0x49 && b[2] === 0x43 && b[3] === 0x4D) return this.bad(Kind.Damaged, 'The first part of the file header is missing'); this.hasMeta = this.N >= 132 && b[128] === 0x44 && b[129] === 0x49 && b[130] === 0x43 && b[131] === 0x4D;   // first, because the 128 bytes before it may be anything
        if (!this.hasMeta && this.N >= 4 && b[0] === 0x50 && b[1] === 0x4B && b[2] === 3 && b[3] === 4) return this.bad(Kind.Zip, 'Zip archive');
        if (this.hasMeta) p = 132; else {
          const no = () => this.bad(Kind.NotDicom, 'Not a DICOM file'); if (this.N < 16) return no(); const g = b[0] | b[1] << 8, el = b[2] | b[3] << 8; if (g !== 2 && g !== 8) return no(); const vr = up(b[4]) && up(b[5]);
          if (!vr && (this.u32(4) > 1024 || el > 0x0100)) return no(); if (vr && !(g === 2 || el <= 0x0100)) return no();
        }
        while (true) {
          if (p + 8 > this.N) { if (p >= this.fileLen) break; this.need = p + 8; return more; } if ((b[p] | b[p + 1] << 8) !== 2) break;
          e = this.read(p, true); if (e === null) return more; if (!e || e.len > 1 << 20) return this.bad(Kind.Damaged, 'The file header is damaged');
          e.end = e.val + e.len; if (e.end > this.N) { this.need = e.end; return more; } this.E.push(e); if (e.tag === 0x00020010) this.ts = this.tsOf(e.val, e.len); p = e.end;
        }
        this.dataStart = p; this.ownTs = this.ts; if (p + 6 > this.N) { if (p >= this.fileLen) return this.bad(Kind.CutOff, 'The file has no tags after the header'); this.need = p + 8; return more; }
        if (this.ts === '1.2.840.10008.1.2.1.99') { if (this.N < this.fileLen) { this.need = Math.min(this.fileLen, MAXHEAD + 1); return more; } return -1; }
        this.big = this.ts === '1.2.840.10008.1.2.2'; this.explicit = this.ts !== '1.2.840.10008.1.2' && this.ts.length > 0;
        const looks = up(b[p + 4]) && up(b[p + 5]);
        // The header says one thing and the tags another: the PACS would read it wrong. Private formats of manufacturers may be either
        if (looks !== this.explicit && this.ts.startsWith('1.2.840.10008.1.2') && (looks || this.fileLen - p >= 16)) { this.guessed = true; this.explicit = looks; return this.bad(Kind.Damaged, 'The file header does not match the tags: it says ' + (looks ? 'implicit' : 'explicit') + ' format'); }
        if (looks !== this.explicit) { this.explicit = looks; if (!this.ts) this.ts = looks ? '1.2.840.10008.1.2.1' : '1.2.840.10008.1.2'; }
      } else { this.dataStart = 0; this.explicit = true; }
      let prev = 0; const len = this.fileLen, after = () => this.bad(Kind.Damaged, 'The tags are damaged after ' + show(prev));
      while (true) {
        if (p >= len) { if (p > len) return this.bad(Kind.CutOff, 'The file is cut off'); break; }
        if (len - p < 8) { if (this.N < len) { this.need = Math.min(len, MAXHEAD + 1); return more; } let zero = true; for (let i = p; i < this.N; i++) if (b[i]) zero = false; if (zero) break; return this.bad(Kind.CutOff, 'The file is cut off'); }
        e = this.read(p, this.explicit); if (e === null) return more; if (!e) return after();
        if (e.tag === 0 && e.len === 0) { if (len - p > 4096 && !this.deflated) return this.bad(Kind.Damaged, 'The rest of the file is empty after ' + show(prev)); break; } if (e.tag <= prev) { if (group(e.tag) < 8) return after(); this.unordered = true; } prev = e.tag;
        if (e.tag === 0x7FE00010 || e.tag === 0x7FE00008 || e.tag === 0x7FE00009) {
          this.pixelPos = e.val; this.pixelLen = e.len; e.end = e.val; this.E.push(e); if (e.len === UNKNOWN && (!this.ownTs || PLAIN.has(this.ownTs))) { this.guessed = true; return this.bad(Kind.Damaged, this.ownTs ? 'The image is compressed, but the file header says that it is not' : 'The image is compressed, but the file does not say how (no transfer syntax)'); }
          if (e.len !== UNKNOWN && e.val + e.len > len + 1) return this.bad(Kind.CutOff, 'The image is cut off: ' + missing(e.val + e.len - len) + ' bytes are missing'); if (e.len === UNKNOWN && len - e.val < 16) return this.bad(Kind.CutOff, 'The image is cut off'); break;
        }
        if (e.len === UNKNOWN) {
          const wrong = () => this.bad(Kind.Damaged, 'The tags are damaged at ' + show(e.tag)); if (this.explicit && e.vr !== SQ && e.vr !== UN) return wrong();
          const q = this.skipSeq(e.val, this.explicit && e.vr !== UN, 0); if (q === -1) return more; if (q === -2) return wrong(); e.end = q;
        } else { if (e.val + e.len > MAXHEAD && e.val + e.len <= len) return this.bad(Kind.Damaged, 'The header is too large'); if (e.val + e.len > len) return this.bad(Kind.CutOff, 'The file is cut off at ' + show(e.tag)); e.end = e.val + e.len; }
        if (e.end > this.N) { this.need = e.end; return more; } this.E.push(e); p = e.end;
      }
      return this.E.length ? Kind.Ok : this.bad(Kind.Damaged, 'The file has no tags');
    }
    async inflate() {
      const raw = this.B.slice(0, this.dataStart), part = this.B.subarray(this.dataStart, this.N), len = part.length, most = e => { if (e.packed) throw e; }; let end = len, o; while (end && !part[end - 1]) end--;
      // One zero may be added after the compressed part to make its length even. Browsers do not accept it, nor anything else that follows
      if (len - end < 4) { try { o = await flow(part, new DecompressionStream('deflate-raw')); } catch (e) { most(e); if (end < len) try { o = await flow(part.subarray(0, -1), new DecompressionStream('deflate-raw')); } catch (x) { most(x); } } }
      // Zeros at the end may also be what was never written of a file that is cut off. Data that ends before them is whole
      if (!o) { const r = unpack(len - end < 4 ? part : part.subarray(0, end)); if (!r || (r.used > end && r.used < len - 1)) return false; o = r.out; }
      this.raw = raw; this.B = o; this.N = this.fileLen = o.length; return this.deflated = true;
    }
    // After load: is the end of a compressed image there? One small read at the end of the file is nearly always enough
    async checkEnd(read) {
      if (this.kind !== Kind.Ok || this.deflated || this.pixelPos <= 0 || this.pixelLen !== UNKNOWN) return this.kind; const len = this.fileLen; let t;
      try {
        if (this.N < len) {
          const n = Math.min(4096, len - this.pixelPos); t = await read(len - n, len); if (t.length < n) return this.bad(Kind.CutOff, 'The file is cut off');
          for (let i = n - 8; i >= 0; i--) if (t[i] === 0xFE && t[i + 1] === 0xFF && t[i + 2] === 0xDD && t[i + 3] === 0xE0 && !t[i + 4] && !t[i + 5] && !t[i + 6] && !t[i + 7] && after(t, i + 8)) return this.kind;
        }
        for (let p = this.pixelPos; ;) {   // piece by piece
          if (p + 8 > len) return this.bad(Kind.CutOff, 'The end of the image is missing'); let b = this.B, a = p; if (p + 8 > this.N) { b = await read(p, p + 8); a = 0; if (b.length < 8) return this.bad(Kind.CutOff, 'The file is cut off'); }
          const x = item(b, a); if (x.tag === 0xFFFEE0DD) return this.kind; if (x.tag !== 0xFFFEE000) return this.bad(Kind.Damaged, 'The image data is damaged'); if (p + 8 + x.len > len) return this.bad(Kind.CutOff, 'The image is cut off'); p += 8 + x.len;
        }
      } catch { return this.bad(Kind.NoAccess, 'The file cannot be read'); }
    }
    // Reads the whole file, so bad sectors are found too. halt() = true stops it, and then the answer is null
    async full(read, halt) {
      if (this.kind !== Kind.Ok) return this.kind; const len = this.fileLen; let pos = 0, next = this.pixelLen === UNKNOWN && this.pixelPos > 0 ? this.pixelPos : -1, end = next < 0, have = 0; const hd = new Uint8Array(8), step = 1 << 20; if (this.deflated) return this.kind;
      try {
        while (pos < len) {
          if (halt && halt()) return null; const b = await read(pos, Math.min(len, pos + step)), n = b.length; if (!n) break;
          while (!end && next < pos + n) { let p = next + have - pos; while (have < 8 && p < n) hd[have++] = b[p++]; if (have < 8) break; have = 0; const x = item(hd, 0); if (x.tag === 0xFFFEE0DD) end = true; else if (x.tag === 0xFFFEE000 && next + 8 + x.len <= len) next += 8 + x.len; else return x.tag === 0xFFFEE000 ? this.bad(Kind.CutOff, 'The image is cut off') : this.bad(Kind.Damaged, 'The image data is damaged'); }
          pos += n;
        }
      } catch { return this.bad(Kind.NoAccess, 'The file cannot be read'); }
      if (pos < len) return this.bad(Kind.CutOff, 'The file is cut off'); if (!end) return this.bad(Kind.CutOff, 'The end of the image is missing'); return this.kind;
    }
    tsOf(p, n) { const b = this.B; while (n > 0 && (b[p + n - 1] === 0 || b[p + n - 1] === 32)) n--; return ascii(b, p, p + n); }
    find(tag) {
      const E = this.E; if (this.unordered) return E.findIndex(e => e.tag === tag);
      let a = 0, z = E.length - 1; while (a <= z) { const m = (a + z) >> 1, t = E[m].tag; if (t === tag) return m; if (t < tag) a = m + 1; else z = m - 1; } return -1;
    }
    charset() { if (this.enc) return this.enc; const i = this.find(0x00080005), e = this.E[i]; return this.enc = i < 0 || !e.len || e.len > 1024 ? plainText : charset(trim(ascii(this.B, e.val, e.end))); }
    str(tag) { const i = this.find(tag); return i < 0 ? '' : this.at(i); }
    vrOf(i) { const e = this.E[i]; return e.vr !== 0 && e.vr !== UN ? String.fromCharCode(e.vr >> 8, e.vr & 255) : dictVr(e.tag); }
    at(i) {
      const e = this.E[i], b = this.B; if (!e.len || e.len === UNKNOWN || group(e.tag) === 0x7FE0) return '';
      switch (this.vrOf(i)) {
        case 'US': { const o = []; for (let k = 0; k + 2 <= e.len && k < 64; k += 2) o.push(this.u16(e.val + k)); return o.join('\\'); }
        case 'SS': return e.len < 2 ? '' : String(this.u16(e.val) << 16 >> 16);
        case 'UL': return e.len < 4 ? '' : String(this.u32(e.val));
        case 'SL': return e.len < 4 ? '' : String(this.u32(e.val) | 0);
        case 'FL': return e.len < 4 ? '' : number(new DataView(b.buffer, b.byteOffset).getFloat32(e.val, !this.big), true);
        case 'FD': return e.len < 8 ? '' : number(new DataView(b.buffer, b.byteOffset).getFloat64(e.val, !this.big), false);
        case 'AT': return e.len < 4 ? '' : show((this.u16(e.val) << 16 | this.u16(e.val + 2)) >>> 0);
        case 'OB': case 'OW': case 'OF': case 'OD': case 'OL': case 'OV': case 'SQ': case 'UN': return '';
      }
      return trim(this.charset().read(b, e.val, e.end));
    }
    // Where the part that is copied unchanged begins: the image, or whatever follows the last tag
    get bodyStart() { const l = this.E[this.E.length - 1]; return !l ? this.dataStart : group(l.tag) === 0x7FE0 ? l.pos : l.end; }
    meta() { return META.map((t, i) => i ? this.str(t) : this.ts); }
    // Problems that only show when the whole header is known
    verdict() { if (this.kind !== Kind.Ok) return; const i = this.find(0x00080018); if (i < 0 || !this.sop()) this.bad(Kind.Damaged, 'The image has no ID (SOP Instance UID)'); else if (this.pixelPos < 0 && this.find(0x00080060) < 0) this.bad(Kind.Damaged, 'The file has neither image nor modality'); }
    // The Windows program writes this in images where it has filled out a part that was missing
    partial() { if (this.kind === Kind.Ok && this.str(0x00204000).startsWith('INCOMPLETE IMAGE')) this.bad(Kind.Held, 'Part of the image is missing and was filled out. It is not used until you allow it'); }
    sop() { const i = this.find(0x00080018); if (i < 0) return ''; const e = this.E[i]; let z = e.end; while (z > e.val && (this.B[z - 1] === 0 || this.B[z - 1] === 32)) z--; return Latin.read(this.B, e.val, z); }
  }

  // ---- changes
  // rule: { tag, how, find, value, from, ifTag, ifHow, ifText, anon }. how: set, empty, replace, prefix, suffix, trim, map (value = Map), copy (from = the other tag), and those of wash.js: code, year, strip
  // if...: only in files where another tag, or the same, has this value. at(tag) gives a value as it is after the rules before this one. Capital letters make no difference
  function hits(r, at) {
    if (!r.ifTag) return true; const v = (at(r.ifTag) || '').toUpperCase(), t = (r.ifText || '').toUpperCase(); switch (r.ifHow) { case 'has': return v.includes(t); case 'is': return v === t; case 'starts': return v.startsWith(t); case 'not': return !v.includes(t); case 'empty': return !v; case 'filled': return !!v; } throw new Error('The condition is not known: ' + r.ifHow);
  }
  function apply(r, v, at, when) {
    if (!hits(r, when || at)) return v; switch (r.how) { case 'copy': return at(r.from) || v; case 'code': case 'year': return E.recode(r, v, at); case 'newid': return r.value || v;
      case 'set': return r.value; case 'empty': return ''; case 'replace': return r.find ? v.split(r.find).join(r.value) : v; case 'prefix': return !v || v.startsWith(r.value) ? v : r.value + v; case 'suffix': return !v || v.endsWith(r.value) ? v : v + r.value;
      case 'trim': return v.replace(/\s+/g, ' ').trim(); case 'map': return r.value.has(v) ? r.value.get(v) : v;
    } return v;
  }
  // The corrections of one more run on top of the earlier ones: { names: Map from the name in the file to the clinic, rules }. Copies are always made from the originals with all of them, and the newest wins
  // names of the new ones: a clinic that is the same as the name takes an earlier link away
  const NONE = { names: new Map(), rules: [], anon: null }, idOf = r => [r.tag, r.how, r.find || '', r.how === 'map' ? [...r.value].join('\x1F') : r.value || '', ...r.ifTag ? [r.ifTag, r.ifHow, r.ifText || ''] : [], ...r.from ? ['from', r.from] : []].join('\x1E');
  function merge(old, more) {
    const names = new Map(old.names); let rules = [...old.rules]; for (const [k, v] of more.names || []) if (k === v) names.delete(k); else names.set(k, v);
    for (const r of more.rules || []) { const id = idOf(r); rules = rules.filter(x => idOf(x) !== id && !((r.how === 'set' || r.how === 'empty') && !r.ifTag && x.tag === r.tag)); if (r.how === 'map') rules = rules.map(x => x.how === 'map' && x.tag === r.tag ? { ...x, value: new Map([...x.value].filter(([k]) => !r.value.has(k))) } : x).filter(x => x.how !== 'map' || x.value.size); rules.push(r); } return { names, rules, anon: more.anon === undefined ? old.anon : more.anon };
  }
  // anon: { kinds, secret }, or null. It is always done last, also after typed values, so an anonymised image stays anonymised
  // The rules for one file. typed: Map from tag to value from the tag editor, which wins
  const rulesOf = (fix, typed) => [...fix.names.size ? [{ tag: 0x00080080, how: 'map', value: fix.names, named: true }] : [], ...fix.rules].filter(r => !typed || !typed.has(r.tag)).concat(typed ? [...typed].map(([tag, value]) => ({ tag, how: tag === SOP ? 'newid' : 'set', find: '', value: tag === SOP ? '' : value })) : []).concat(fix.anon ? E.anonRules(fix.anon.kinds, fix.anon.secret) : []);
  // A new ID for an image that has the same one as another image. The same file always gets the same, so a PACS never gets it twice. sha: of the whole file
  const SOP = 0x00080018, digest = async b => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
  async function newId(sop, blob) { const h = await digest(join([Latin.write(sop + '|'), await digest(await blob.arrayBuffer())])); h[6] = h[6] & 15 | 0x80; h[8] = h[8] & 63 | 0x80; return '2.25.' + BigInt('0x' + [...h.subarray(0, 16)].map(x => hex(x, 2)).join('')); }
  // The file header with another ID. Everything else in it is copied as it is
  function idHeader(h, uid) {
    if (h.deflated) throw new Error('The whole file is compressed, so it cannot get a new ID. Choose one of the images instead'); const id = element(0x00020003, 'UI', bytes(uid, 'UI', Latin), true, false), o = []; let put = false, first = h.dataStart; for (const e of h.E) { if (e.pos >= h.dataStart) break; if (e.pos < first) first = e.pos; if (e.tag === 0x00020000) continue; if (e.tag >= 0x00020003 && !put) { put = true; o.push(id); } if (e.tag !== 0x00020003) o.push(h.B.subarray(e.pos, e.end)); }
    if (!put && o.length) o.push(id); const m = join(o), n = new Uint8Array(4); new DataView(n.buffer).setUint32(0, m.length, true); return join([h.B.subarray(0, first), ...m.length ? [element(0x00020000, 'UL', n, true, false), m] : []]);
  }
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  // Part of the old text is kept, so it must have been understood completely
  function readable(h, i, old) { const e = h.E[i], b = h.B; let p = e.val, q = e.end, high = false; for (let k = p; k < q; k++) if (b[k] > 126) high = true; if (!high) return true; while (q > p && (b[q - 1] === 0 || b[q - 1] === 32)) q--; while (p < q && (b[p] === 0 || b[p] === 32)) p++; const w = h.charset().write(old); return !!w && same(w, b.subarray(p, q)); }
  function plan(h, rules) {
    let named = false; const o = [], at = t => { const c = o.find(x => x.tag === t); return c ? c.neu : h.str(t); }, when = t => named && t === 0x00080080 ? h.str(t) : at(t);   // conditions see the clinic name that the file has
    const unread = t => new Error('The characters in ' + show(t) + ' cannot be read with the character set of the file');
    for (const r of rules) {
      if (r.how === 'strip') { const bad = E.wash(h, r.value.split(','), o); if (bad) throw new Error(bad); continue; }
      const i = h.find(r.tag), vr = i >= 0 ? h.vrOf(i) : dictVr(r.tag); let c = o.find(x => x.tag === r.tag); const old = i >= 0 ? h.at(i) : '', now = c ? c.neu : old, v = apply(r, now, at, when) || ''; if (r.tag === 0x00080080) named = !!r.named;
      if ((i < 0 && !v) || v === now) continue; if (r.how !== 'newid' && locked(r.tag, vr)) throw new Error(show(r.tag) + ' cannot be changed'); const bad = check(r.tag, vr, v); if (bad) throw new Error(bad); if (v.includes('\uFFFD')) throw unread(r.tag);
      if (!c && i >= 0 && ['replace', 'prefix', 'suffix', 'trim'].includes(r.how) && !readable(h, i, old)) throw unread(r.tag); if (!c) { c = { tag: r.tag, old, neu: '' }; o.push(c); } c.neu = v; if (r.anon) c.anon = true; if (v) { c.gone = false; c.raw = null; }
    }
    return o.filter(x => x.old !== x.neu || x.gone);
  }
  function bytes(v, vr, enc) { const b = enc.write(v); if (!b) throw new Error('The characters in ' + v + ' cannot be written'); if (!(b.length & 1)) return b; const o = new Uint8Array(b.length + 1); o.set(b); o[b.length] = vr === 'UI' ? 0 : 32; return o; }
  function element(tag, vr, v, expl, big) {
    const long = ['UT', 'UC', 'UR', 'OB', 'UN'].includes(vr), o = new Uint8Array((expl && long ? 12 : 8) + v.length), d = new DataView(o.buffer); d.setUint16(0, group(tag), !big); d.setUint16(2, low(tag), !big);
    if (!expl) d.setUint32(4, v.length, !big); else { o[4] = vr.charCodeAt(0); o[5] = vr.charCodeAt(1); if (long) d.setUint32(8, v.length, !big); else { if (v.length > 65534) throw new Error('The value is too long for ' + show(tag)); d.setUint16(6, v.length, !big); } }
    o.set(v, o.length - v.length); return o;
  }
  // The file header of an anonymised file: an empty beginning, and without what programs may have written there themselves
  function bareHeader(b, end) {
    const d = new DataView(b.buffer, b.byteOffset, b.byteLength), o = []; let p = 132, n = 0, len = -1; while (p + 8 <= end) { const e = b[p + 2] | b[p + 3] << 8, long = ['OB', 'UN', 'OW', 'SQ', 'UT'].includes(ascii(b, p + 4, p + 6)), k = long ? 12 + (p + 12 <= end ? d.getUint32(p + 8, true) : end) : 8 + d.getUint16(p + 6, true); if (p + k > end) throw new Error('The file header is damaged'); if (e === 0 && k === 12) len = n + 8; if (e < 0x13) { o.push(b.slice(p, p + k)); n += k; } p += k; }
    const m = join([new Uint8Array(128), b.subarray(128, 132), ...o]); if (len >= 0) new DataView(m.buffer).setUint32(132 + len, n - len - 4, true); return m;
  }
  const isAnon = l => l.some(c => c.anon);
  // The new beginning of the data: everything before the image. Untouched tags are copied byte by byte. For compressed (deflated) files it is the beginning after unpacking
  // A change can also take the whole tag away (gone), or have the whole tag as it is written (raw)
  function build(h, changes) {
    let enc = h.charset(), setCs = false;
    if (changes.some(c => /[^\x00-\x7E]/.test(c.neu))) {
      const ci = h.find(0x00080005), cs = ci < 0 ? '' : trim(ascii(h.B, h.E[ci].val, h.E[ci].end)), none = !cs || cs === 'ISO_IR 6' || cs === 'ISO 2022 IR 6'; if (none) { setCs = true; enc = Latin; }
      else if (cs.includes('\\')) throw new Error('The file uses several character sets. Only plain letters can be written');
      else if (enc.unknown || enc.none) throw new Error('The character set ' + cs + ' is not known. Only plain letters can be written');
      else if (cs.endsWith('IR 87') || cs.endsWith('IR 149')) throw new Error('The character set ' + cs + ' needs codes between the letters. Only plain letters can be written');
      for (const c of changes) { const b = enc.write(c.neu); if (!b || c.neu.includes('\uFFFD') || (cs.endsWith('IR 13') && b.length !== c.neu.length)) throw new Error('The ' + c.neu.length + ' characters for ' + show(c.tag) + ' ' + nameOf(c.tag) + (none ? ' do not fit ISO 8859-1' : ' do not fit the character set of the file')); }
    }
    const own = changes.filter(c => c.gone || c.raw), raw = new Map(own.map(c => [c.tag, c.gone ? null : c.raw])), put = new Map(changes.filter(c => !raw.has(c.tag)).map(c => [c.tag, c.neu])); if (setCs) put.set(0x00080005, 'ISO_IR 100'); const groups = new Set([...put.keys(), ...raw.keys()].map(group)), add = [...put.keys()].filter(t => h.find(t) < 0).sort((a, b) => a - b), done = new Set(), end = h.bodyStart, out = []; let from = 0, top = null; if (put.has(SOP)) top = idHeader(h, put.get(SOP)); if (h.hasMeta && !h.deflated && h.dataStart >= 132 && isAnon(changes)) top = bareHeader(top || h.B, top ? top.length : h.dataStart); if (top) { out.push(top); from = h.dataStart; }
    const copy = to => { if (to > from) out.push(h.B.subarray(from, to)); }, write = (tag, vr) => { if (vr === 'UN') vr = 'LO'; out.push(element(tag, vr, bytes(put.get(tag), vr, enc), h.explicit, h.big)); };
    for (let i = 0; i < h.E.length; i++) {
      const e = h.E[i]; if (group(e.tag) < 8 && e.pos < h.dataStart) continue; if (e.pos >= end) break;
      while (add.length && add[0] < e.tag) { copy(e.pos); from = e.pos; const t = add.shift(); write(t, dictVr(t)); }
      if ((low(e.tag) === 0 && groups.has(group(e.tag))) || e.tag === 0x00080001) { copy(e.pos); from = e.end; }   // the old length of the group is no longer right and is optional
      else if (raw.has(e.tag)) { copy(e.pos); from = e.end; if (raw.get(e.tag) && !done.has(e.tag)) { done.add(e.tag); out.push(raw.get(e.tag)); } }
      else if (put.has(e.tag)) { copy(e.pos); from = e.end; if (!done.has(e.tag)) { done.add(e.tag); write(e.tag, h.vrOf(i)); } }   // a tag that is there twice is written once
    }
    copy(end); for (const t of add) write(t, dictVr(t)); return join(out);
  }
  const join = a => { let n = 0; for (const x of a) n += x.length; const o = new Uint8Array(n); n = 0; for (const x of a) { o.set(x, n); n += x.length; } return o; };
  // The whole new file. body = what follows the tags in the old file, never read here
  async function whole(h, head, body, changes = []) {
    if (!h.deflated) return new Blob([head, body]); if (h.N > 256 * 1024 * 1024) throw new Error('The compressed file is too large to change');
    const o = await flow(join([head, h.B.subarray(h.bodyStart)]), new CompressionStream('deflate-raw'), 1024 * 1024 * 1024); const m = isAnon(changes) && h.raw.length > 132 ? bareHeader(h.raw, h.raw.length) : h.raw; return new Blob([m, o, new Uint8Array(o.length + m.length & 1)]);
  }
  // Reads the new file and compares. h = the old file, head = what build gave
  async function verify(h, x, head, changes) {
    const no = t => { throw new Error('The check of the new file failed' + (t ? ': ' + t : '')); }; if (x.kind !== Kind.Ok) no(x.why); if (x.deflated !== h.deflated || x.N < head.length || !same(x.B.subarray(0, head.length), head)) no();
    const id = changes.find(c => c.tag === SOP), sop = id ? id.neu : h.sop(); if (x.pixelPos >= 0 !== h.pixelPos >= 0 || x.pixelLen !== h.pixelLen || x.sop() !== sop || id && h.hasMeta && x.str(0x00020003) !== sop) no(); if (h.deflated && !same(x.B.subarray(head.length), h.B.subarray(h.bodyStart))) no(); for (const c of changes) { const n = x.E.filter(e => e.tag === c.tag).length; if (c.gone ? n : n !== 1 || !c.raw && x.str(c.tag) !== c.neu.replace(/^ +| +$/g, '')) no(show(c.tag)); }
  }
  // Header for a file that has none
  function metaHeader(h) {
    const el = (t, vr, s) => element(t, vr, typeof s === 'string' ? bytes(s.replace(/[^\x00-\x7F]/g, '?'), vr, Latin) : s, true, false), b = join([el(0x00020001, 'OB', new Uint8Array([0, 1])), el(0x00020002, 'UI', h.str(0x00080016)), el(0x00020003, 'UI', h.str(0x00080018)), el(0x00020010, 'UI', h.ts), el(0x00020012, 'UI', '1.2.826.0.1.3680043.10.1457.1')]), n = new Uint8Array(4); new DataView(n.buffer).setUint32(0, b.length, true);
    return join([new Uint8Array(128), new Uint8Array([0x44, 0x49, 0x43, 0x4D]), el(0x00020000, 'UL', n), b]);
  }
  // "" when the header can be added for certain
  const mayHeader = h => h.hasMeta ? 'The file already has a header' : h.guessed || h.deflated || !h.ts ? 'How the image is stored is not known, so a header would only be a guess' : !h.str(0x00080016) || !h.str(0x00080018) ? 'The type or the ID of the image is missing' : '';

  // ---- folder names for sorting
  // A level is one of these, or the number of any tag, for example 0010,2297
  const LEVEL = { Clinic: 0x00080080, 'Patient ID': 0x00100020, Patient: 0x00100020, Owner: 0x00102297, 'Study date': 0x00080020, Year: 0x00080020, 'Year and month': 0x00080020, Modality: 0x00080060, 'Study description': 0x00081030, 'Series description': 0x0008103E, 'Accession number': 0x00080050, Station: 0x00081010, 'Referring vet': 0x00080090, Study: 0x0020000D, Series: 0x0020000E }, LEVELS = Object.keys(LEVEL), isLevel = l => typeof l === 'string' && (l in LEVEL || parseTag(l) > 0 && parseTag(l) < 0x7FE00000);
  // The tags that the scan does not keep. The files have to be read for them
  const farTags = levels => [...new Set(levels.map(l => LEVEL[l] || parseTag(l)).filter(t => !META.includes(t)))], levelName = l => { if (l in LEVEL) return l; const t = parseTag(l), n = DICT.get(t); return n ? n[1] : show(t); };
  // A name that Windows can use for a file or a folder. A name that is cut gets a number, so two long names never become the same folder
  function safe(s, max = 80) {
    let r = ''; for (const c of s.trim()) r += c.length === 2 ? c : /[\x00-\x1F"<>|:*?\\/\uD800-\uDFFF]/.test(c) ? '_' : c; r = r.replace(/[. ]+$/, '');
    if (r.length > max) { const M = 0xFFFFFFFFFFFFFFFFn, C = 0xD6E8FEB86659FD93n; let y = 0x9E3779B97F4A7C15n; const add = v => { y = (y + v) * C & M; }; for (let i = 0; i < r.length; i++) { const c = r.charCodeAt(i); for (const b of [c & 255, c >> 8]) { add(BigInt(b + 1)); y ^= y >> 32n; } } add(257n); y ^= y >> 29n; let n = max - 7; if (/[\uD800-\uDBFF]/.test(r[n - 1])) n--; r = r.slice(0, n).replace(/[. ]+$/, '') + '~' + (y & 0xFFFFFFn).toString(16).padStart(6, '0'); }
    return /^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(COM|LPT)[\d\u00B9\u00B2\u00B3])$/i.test(r.split('.')[0].replace(/ +$/, '')) ? '_' + r : r;
  }
  // Where a file in an archive ends up below the folder. Never outside it. The extension is kept when the name is long
  function inside(full) { const x = full.split(/[/\\]/).filter(y => { y = y.trim(); return y && y !== '.' && y !== '..'; }); return x.map((s, i) => { let ext = ''; const d = s.lastIndexOf('.'); if (i === x.length - 1 && s.length > 180 && d > 0 && s.length - d <= 12) { ext = safe(s.slice(d + 1), 12); if (ext) ext = '.' + ext; s = s.slice(0, d); } return (safe(s, 180) || '_') + ext; }); }
  // clinic: the name of the clinic. mixed: patient IDs, see mixedIds
  // o: { tidy: Bella^Demo is written Bella Demo, get(tag) = the value of a tag that the scan does not keep }
  const iso = d => { if (/^.{4}\..{2}\../.test(d) && d.length === 10) d = d.replace(/\./g, ''); return /^\d{8}$/.test(d) ? d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6) : d; }, neat = v => v.split(/[\^ ]+/).filter(Boolean).join(' ');
  function level(m, l, clinic, mixed, o) {
    const tag = LEVEL[l] || parseTag(l), k = META.indexOf(tag), own = !(l in LEVEL), day = LEVEL[l] === 0x00080020, date = own && dictVr(tag) === 'DA', who = l === 'Patient' || l === 'Owner' || LEVEL[l] === 0x00100020 || own && group(tag) === 0x0010 && !date, id = m[12].trim(); let v = (k >= 0 ? m[k] : o && o.get(tag) || '').trim(), name = m[11].trim(); if (day || date) v = iso(v); if (o && o.tidy) { name = neat(name); if (l === 'Owner') v = neat(v); }
    switch (l) { case 'Clinic': v = clinic; break; case 'Patient': v = !name ? id : !id ? name + ' (no ID)' : name + ' ' + id; break; case 'Year': v = v.length >= 4 ? v.slice(0, 4) : ''; break; case 'Year and month': v = v.length >= 7 ? v.slice(0, 7) : ''; break; }
    v = v.trim(); let s = safe(v); if (!s && !v) { const n = levelName(l); return safe('Unknown ' + (day ? 'date' : /^\p{Lu}[^\p{Lu}]/u.test(n) ? n[0].toLowerCase() + n.slice(1) : n)); }
    // Two patients can have the same name when signs that Windows does not allow are replaced: A/1 and A:1. Then the folder also gets a number made from the whole value, the same every time
    if (who && (s !== v || (l === 'Patient' && id.includes(' ')) || (mixed && mixed.has((l === 'Patient' ? id : v).toUpperCase())))) s += '~' + (key(v) & 0xFFFFFFFFn).toString(16).padStart(8, '0'); return s || '_';
  }
  const key = s => { const M = 0xFFFFFFFFFFFFFFFFn, C = 0xD6E8FEB86659FD93n; let y = 0x9E3779B97F4A7C15n; for (let i = 0; i < s.length; i++) { y = (y + BigInt(s.charCodeAt(i) + 1)) * C & M; y ^= y >> 32n; } y = (y + 65537n) * C & M; return y ^ y >> 29n; };
  // Windows does not see the difference between ab1 and AB1, but they are two patients
  function mixedIds(ids) { const first = new Map(), o = new Set(); for (const s of ids) { if (!/\p{L}/u.test(s)) continue; const u = s.toUpperCase(), a = first.get(u); if (a === undefined) first.set(u, s); else if (a !== s) o.add(u); } return o; }
  const folder = (m, levels, clinic, mixed, o) => levels.map(l => level(m, l, clinic, mixed, o));

  // ---- clinic names that belong together
  // A translation of Likeness and Names in the Windows program. Names are compared word by word. A place or another word of its own counts three times as much as words like clinic
  const fold = s => s.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{Nd}]/gu, '').replace(/ø/g, 'o').replace(/æ/g, 'a');
  // The numbers in a name, in order and without zeros first: "Klinik 01" gives 1, "Klinik 1.2" gives 1.2
  const DIGIT = /^\p{Nd}$/u, ascii10 = d => [...d].map(c => { if (c <= '9') return c; let k = c.codePointAt(0), n = 0; while (DIGIT.test(String.fromCodePoint(--k))) n++; return n % 10; }).join(''), numbers = s => (s.normalize('NFKD').match(/\p{Nd}+/gu) || []).map(d => ascii10(d).replace(/^0+(?=.)/, '')).join('.');
  // The last word when it is a single letter, like b in "Klinik Nord B", otherwise ""
  const letter = s => (/[^\p{L}\p{Nd}](\p{L})[^\p{L}\p{Nd}]*$/u.exec(s.normalize('NFKC').toLowerCase()) || ['', ''])[1];
  // Two names can only be the same clinic when this is the same, however alike they look
  const mark = s => numbers(s) + '/' + letter(s);
  // Only upper and lower case and extra spaces may differ. Everything else, like "Klinik 12" and "Klinik 1.2", can be another clinic
  const strict = s => s.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');
  // Which letters a word has, as 64 bits. Words that share too few cannot be alike, so they are not compared
  function letters(s) { let a = 0, b = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i), k = c < 128 ? c & 63 : c * 31 & 63; if (k < 32) a |= 1 << k; else b |= 1 << k - 32; } return [a, b]; }
  const bits = v => { v -= v >>> 1 & 0x55555555; v = (v & 0x33333333) + (v >>> 2 & 0x33333333); return Math.imul(v + (v >>> 4) & 0x0F0F0F0F, 0x01010101) >>> 24; }, apart = (x, y) => bits(x.has[0] ^ y.has[0]) + bits(x.has[1] ^ y.has[1]);
  const COMMON = /^((region|reg|sma|hus|stor)*djurs?(klin.*|kl|sj|sjh|sju.*|vard.*|mott.*|dokt.*|halso.*|vet.*|prakt.*|spec.*|amb.*|hosp.*)?|hast(en|ar|s)?(klin.*|kl|sj|sju.*|vard.*|mott.*)?|vets?|veter.*|vet(klin|mott|prakt|hosp|sta).*|klin|klinik.*|kl|clin|clinic.*|mott|mottag.*|sjukhus.*|hosp.*|animals?|pets?|equine|small|large|practice|centre|center|centrum|region.*|reg|distrikt.*|rontgen.*|xray|radiolog.*|department|dept|avd|avdelning.*|and|och|the|of|i|vid|at|for|group|gruppen|services?|care|surgery|referrals?)$/;
  const FORMS = new Set(['ab', 'hb', 'kb', 'inc', 'ltd', 'llc', 'as', 'oy', 'aps', 'gmbh']), SHORT = [['kl', 'klinik'], ['klin', 'klinik'], ['clin', 'clinic'], ['sj', 'sjukhus'], ['sjh', 'sjukhus'], ['sjukh', 'sjukhus'], ['mott', 'mottagning'], ['hosp', 'hospital'], ['vet', 'veterinär'], ['vet', 'veterinary'], ['avd', 'avdelning'], ['dept', 'department']];
  // Letters that are wrong. Two that have changed places count as one. Stops at 3
  let D0 = [], D1 = [], D2 = [];
  function typos(a, b) {
    const n = b.length; if (Math.abs(a.length - n) > 2) return 3; for (let j = 0; j <= n; j++) D1[j] = j;
    for (let i = 1; i <= a.length; i++) { D2[0] = i; let least = i; for (let j = 1; j <= n; j++) { let v = Math.min(Math.min(D1[j], D2[j - 1]) + 1, D1[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, D0[j - 2] + 1); D2[j] = v; if (v < least) least = v; } if (least > 2) return 3; const t = D0; D0 = D1; D1 = D2; D2 = t; }
    return Math.min(3, D1[n]);
  }
  const allowed = n => n < 5 ? 0 : n < 8 ? 1 : 2, RING = 1, SHORTER = 2, TYPO = 4, WEAK = 8, FROM = 0.78;   // WEAK: another place, perhaps
  // A sign that may stand for a letter that was lost, such as ? in H?lsta, which is one of two places
  const oddSign = s => /[^\p{L}\p{Nd}\s\p{Mn}\uD800-\uDBFF.,;:\-/&+()[\]'"’´`–]/u.test(s), shortFor = (a, b) => { if (a.length > b.length) [a, b] = [b, a]; return SHORT.some(([s, f]) => a.endsWith(s) && b.endsWith(f) && a.slice(0, -s.length) === b.slice(0, -f.length)); };
  // The only thing that is ticked from the beginning: the same name in another writing. Capitals, spaces, signs, the order of the words and known short forms may differ, nothing else.
  // Solberg and Solberga, or two names where one has another word, can be two clinics however alike they are
  function certain(a, b) {
    if (a.mark !== b.mark || a.letters <= 2 || b.letters <= 2) return false; if (a.low === b.low) return true; if (oddSign(a.name) || oddSign(b.name)) return false; if (a.flat === b.flat) return true; if (a.W.length !== b.W.length) return false;
    const used = [], left = []; for (const x of a.W) { const k = b.W.findIndex((y, j) => !used[j] && y === x); if (k < 0) left.push(x); else used[k] = true; } for (const x of left) { const k = b.W.findIndex((y, j) => !used[j] && x.common && y.common && shortFor(x.T, y.T)); if (k < 0) return false; used[k] = true; } return true;
  }
  function pair(x, y) {
    if (x === y) return [1, 0]; if (x.number || y.number || x.form || y.form) return [0, 0]; const a = x.F, b = y.F, n = Math.min(a.length, b.length); if (a === b) return [1, RING];
    if (x.common === y.common && n >= (x.common ? 2 : 4) && (a.length < b.length ? b.startsWith(a) : a.startsWith(b))) return [x.common ? 0.98 : 0.96, SHORTER | (x.common || n >= 6 ? 0 : WEAK)]; if (n < 4) return [0, 0]; const k = typos(a, b); if (k > allowed(Math.max(a.length, b.length))) return [0, 0]; return [1 - 0.05 * k, TYPO | (x.common || y.common ? 0 : WEAK)];
  }
  // How alike two names are, from 0 to 1, what differs, and if it is certain. Names with different numbers or another lone last letter are never alike
  function score(a, b) {
    const no = [0, '', false], A = a.W, B = b.W; if (a.mark !== b.mark || !A.length || !B.length) return no; if (a.low === b.low) return [1, a.name === b.name ? '' : a.name.toLowerCase() === b.name.toLowerCase() ? 'Capitals' : 'Spaces', true]; const same0 = certain(a, b);
    if (a.fold === b.fold) return [0.98, a.flat !== b.flat ? 'å ä ö' : A.length !== B.length ? 'Spaces' : 'Punctuation', same0];
    const to = A.map(() => -1), used = B.map(() => false); let hit = 0, sum = 0, kinds = 0, key = false, same = true; A.forEach((x, i) => { const j = B.findIndex((y, k) => !used[k] && y === x); if (j < 0) return; used[j] = true; to[i] = j; hit += 2 * x.weight; sum += 2 * x.weight; if (x.key && x.T.length > 1) key = true; });
    A.forEach((x, i) => { if (to[i] >= 0) return; let top = 0, at = -1, how = 0; B.forEach((y, j) => { if (used[j]) return; const [v, h] = pair(x, y); if (v > top) { top = v; at = j; how = h; } }); if (at < 0) return; used[at] = true; to[i] = at; const w = 2 * Math.min(x.weight, B[at].weight); hit += top * w; sum += w; kinds |= how; same = false; if (x.key && B[at].key) key = true; });
    let restA = false, restB = false, keyLeft = false; A.forEach((x, i) => { if (to[i] < 0 && !x.form) { restA = true; sum += x.alone; if (x.key) keyLeft = true; } }); B.forEach((x, j) => { if (!used[j] && !x.form) { restB = true; sum += x.alone; if (x.key) keyLeft = true; } });
    if (!sum) return no; let s = hit / sum; if (same && !restA && !restB) return [0.97, used.includes(false) ? 'Missing word' : to.includes(-1) ? 'Extra word' : 'Punctuation', same0]; let split = false;
    // "Vet. klin." against "Veterinarkliniken": one word written as two
    if (s < 0.9 && A.length !== B.length && key && !keyLeft) { const c1 = (A.length > B.length ? A : B).filter(w => w.common), c2 = (A.length > B.length ? B : A).filter(w => w.common); if (c2.length === 1 && c1.length > 1 && c1.every(w => w.F.length > 1 && c2[0].F.includes(w.F))) { s = 0.94; split = true; kinds = kinds & ~TYPO | SHORTER; restA = restB = false; } }
    if (key && restA !== restB && s < 0.8 && !(kinds & WEAK)) s = 0.8;   // everything in one of the names is also in the other one
    if (s < 0.9 && A.length !== B.length && Math.min(a.fold.length, b.fold.length) >= 10 && typos(a.fold, b.fold) < 2) return [0.93, 'Spaces', false]; if (!key && !split) s *= 0.6; if (a.letters <= 2 || b.letters <= 2) return no;
    const l = []; if (restA && restB) l.push('Other words'); else if (restB) l.push('Missing word'); else if (restA) l.push('Extra word'); if (kinds & TYPO) l.push('Misspelling'); if (kinds & SHORTER) l.push('Abbreviation'); if (!l.length && kinds & RING) l.push('å ä ö'); return [Math.min(s, 0.96), !l.length ? 'Alike' : l[0] + (l.length > 1 ? ', ' + l[1].toLowerCase() : ''), same0];
  }
  // The best spelled name has small and capital letters, letters with rings and dots, whole words and no signs
  const nice = s => (/[À-ɏ]/.test(s.replace(/[×÷]/g, '')) ? 4 : 0) + (s !== s.toUpperCase() && s !== s.toLowerCase() ? 5 : 0) - (/[.?_\uFFFD]|  /.test(s) ? 4 : 0) + (s.trim().includes(' ') ? 3 : 0) + (/klinik|sjukhus|mottagning|hospital|clinic|veterin/i.test(s) ? 2 : 0);
  // rows: [{ name, files }], the most common first. known: Map from name to clinic, '' = the user has said that the name is a clinic of its own. fixed: clinics that are never replaced by a better spelled name.
  // Gives each row clinic, how (Linked, Chosen, Suggestion, Apart or ''), why and sure. Names that only differ in case and extra spaces are linked, others are only suggested
  function suggest(rows, known = new Map(), fixed = new Set()) {
    const words = new Map(), split = new Map(), set = (r, clinic, how, why = '', sure = false) => { r.clinic = clinic; r.how = how; r.why = why; r.sure = sure; };
    const word = (t, number) => { let w = words.get(t); if (!w) { const F = fold(t), form = !number && FORMS.has(t); words.set(t, w = { T: t, F, number, form, common: !number && !form && COMMON.test(F), has: letters(F), chain: false, key: false, near: null, in: [], with: null }); } return w; };
    const of = name => { let p = split.get(name); if (p) return p; const W = []; let flat = '', n = 0; for (const [t] of name.normalize('NFC').toLowerCase().matchAll(/\p{Nd}+|\p{L}+/gu)) { flat += t; const d = DIGIT.test(t[0]); if (!d) n += t.length; W.push(word(d ? t.replace(/^0+(?=.)/, '') : t, d)); } split.set(name, p = { name, low: strict(name), flat, fold: fold(name), mark: mark(name), W, letters: n, key: false }); return p; };
    const part = n => n.includes('\x1F');   // a part of a name that was divided in the Windows program
    for (const [k, v] of known) { if (!part(k)) of(k); of(v); } for (const r of rows) { of(r.name); of(r.name.trim()); }
    // A word that stands together with many different words of their own is the name of a chain or a large town and says little. A misspelled word like clinic is still such a word
    for (const p of split.values()) for (const a of p.W) { if (a.common || a.number || a.form || a.T.length < 2) continue; if (!a.with) a.with = new Set(); if (a.with.size < 6) for (const b of p.W) if (b !== a && !b.common && !b.number && !b.form && b.T.length > 2 && typos(a.F, b.F) > 2) a.with.add(b); }
    const usual = [...words.values()].filter(w => w.common && w.F.length >= 6); for (const w of words.values()) { if (w.common || w.number || w.form || w.F.length < 6) continue; w.common = usual.some(x => { const few = Math.max(w.F.length, x.F.length) < 9 ? 1 : 2; return Math.abs(x.F.length - w.F.length) <= few && apart(x, w) <= 2 * few && typos(w.F, x.F) <= few; }); }
    for (const w of words.values()) { w.chain = !!w.with && w.with.size >= 6; w.with = null; w.key = !w.common && !w.number && !w.form && !w.chain; w.weight = w.form ? 0 : w.key && w.T.length > 1 ? 3 : 1; w.alone = w.chain ? 0.25 : w.weight; } for (const p of split.values()) p.key = p.W.some(w => w.key);
    const S = [...words.values()].filter(w => w.key).sort((a, b) => a.F < b.F ? -1 : a.F > b.F ? 1 : 0), first = f => { let a = 0, z = S.length; while (a < z) { const m = a + z >> 1; if (S[m].F < f) a = m + 1; else z = m; } return a; }, byLength = []; for (const w of S) (byLength[w.F.length] = byLength[w.F.length] || []).push(w);
    // Words that can mean the same as this one
    const near = w => {
      if (w.near) return w.near; const l = [], n = w.F.length; for (let i = first(w.F); i < S.length && (S[i].F === w.F || n >= 4 && S[i].F.startsWith(w.F)); i++) l.push(S[i]); for (let k = 4; k < n; k++) { const x = w.F.slice(0, k); for (let i = first(x); i < S.length && S[i].F === x; i++) l.push(S[i]); }
      if (n >= 4) for (let k = Math.max(4, n - 2); k <= n + 2; k++) { const most = allowed(Math.max(k, n)); if (Math.abs(k - n) <= most) for (const x of byLength[k] || []) if (x.F !== w.F && apart(x, w) <= 2 * most && typos(w.F, x.F) <= most) l.push(x); } return w.near = l;
    };
    const exact = new Map(), equal = new Map(), plain = new Map(), mine = [], maybe = []; let round = 0; const id = p => p.fold + '\n' + p.mark;
    const add = (name, clinic, root) => { const p = of(name), m = { p, clinic, root, round: 0, gone: false, in: [] }; if (!p.W.length) return m; if (!exact.has(id(p))) exact.set(id(p), m); if (p.letters <= 2) return m; if (p.key) { for (const w of p.W) if (w.key && w.in[w.in.length - 1] !== m) w.in.push(m); } else { const l = plain.get(p.mark); if (l) l.push(m); else plain.set(p.mark, [m]); } return m; };
    const put = m => { if (m.p.low && !equal.has(m.p.low)) equal.set(m.p.low, m); }, each = (p, look) => { if (p.key) { for (const w of p.W) if (w.key) for (const n of near(w)) for (const m of n.in) look(m); } else for (const m of plain.get(p.mark) || []) look(m); };
    // The clinic that a name looks most like. Certain ones go first
    const best = (p, me, start) => { round++; if (me) me.round = round; let b = start || null; const look = m => { if (m.round === round || m.gone) return; m.round = round; if (m.p.mark !== p.mark) return; const [v, why, sure] = score(p, m.p); if (v >= FROM && (!b || (sure && !b.sure) || (sure === b.sure && v > b.v))) b = { m, v, why, sure }; }; if (me) { const h = exact.get(id(p)); if (h) look(h); } each(p, look); return b; };
    for (const [k, c] of known) { if (!c) continue; const n = part(k) ? c : k; put(add(n, c, null)); if (c !== n) put(add(c, c, null)); }
    for (const r of rows) {
      set(r, '', ''); const n = r.name, own = n.trim(); if (known.has(n)) { const c = known.get(n); if (c) { set(r, c, 'Chosen'); continue; } if (n) { set(r, own, 'Apart'); add(n, own, null); continue; } } if (!n) continue; const p = of(n), eq = equal.get(p.low); if (eq) { set(r, eq.clinic, 'Linked'); if (eq.root) eq.in.push(r); continue; }
      let b = null; const h = exact.get(id(p)); if (h) { const [v, why, sure] = score(p, h.p); if (v >= FROM) b = { m: h, v, why, sure }; } if (!(b && b.sure) && p.letters > 2) b = best(p, null, b); if (b && b.sure) { set(r, b.m.clinic, 'Suggestion', b.why, true); if (b.m.root) b.m.in.push(r); continue; }
      set(r, own, 'Linked'); const m = add(n, own, r); if (p.low) equal.set(p.low, m); mine.push(m); if (b) maybe.push(m);
    }
    // What is unsure waits until the sure ones are done. A name that has names of its own, more than capitals and spaces, is a clinic and is only suggested to another one when a word is missing or extra
    for (const m of maybe) {
      const p = m.p, b = best(p, m); if (!b || (m.in.some(x => of(x.name).low !== p.low) && !b.sure && !/^(Missing|Extra) word/.test(b.why))) continue; const l = [...m.in, m.root], s = l.map(x => score(of(x.name), b.m.p)); if (fixed.has(m.clinic) || s.some(x => x[0] < FROM)) continue;
      m.gone = true; l.forEach((x, i) => { set(x, b.m.clinic, 'Suggestion', s[i][1], s[i][2]); if (b.m.root) b.m.in.push(x); }); m.in = [];
    }
    // Names that belong together and have no clinic yet get the best spelled one as their clinic
    for (const m of mine) {
      if (m.gone || !m.in.length || fixed.has(m.clinic)) continue; let b = m.in.find(x => fixed.has(x.name.trim())); if (!b) { b = m.root; let n = nice(b.name); const pool = m.in.filter(x => certain(of(x.name), m.p)); for (const x of pool.length ? pool : m.in) { const k = nice(x.name); if (k > n) { n = k; b = x; } } } if (b === m.root) continue;
      const c = b.name.trim(); for (const x of [...m.in, m.root]) { if (of(x.name).low === of(b.name).low) { set(x, c, 'Linked'); continue; } const [v, why, sure] = score(of(x.name), of(b.name)); set(x, c, 'Suggestion', why, sure && v >= FROM); }
    } return rows;
  }

  // ---- lists
  const cell = s => { if (s.length && ('=+@\t'.includes(s[0]) || (s[0] === '-' && s.length > 1 && !/\p{Nd}/u.test(s[1])))) s = "'" + s; return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };   // text that looks like a formula is never run by Excel
  const jstr = s => '"' + s.replace(/["\\]/g, '\\$&').replace(/[\x00-\x1F]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '"';
  // Text for XML. Signs that XML cannot have are left out, and Excel takes at most 32,767 in a cell
  const xml = s => { if (s.length > 32767) s = s.slice(0, 32767); return s.replace(/[&<>]|[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]|[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, c => c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c.length === 2 ? c : ''); };
  const SHEET = 1048575, MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PACK = 'http://schemas.openxmlformats.org/package/2006/', TOP = '<?xml version="1.0" encoding="UTF-8"?>';
  // A list as one Blob, or as the files of an Excel workbook that are to be zipped: { files: [{ name, blob }] }. rows is an iterator, so long lists are never held twice
  function table(fmt, head, rows) {
    const excel = fmt === 'xlsx', json = fmt === 'json', files = [], line = r => '<row>' + r.map(v => '<c t="inlineStr"><is><t xml:space="preserve">' + xml(v) + '</t></is></c>').join('') + '</row>'; let parts = [], n = 0, on = 0, buf = json ? '[' : excel ? '' : '\uFEFF' + head.map(cell).join(';') + '\r\n';
    const start = () => { buf = TOP + '<worksheet xmlns="' + MAIN + '"><sheetData>' + line(head); on = 0; }, end = () => { parts.push(buf + '</sheetData></worksheet>'); files.push({ name: 'xl/worksheets/sheet' + (files.length + 1) + '.xml', blob: new Blob(parts) }); parts = []; buf = ''; }; if (excel) start();
    for (const r of rows) { if (excel) { if (on === SHEET) { end(); start(); } on++; buf += line(r); } else buf += json ? (n ? ',\r\n' : '\r\n') + '{' + r.map((v, i) => jstr(head[i]) + ':' + jstr(v)).join(',') + '}' : r.map(cell).join(';') + '\r\n'; n++; if (buf.length > 1 << 20) { parts.push(new Blob([buf])); buf = ''; } }
    if (!excel) { if (json) buf += '\r\n]'; parts.push(buf); return { blob: new Blob(parts, { type: json ? 'application/json' : 'text/csv' }), rows: n }; }
    end(); const each = f => files.map((_, i) => f(i + 1)).join(''), sheets = files.length, part = (name, s) => files.push({ name, blob: new Blob([TOP + s]) }), a = each(i => '<Override PartName="/xl/worksheets/sheet' + i + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'), b = each(i => '<sheet name="List ' + i + '" sheetId="' + i + '" r:id="r' + i + '"/>'), c = each(i => '<Relationship Id="r' + i + '" Type="' + REL + '/worksheet" Target="worksheets/sheet' + i + '.xml"/>');
    part('[Content_Types].xml', '<Types xmlns="' + PACK + 'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + a + '</Types>');
    part('_rels/.rels', '<Relationships xmlns="' + PACK + 'relationships"><Relationship Id="r1" Type="' + REL + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'); part('xl/workbook.xml', '<workbook xmlns="' + MAIN + '" xmlns:r="' + REL + '"><sheets>' + b + '</sheets></workbook>'); part('xl/_rels/workbook.xml.rels', '<Relationships xmlns="' + PACK + 'relationships">' + c + '</Relationships>'); return { files, rows: n, sheets };
  }

  // ---- zip archives
  const T = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? c >>> 1 ^ 0xEDB88320 : c >>> 1; T[i] = c; }
  // Checksum of the next bytes. Starts with 0
  const crc = (b, was = 0) => { let c = ~was; for (let i = 0; i < b.length; i++) c = c >>> 8 ^ T[(c ^ b[i]) & 255]; return ~c >>> 0; };
  // The table at the end of an archive: what is in it, where, and how large. read(from, to) gives the bytes
  async function contents(len, read) {
    const bad = w => { throw new Error('The archive is damaged' + (w || '')); }, part = async (at, n) => { if (!(at >= 0 && n >= 0 && n <= 1 << 30 && at + n <= len)) bad(); const b = await read(at, at + n); if (b.length !== n) bad(); return new DataView(b.buffer, b.byteOffset, n); }, big = (v, p) => Number(v.getBigUint64(p, true));
    const tail = Math.min(len, 65557); if (tail < 22) bad(' or cut off'); const t = await part(len - tail, tail); let e = tail - 22; while (e >= 0 && !(t.getUint32(e, true) === 0x06054B50 && e + 22 + t.getUint16(e + 20, true) <= tail)) e--; if (e < 0) bad(' or cut off');
    let count = t.getUint16(e + 10, true), size = t.getUint32(e + 12, true), at = t.getUint32(e + 16, true); if ((count === 0xFFFF || size === UNKNOWN || at === UNKNOWN) && e >= 20 && t.getUint32(e - 20, true) === 0x07064B50) { const z = await part(big(t, e - 12), 56); if (z.getUint32(0, true) !== 0x06064B50) bad(); count = big(z, 32); size = big(z, 40); at = big(z, 48); }
    const c = await part(at, size), o = [], utf = new TextDecoder('utf-8'); let p = 0;
    while (o.length < count) {
      if (p + 46 > size || c.getUint32(p, true) !== 0x02014B50) bad(); const n = c.getUint16(p + 28, true), x = c.getUint16(p + 30, true), m = c.getUint16(p + 32, true), i = { secret: (c.getUint16(p + 8, true) & 1) !== 0, how: c.getUint16(p + 10, true), crc: c.getUint32(p + 16, true), packed: c.getUint32(p + 20, true), size: c.getUint32(p + 24, true), at: c.getUint32(p + 42, true) }; if (p + 46 + n + x + m > size) bad();
      const name = new Uint8Array(c.buffer, c.byteOffset + p + 46, n); i.name = c.getUint16(p + 8, true) & 0x800 || !name.some(v => v > 127) ? utf.decode(name) : OEM(name);
      for (let q = p + 46 + n, end = q + x; q + 4 <= end;) { const id = c.getUint16(q, true), l = c.getUint16(q + 2, true); let v = q + 4; if (id === 1) { if (i.size === UNKNOWN && v + 8 <= end) { i.size = big(c, v); v += 8; } if (i.packed === UNKNOWN && v + 8 <= end) { i.packed = big(c, v); v += 8; } if (i.at === UNKNOWN && v + 8 <= end) i.at = big(c, v); } q += 4 + l; }
      o.push(i); p += 46 + n + x + m;
    }
    let sum = 0; for (const i of o) sum += i.size; if (sum > len * 1100 + (1 << 20)) throw new Error('The archive claims to hold far more than it can'); return o;
  }
  // Names in old archives are written with the character set of DOS (850)
  const DOS = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00AD±‗¾¶§÷¸°¨·¹³²■\u00A0', OEM = b => { let s = ''; for (const c of b) s += c < 128 ? String.fromCharCode(c) : DOS[c - 128]; return s; };

  // ---- the tags of one or more files in one list. Files with different values are marked
  // rows: Map from tag to { tag, vr, value, mixed, n }. n = files that have the tag
  function rowsOf(h, rows = new Map(), files = 0) {
    h.E.forEach((e, k) => {
      if (low(e.tag) === 0) return; const vr = h.vrOf(k), value = group(e.tag) === 0x7FE0 ? '(image)' : vr === 'SQ' ? '(list of tags)' : h.at(k), r = rows.get(e.tag);
      if (!r) rows.set(e.tag, { tag: e.tag, vr, value, mixed: files > 0, n: 1 }); else { r.n++; if (r.value !== value) r.mixed = true; }
    }); return rows;
  }
  function mergeRows(a, b) { for (const [t, x] of b) { const r = a.get(t); if (!r) a.set(t, x); else { r.n += x.n; if (x.mixed || r.value !== x.value) r.mixed = true; } } return a; }
  // file_2.dcm and so on, for a name that is taken
  function numbered(name, nr) { if (nr < 2) return name; let i = name.lastIndexOf('.'); if (i <= 0 || name.length - i > 20) i = name.length; const b = '_' + nr + name.slice(i); return name.slice(0, Math.min(i, 240 - b.length)) + b; }

  // 128 bit fingerprint of an image ID, so millions of IDs fit in memory
  function hash(s) {
    let a = 0x9E3779B9, b = 0x243F6A88, c = 0xB7E15162, d = 0xDEADBEEF; for (let i = 0; i < s.length; i++) { const k = s.charCodeAt(i); a = b ^ Math.imul(a ^ k, 597399067); b = c ^ Math.imul(b ^ k, 2869860233); c = d ^ Math.imul(c ^ k, 951274213); d = a ^ Math.imul(d ^ k, 2716044179); }
    a = Math.imul(c ^ a >>> 18, 597399067); b = Math.imul(d ^ b >>> 22, 2869860233); c = Math.imul(a ^ c >>> 17, 951274213); d = Math.imul(b ^ d >>> 19, 2716044179); a ^= b ^ c ^ d; return [a >>> 0, (b ^ a) >>> 0, (c ^ a) >>> 0, ((d ^ a) >>> 0) || 1];
  }
  // What wash.js, repair.js and pixels.js use. They add their own functions to the same object
  const base = { element, bytes, join, Latin, trim, ascii, group, low, hex, vr2, LONG, UNKNOWN, PLAIN, MAXHEAD, flow, same, up, item, isDate, charset, number };
  const E = { base, NONE, merge, rulesOf, idOf, Kind, META, DICT, TABLE, MAXLEN, LEVELS, Head, apply, plan, build, check, locked, nameOf, dictVr, show, parseTag, safe, folder, mixedIds, suggest, table, hash, whole, verify, metaHeader, mayHeader, inside, contents, crc, xml, rowsOf, mergeRows, numbered, newId, SOP, isLevel, levelName, farTags }; return E;
}
if (typeof module !== 'undefined') module.exports = DicomEngine;
