'use strict';
// Reads and changes DICOM files. A translation of Head, Tags, Editor and SortJob in the Windows program, with the same rules and texts.
// Everything is inside one function, so the page can start its workers from the same code (see worker.js).
function DicomEngine() {
  const Kind = { Ok: 0, NotDicom: 1, CutOff: 2, Damaged: 3, NoAccess: 4, Empty: 5, Zip: 6 };
  const FIRST = 16 * 1024, MAXHEAD = 512 * 1024 * 1024, UNKNOWN = 0xFFFFFFFF;
  const TABLE = '00020010 UI Transfer syntax|00080005 CS Character set|00080008 CS Image type|00080012 DA Instance creation date|00080013 TM Instance creation time|00080016 UI SOP class|00080018 UI SOP instance UID|00080020 DA Study date|00080021 DA Series date|00080022 DA Acquisition date|00080023 DA Content date|00080030 TM Study time|00080031 TM Series time|00080032 TM Acquisition time|00080033 TM Content time|00080050 SH Accession number|00080060 CS Modality|00080064 CS Conversion type|00080068 CS Presentation intent|00080070 LO Manufacturer|00080080 LO Clinic name (institution)|00080081 ST Clinic address|00080090 PN Referring vet|00081010 SH Station|00081030 LO Study description|0008103E LO Series description|00081040 LO Department|00081048 PN Physician of record|00081050 PN Performing physician|00081060 PN Reading physician|00081070 PN Operator|00081090 LO Model|00100010 PN Patient name|00100020 LO Patient ID|00100021 LO Issuer of patient ID|00100030 DA Birth date|00100032 TM Birth time|00100040 CS Sex|00101000 LO Other patient IDs|00101001 PN Other patient names|00101010 AS Age|00101020 DS Size|00101030 DS Weight|00101040 LO Address|00102154 SH Phone|00102160 SH Ethnic group|00102201 LO Species|00102203 CS Neutered|00102292 LO Breed|00102297 PN Owner|00102298 CS Owner role|00104000 LT Patient comments|00180015 CS Body part|00180050 DS Slice thickness|00180060 DS KVP|00181000 LO Serial number|00181020 LO Software version|00181030 LO Protocol|00185100 CS Patient position|00185101 CS View position|0020000D UI Study instance UID|0020000E UI Series instance UID|00200010 SH Study ID|00200011 IS Series number|00200012 IS Acquisition number|00200013 IS Image number|00200020 CS Patient orientation|00200060 CS Laterality|00201206 IS Series in study|00201208 IS Images in study|00201209 IS Images in series|00204000 LT Image comments|00280002 US Samples per pixel|00280004 CS Photometric interpretation|00280008 IS Number of frames|00280010 US Rows|00280011 US Columns|00280030 DS Pixel spacing|00280100 US Bits allocated|00280101 US Bits stored|00280102 US High bit|00280103 US Pixel representation|00281050 DS Window center|00281051 DS Window width|00281052 DS Rescale intercept|00281053 DS Rescale slope|00282110 CS Lossy compression|00321032 PN Requesting physician|00321033 LO Requesting service|00321060 LO Requested procedure|00324000 LT Study comments|00380010 LO Admission ID|00380500 LO Patient state|00400254 LO Performed procedure|00401001 SH Requested procedure ID|7FE00010 OW Image';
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
    const m = MAXLEN[vr] || 0; if (m) for (const one of vr === 'ST' || vr === 'LT' ? [v] : v.split('\\')) if (one.length > m) return 'At most ' + m + ' characters fit in ' + (nameOf(tag) || show(tag)); return '';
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
    const d = new TextDecoder(label, { ignoreBOM: true });
    return { utf, read: (b, a, e) => d.decode(b.subarray(a, e)), write(s) { if (utf) { const o = new TextEncoder().encode(s); return s === d.decode(o) ? o : null; } for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 126) return null; return Latin.write(s); } };
  }
  function charset(cs) {
    let e = encs.get(cs); if (e) return e; const x = cs.split('\\').map(y => y.trim()).filter(y => y).pop() || ''; const iso = n => oneByte('iso-8859-' + n, true);
    try {
      if (x === 'ISO_IR 192') e = manyBytes('utf-8', true); else if (x === 'GB18030' || x === 'GBK') e = manyBytes('gb18030');
      else if (x.endsWith('IR 101')) e = iso(2); else if (x.endsWith('IR 109')) e = iso(3); else if (x.endsWith('IR 110')) e = iso(4); else if (x.endsWith('IR 144')) e = iso(5); else if (x.endsWith('IR 127')) e = iso(6); else if (x.endsWith('IR 126')) e = iso(7); else if (x.endsWith('IR 138')) e = iso(8); else if (x.endsWith('IR 148')) e = iso(9);
      else if (x.endsWith('IR 13')) e = manyBytes('shift_jis'); else if (x.endsWith('IR 166')) e = oneByte('windows-874', false); else if (x.endsWith('IR 87')) e = manyBytes('iso-2022-jp'); else if (x.endsWith('IR 149')) e = manyBytes('euc-kr'); else e = Latin;
    } catch { e = Latin; }
    encs.set(cs, e); return e;
  }
  const trim = s => { let a = 0, e = s.length; while (a < e && (s[a] === ' ' || s[a] === '\0')) a++; while (e > a && (s[e - 1] === ' ' || s[e - 1] === '\0')) e--; return s.slice(a, e); };
  const ascii = (b, a, e) => { let s = ''; for (let i = a; i < e; i++) s += b[i] < 128 ? String.fromCharCode(b[i]) : '?'; return s; };
  const up = c => c >= 65 && c <= 90;
  const missing = n => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
  const number = (v, single) => { if (!isFinite(v)) return isNaN(v) ? 'NaN' : v > 0 ? '∞' : '-∞'; if (Object.is(v, -0)) return '-0'; let s = String(v); if (single) for (let p = 1; p < 10; p++) { const x = Number(v.toPrecision(p)); if (Math.fround(x) === v) { s = String(x); break; } } return s; };

  // The tags of one file, never the image
  class Head {
    constructor() { this.clear(0); }
    clear(len) { this.B = null; this.N = 0; this.fileLen = len; this.E = []; this.dataStart = 0; this.hasMeta = this.explicit = this.big = this.deflated = this.unordered = false; this.ts = ''; this.pixelPos = -1; this.pixelLen = 0; this.kind = Kind.Ok; this.why = ''; this.need = 0; this.enc = null; }
    // read(from, to) gives the bytes of that part of the file
    async load(len, read) {
      this.clear(len); if (len === 0) return this.bad(Kind.Empty, 'The file is empty');
      try {
        this.B = await read(0, Math.min(FIRST, len)); this.N = this.B.length;
        while (true) {
          this.need = 0; let k = this.parse();
          if (k === -1) { k = Kind.Damaged; try { await this.inflate(); k = this.parse(true); } catch { this.why = 'The compressed tags are damaged'; this.E = []; } if (this.need) { this.why = 'The file is cut off'; k = Kind.CutOff; } return this.kind = k; }
          if (!this.need) return this.kind = k; if (this.N >= len) return this.bad(Kind.CutOff, 'The file is cut off');
          const want = Math.min(len, Math.max(this.need + 16384, this.N * 2)); if (want > MAXHEAD) return this.bad(Kind.Damaged, 'The header is too large');
          const more = await read(this.N, want); if (!more.length) return this.bad(Kind.CutOff, 'The file is cut off'); const b = new Uint8Array(this.N + more.length); b.set(this.B); b.set(more, this.N); this.B = b; this.N = b.length;
        }
      } catch (e) { this.E = []; return this.bad(Kind.NoAccess, e && e.name === 'NotFoundError' ? 'The file is gone' : 'The file cannot be read'); }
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
        if (e.len !== UNKNOWN) { if (e.len > this.fileLen) return -2; p += 8 + e.len; continue; } p += 8;
        while (true) {
          e = this.read(p, expl); if (!e) return e === null ? -1 : -2; if (e.tag === 0xFFFEE00D) { p += 8; break; }
          if (e.len === UNKNOWN) { p = this.skipSeq(e.val, expl && e.vr !== UN, depth + 1); if (p < 0) return p; } else { if (e.len > this.fileLen) return -2; p = e.val + e.len; }
        }
      }
    }
    // -1 = the tags are compressed
    parse(inflated) {
      const b = this.B; let p = 0, e; const more = Kind.CutOff; this.E = []; this.big = false;
      if (!inflated) {
        this.ts = ''; if (this.N >= 4 && b[0] === 0x50 && b[1] === 0x4B && b[2] === 3 && b[3] === 4) return this.bad(Kind.Zip, 'Zip archive');
        this.hasMeta = this.N >= 132 && b[128] === 0x44 && b[129] === 0x49 && b[130] === 0x43 && b[131] === 0x4D;
        if (this.hasMeta) p = 132; else {
          const no = () => this.bad(Kind.NotDicom, 'Not a DICOM file'); if (this.N < 16) return no(); const g = b[0] | b[1] << 8, el = b[2] | b[3] << 8; if (g !== 2 && g !== 8) return no(); const vr = up(b[4]) && up(b[5]);
          if (!vr && (this.u32(4) > 1024 || el > 0x0100)) return no(); if (vr && !(g === 2 || el <= 0x0100)) return no();
        }
        while (true) {
          if (p + 8 > this.N) { if (p >= this.fileLen) break; this.need = p + 8; return more; } if ((b[p] | b[p + 1] << 8) !== 2) break;
          e = this.read(p, true); if (e === null) return more; if (!e || e.len > 1 << 20) return this.bad(Kind.Damaged, 'The file header is damaged');
          e.end = e.val + e.len; if (e.end > this.N) { this.need = e.end; return more; } this.E.push(e); if (e.tag === 0x00020010) this.ts = this.tsOf(e.val, e.len); p = e.end;
        }
        this.dataStart = p; if (p + 6 > this.N) { if (p >= this.fileLen) return this.bad(Kind.CutOff, 'The file has no tags after the header'); this.need = p + 8; return more; }
        if (this.ts === '1.2.840.10008.1.2.1.99') { if (this.N < this.fileLen) { this.need = this.fileLen; return more; } return -1; }
        this.big = this.ts === '1.2.840.10008.1.2.2'; this.explicit = this.ts !== '1.2.840.10008.1.2' && this.ts.length > 0;
        const looks = up(b[p + 4]) && up(b[p + 5]); if (looks !== this.explicit) { this.explicit = looks; if (!this.ts) this.ts = looks ? '1.2.840.10008.1.2.1' : '1.2.840.10008.1.2'; }
      } else { this.dataStart = 0; this.explicit = true; }
      let prev = 0; const len = this.fileLen, after = () => this.bad(Kind.Damaged, 'The tags are damaged after ' + show(prev));
      while (true) {
        if (p >= len) { if (p > len) return this.bad(Kind.CutOff, 'The file is cut off'); break; }
        if (len - p < 8) { if (this.N < len) { this.need = len; return more; } let zero = true; for (let i = p; i < this.N; i++) if (b[i]) zero = false; if (zero) break; return this.bad(Kind.CutOff, 'The file is cut off'); }
        e = this.read(p, this.explicit); if (e === null) return more; if (!e) return after();
        if (e.tag === 0 && e.len === 0) break; if (e.tag <= prev) { if (group(e.tag) < 8) return after(); this.unordered = true; } prev = e.tag;
        if (e.tag === 0x7FE00010 || e.tag === 0x7FE00008 || e.tag === 0x7FE00009) {
          this.pixelPos = e.val; this.pixelLen = e.len; e.end = e.val; this.E.push(e);
          if (e.len !== UNKNOWN && e.val + e.len > len + 1) return this.bad(Kind.CutOff, 'The image is cut off: ' + missing(e.val + e.len - len) + ' bytes are missing'); if (e.len === UNKNOWN && len - e.val < 16) return this.bad(Kind.CutOff, 'The image is cut off'); break;
        }
        if (e.len === UNKNOWN) {
          const wrong = () => this.bad(Kind.Damaged, 'The tags are damaged at ' + show(e.tag)); if (this.explicit && e.vr !== SQ && e.vr !== UN) return wrong();
          const q = this.skipSeq(e.val, this.explicit && e.vr !== UN, 0); if (q === -1) return more; if (q === -2) return wrong(); e.end = q;
        } else { if (e.val + e.len > len) return this.bad(Kind.CutOff, 'The file is cut off at ' + show(e.tag)); e.end = e.val + e.len; }
        if (e.end > this.N) { this.need = e.end; return more; } this.E.push(e); p = e.end;
      }
      return this.E.length ? Kind.Ok : this.bad(Kind.Damaged, 'The file has no tags');
    }
    async inflate() {
      const src = new Blob([this.B.subarray(this.dataStart, this.N)]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = []; let n = 0;
      while (true) { const { done, value } = await src.read(); if (done) break; n += value.length; if (n > MAXHEAD) throw new Error('too large'); parts.push(value); }
      const o = new Uint8Array(n); let at = 0; for (const x of parts) { o.set(x, at); at += x.length; } this.B = o; this.N = this.fileLen = n; this.deflated = true;
    }
    tsOf(p, n) { const b = this.B; while (n > 0 && (b[p + n - 1] === 0 || b[p + n - 1] === 32)) n--; return ascii(b, p, p + n); }
    find(tag) {
      const E = this.E; if (this.unordered) return E.findIndex(e => e.tag === tag);
      let a = 0, z = E.length - 1; while (a <= z) { const m = (a + z) >> 1, t = E[m].tag; if (t === tag) return m; if (t < tag) a = m + 1; else z = m - 1; } return -1;
    }
    charset() { if (this.enc) return this.enc; const i = this.find(0x00080005), e = this.E[i]; return this.enc = i < 0 || !e.len ? Latin : charset(trim(ascii(this.B, e.val, e.end))); }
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
    sop() { const i = this.find(0x00080018); if (i < 0) return ''; const e = this.E[i]; let z = e.end; while (z > e.val && (this.B[z - 1] === 0 || this.B[z - 1] === 32)) z--; return Latin.read(this.B, e.val, z); }
  }

  // ---- changes
  // rule: { tag, how, find, value }. how: set, empty, replace, prefix, suffix, trim, map (value = Map)
  function apply(r, v) {
    switch (r.how) {
      case 'set': return r.value; case 'empty': return ''; case 'replace': return r.find ? v.split(r.find).join(r.value) : v; case 'prefix': return !v || v.startsWith(r.value) ? v : r.value + v; case 'suffix': return !v || v.endsWith(r.value) ? v : v + r.value;
      case 'trim': return v.replace(/\s+/g, ' ').trim(); case 'map': return r.value.has(v) ? r.value.get(v) : v;
    } return v;
  }
  function plan(h, rules) {
    let o = [];
    for (const r of rules) {
      const i = h.find(r.tag), vr = i >= 0 ? h.vrOf(i) : dictVr(r.tag); let c = o.find(x => x.tag === r.tag); const old = i >= 0 ? h.at(i) : '', now = c ? c.neu : old, v = apply(r, now);
      if ((i < 0 && !v) || v === now) continue; if (locked(r.tag, vr)) throw new Error(show(r.tag) + ' cannot be changed'); const bad = check(r.tag, vr, v); if (bad) throw new Error(bad); if (!c) { c = { tag: r.tag, old, neu: '' }; o.push(c); } c.neu = v;
    }
    return o.filter(x => x.old !== x.neu);
  }
  function bytes(v, vr, enc) { const b = enc.write(v); if (!b) throw new Error('The characters in ' + v + ' cannot be written'); if (!(b.length & 1)) return b; const o = new Uint8Array(b.length + 1); o.set(b); o[b.length] = vr === 'UI' ? 0 : 32; return o; }
  function element(tag, vr, v, expl, big) {
    const long = LONG.has(vr2(vr)), o = new Uint8Array((expl && long ? 12 : 8) + v.length), d = new DataView(o.buffer); d.setUint16(0, group(tag), !big); d.setUint16(2, low(tag), !big);
    if (!expl) d.setUint32(4, v.length, !big); else { o[4] = vr.charCodeAt(0); o[5] = vr.charCodeAt(1); if (long) d.setUint32(8, v.length, !big); else { if (v.length > 65534) throw new Error('The value is too long for ' + show(tag)); d.setUint16(6, v.length, !big); } }
    o.set(v, o.length - v.length); return o;
  }
  // The new beginning of the file: everything before the image. Untouched tags are copied byte by byte
  function build(h, changes) {
    if (h.deflated) throw new Error('The tags are compressed and cannot be changed'); let enc = h.charset(), setCs = false; const plain = changes.every(c => !/[^\x00-\x7E]/.test(c.neu));
    if (!plain) {
      const ci = h.find(0x00080005), none = ci < 0 || !h.E[ci].len; if (none) { setCs = true; enc = Latin; }
      for (const c of changes) if (!enc.write(c.neu)) throw new Error('The characters in ' + c.neu + (none ? ' do not fit ISO 8859-1' : ' do not fit the character set of the file'));
      if (!none && !enc.utf && ascii(h.B, h.E[ci].val, h.E[ci].end).includes('\\')) throw new Error('The file uses several character sets. Only plain letters can be written');
    }
    const todo = changes.map(c => ({ tag: c.tag, neu: c.neu })); if (setCs) todo.push({ tag: 0x00080005, neu: 'ISO_IR 100' }); todo.sort((a, b) => a.tag - b.tag);
    const groups = new Set(todo.map(c => group(c.tag))), end = h.bodyStart, out = []; let from = 0; const copy = to => { if (to > from) out.push(h.B.subarray(from, to)); };
    const put = (tag, vr, v) => { if (vr === 'UN') vr = 'LO'; out.push(element(tag, vr, bytes(v, vr, enc), h.explicit, h.big)); };
    for (let i = 0; i < h.E.length; i++) {
      const e = h.E[i]; if (group(e.tag) < 8 && e.pos < h.dataStart) continue; if (e.pos >= end) break;
      while (todo.length && todo[0].tag < e.tag) { copy(e.pos); from = e.pos; const t = todo.shift(); put(t.tag, dictVr(t.tag), t.neu); }
      if (low(e.tag) === 0 && groups.has(group(e.tag))) { copy(e.pos); from = e.end; continue; }   // the old length of the group is no longer right and is optional
      const k = todo.findIndex(t => t.tag === e.tag); if (k >= 0) { copy(e.pos); from = e.end; put(e.tag, h.vrOf(i), todo[k].neu); todo.splice(k, 1); }
    }
    copy(end); for (const t of todo) put(t.tag, dictVr(t.tag), t.neu); let n = 0; for (const x of out) n += x.length; const o = new Uint8Array(n); n = 0; for (const x of out) { o.set(x, n); n += x.length; } return o;
  }

  // ---- folder names for sorting
  const LEVELS = ['Clinic', 'Patient ID', 'Patient', 'Study date', 'Year', 'Modality', 'Study', 'Series'];
  function safe(s) { let r = s.trim().replace(/[\x00-\x1F"<>|:*?\\/]/g, '_').replace(/[. ]+$/, ''); if (r.length > 80) r = r.slice(0, 80).replace(/[. ]+$/, ''); return /^(CON|PRN|AUX|NUL|COM\d|LPT\d)$/i.test(r.split('.')[0]) ? '_' + r : r; }
  function level(m, l, clinic) {
    let v = ''; const d = m[3];
    switch (l) { case 'Clinic': v = clinic.has(m[7]) ? clinic.get(m[7]) : m[7]; break; case 'Patient ID': v = m[12]; break; case 'Patient': v = (m[11] + ' ' + m[12]).trim(); break; case 'Year': v = d.length >= 4 ? d.slice(0, 4) : ''; break; case 'Study date': v = d.length === 8 ? d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6) : d; break; case 'Modality': v = m[5]; break; case 'Study': v = m[17]; break; case 'Series': v = m[18]; break; }
    return safe(v) || 'Unknown ' + l.toLowerCase();
  }
  const folder = (m, levels, clinic) => levels.map(l => level(m, l, clinic));

  // ---- clinic names that belong together
  const norm = s => s.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{Nd}]/gu, '');
  function like(a, b) {
    if (a === b) return 1; const s = Math.min(a.length, b.length), l = Math.max(a.length, b.length); if (!s) return 0; if (s >= 7 && (a.startsWith(b) || b.startsWith(a))) return 0.9; if (s < l * 0.7) return 0;
    let p = Array.from({ length: b.length + 1 }, (_, j) => j), q = new Array(b.length + 1); for (let i = 1; i <= a.length; i++) { q[0] = i; for (let j = 1; j <= b.length; j++) q[j] = Math.min(q[j - 1] + 1, p[j] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); [p, q] = [q, p]; } return 1 - p[b.length] / l;
  }
  // rows: [{ name, files }], the most common first. Gives each row clinic and how: Linked, Suggestion or ""
  function suggest(rows) {
    const main = []; for (const r of rows) {
      r.clinic = ''; r.how = ''; if (!r.name) continue; const n = norm(r.name); let best = '', top = 0; for (const m of main) { const v = like(n, m[0]); if (v > top) { top = v; best = m[1]; } }
      if (top === 1) { r.clinic = best; r.how = 'Linked'; } else if (top >= 0.82) { r.clinic = best; r.how = 'Suggestion'; } else { r.clinic = r.name.trim(); r.how = 'Linked'; main.push([n, r.clinic]); }
    } return rows;
  }

  // ---- lists
  const cell = s => { if (s.length && ('=+@'.includes(s[0]) || (s[0] === '-' && s.length > 1 && !/\p{Nd}/u.test(s[1])))) s = "'" + s; return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };   // text that looks like a formula is never run by Excel
  const jstr = s => '"' + s.replace(/["\\]/g, '\\$&').replace(/[\x00-\x1F]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '"';
  // A list as a Blob. rows is an iterator, so long lists are never held twice
  function table(fmt, head, rows) {
    const parts = []; let buf = fmt === 'json' ? '[' : '\uFEFF' + head.map(cell).join(';') + '\r\n', n = 0;
    for (const r of rows) { buf += fmt === 'json' ? (n ? ',\r\n' : '\r\n') + '{' + r.map((v, i) => jstr(head[i]) + ':' + jstr(v)).join(',') + '}' : r.map(cell).join(';') + '\r\n'; n++; if (buf.length > 1 << 20) { parts.push(new Blob([buf])); buf = ''; } }
    if (fmt === 'json') buf += '\r\n]'; parts.push(buf); return { blob: new Blob(parts, { type: fmt === 'json' ? 'application/json' : 'text/csv' }), rows: n };
  }

  // 128 bit fingerprint of an image ID, so millions of IDs fit in memory
  function hash(s) {
    let a = 0x9E3779B9, b = 0x243F6A88, c = 0xB7E15162, d = 0xDEADBEEF; for (let i = 0; i < s.length; i++) { const k = s.charCodeAt(i); a = b ^ Math.imul(a ^ k, 597399067); b = c ^ Math.imul(b ^ k, 2869860233); c = d ^ Math.imul(c ^ k, 951274213); d = a ^ Math.imul(d ^ k, 2716044179); }
    a = Math.imul(c ^ a >>> 18, 597399067); b = Math.imul(d ^ b >>> 22, 2869860233); c = Math.imul(a ^ c >>> 17, 951274213); d = Math.imul(b ^ d >>> 19, 2716044179); a ^= b ^ c ^ d; return [a >>> 0, (b ^ a) >>> 0, (c ^ a) >>> 0, ((d ^ a) >>> 0) || 1];
  }
  return { Kind, META, DICT, TABLE, MAXLEN, LEVELS, Head, apply, plan, build, check, locked, nameOf, dictVr, show, parseTag, safe, level, folder, suggest, table, hash };
}
if (typeof module !== 'undefined') module.exports = DicomEngine;
