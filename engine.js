'use strict';
// Reads and changes DICOM files. A translation of Head, Tags, Editor and SortJob in the Windows program, with the same rules and texts.
// Everything is inside one function, so the page can start its workers from the same code (see worker.js).
function DicomEngine() {
  const Kind = { Ok: 0, NotDicom: 1, CutOff: 2, Damaged: 3, NoAccess: 4, Empty: 5, Zip: 6, Clash: 7 };   // Clash: another image has the same ID but other content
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
    while (true) { const { done, value } = await src.read(); if (done) break; n += value.length; if (n > (most || MAXHEAD)) { src.cancel().catch(() => { }); throw new Error('too large'); } parts.push(value); }
    const o = new Uint8Array(n); let at = 0; for (const x of parts) { o.set(x, at); at += x.length; } return o;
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
          if (k === -1) { k = Kind.Damaged; try { await this.inflate(); k = this.parse(true); if (this.need) { this.why = 'The file is cut off'; k = Kind.CutOff; } } catch { this.why = 'The compressed tags are cut off or damaged'; this.E = []; k = Kind.Damaged; } return this.kind = k; }
          if (!this.need) return this.kind = k; if (this.N >= len) return this.bad(Kind.CutOff, 'The file is cut off');
          const want = Math.min(len, Math.max(this.need + 16384, this.N * 2)); if (want > MAXHEAD) return this.bad(Kind.Damaged, 'The header is too large');
          const more = await read(this.N, want); if (!more.length) return this.bad(Kind.CutOff, 'The file is cut off'); const b = new Uint8Array(this.N + more.length); b.set(this.B); b.set(more, this.N); this.B = b; this.N = b.length;
        }
      } catch (e) { this.E = []; return e instanceof RangeError || e instanceof TypeError ? this.bad(Kind.Damaged, STRANGE) : this.bad(Kind.NoAccess, e && e.name === 'NotFoundError' ? 'The file is gone' : 'The file cannot be read'); }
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
        this.ts = ''; this.hasMeta = this.N >= 132 && b[128] === 0x44 && b[129] === 0x49 && b[130] === 0x43 && b[131] === 0x4D;   // first, because the 128 bytes before it may be anything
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
          this.pixelPos = e.val; this.pixelLen = e.len; e.end = e.val; this.E.push(e); if (e.len === UNKNOWN && !this.ownTs) { this.guessed = true; return this.bad(Kind.Damaged, 'The image is compressed, but the file does not say how (no transfer syntax)'); }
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
      const raw = this.B.slice(0, this.dataStart); let part = this.B.subarray(this.dataStart, this.N), o;
      // One zero may be added after the compressed part to make its length even. Browsers do not accept it
      try { o = await flow(part, new DecompressionStream('deflate-raw')); } catch (e) { if (!part.length || part[part.length - 1]) throw e; o = await flow(part.subarray(0, -1), new DecompressionStream('deflate-raw')); }
      this.raw = raw; this.B = o; this.N = this.fileLen = o.length; this.deflated = true;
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
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  // Part of the old text is kept, so it must have been understood completely
  function readable(h, i, old) { const e = h.E[i], b = h.B; let p = e.val, q = e.end, high = false; for (let k = p; k < q; k++) if (b[k] > 126) high = true; if (!high) return true; while (q > p && (b[q - 1] === 0 || b[q - 1] === 32)) q--; while (p < q && (b[p] === 0 || b[p] === 32)) p++; const w = h.charset().write(old); return !!w && same(w, b.subarray(p, q)); }
  function plan(h, rules) {
    const o = [], unread = t => new Error('The characters in ' + show(t) + ' cannot be read with the character set of the file');
    for (const r of rules) {
      const i = h.find(r.tag), vr = i >= 0 ? h.vrOf(i) : dictVr(r.tag); let c = o.find(x => x.tag === r.tag); const old = i >= 0 ? h.at(i) : '', now = c ? c.neu : old, v = apply(r, now);
      if ((i < 0 && !v) || v === now) continue; if (locked(r.tag, vr)) throw new Error(show(r.tag) + ' cannot be changed'); const bad = check(r.tag, vr, v); if (bad) throw new Error(bad); if (v.includes('\uFFFD')) throw unread(r.tag);
      if (!c && i >= 0 && ['replace', 'prefix', 'suffix', 'trim'].includes(r.how) && !readable(h, i, old)) throw unread(r.tag); if (!c) { c = { tag: r.tag, old, neu: '' }; o.push(c); } c.neu = v;
    }
    return o.filter(x => x.old !== x.neu);
  }
  function bytes(v, vr, enc) { const b = enc.write(v); if (!b) throw new Error('The characters in ' + v + ' cannot be written'); if (!(b.length & 1)) return b; const o = new Uint8Array(b.length + 1); o.set(b); o[b.length] = vr === 'UI' ? 0 : 32; return o; }
  function element(tag, vr, v, expl, big) {
    const long = ['UT', 'UC', 'UR', 'OB', 'UN'].includes(vr), o = new Uint8Array((expl && long ? 12 : 8) + v.length), d = new DataView(o.buffer); d.setUint16(0, group(tag), !big); d.setUint16(2, low(tag), !big);
    if (!expl) d.setUint32(4, v.length, !big); else { o[4] = vr.charCodeAt(0); o[5] = vr.charCodeAt(1); if (long) d.setUint32(8, v.length, !big); else { if (v.length > 65534) throw new Error('The value is too long for ' + show(tag)); d.setUint16(6, v.length, !big); } }
    o.set(v, o.length - v.length); return o;
  }
  // The new beginning of the data: everything before the image. Untouched tags are copied byte by byte. For compressed (deflated) files it is the beginning after unpacking
  function build(h, changes) {
    let enc = h.charset(), setCs = false;
    if (changes.some(c => /[^\x00-\x7E]/.test(c.neu))) {
      const ci = h.find(0x00080005), cs = ci < 0 ? '' : trim(ascii(h.B, h.E[ci].val, h.E[ci].end)), none = !cs || cs === 'ISO_IR 6' || cs === 'ISO 2022 IR 6'; if (none) { setCs = true; enc = Latin; }
      else if (cs.includes('\\')) throw new Error('The file uses several character sets. Only plain letters can be written');
      else if (enc.unknown || enc.none) throw new Error('The character set ' + cs + ' is not known. Only plain letters can be written');
      else if (cs.endsWith('IR 87') || cs.endsWith('IR 149')) throw new Error('The character set ' + cs + ' needs codes between the letters. Only plain letters can be written');
      for (const c of changes) { const b = enc.write(c.neu); if (!b || c.neu.includes('\uFFFD') || (cs.endsWith('IR 13') && b.length !== c.neu.length)) throw new Error('The ' + c.neu.length + ' characters for ' + show(c.tag) + ' ' + nameOf(c.tag) + (none ? ' do not fit ISO 8859-1' : ' do not fit the character set of the file')); }
    }
    const put = new Map(changes.map(c => [c.tag, c.neu])); if (setCs) put.set(0x00080005, 'ISO_IR 100'); const groups = new Set([...put.keys()].map(group)), add = [...put.keys()].filter(t => h.find(t) < 0).sort((a, b) => a - b), done = new Set(), end = h.bodyStart, out = []; let from = 0;
    const copy = to => { if (to > from) out.push(h.B.subarray(from, to)); }, write = (tag, vr) => { if (vr === 'UN') vr = 'LO'; out.push(element(tag, vr, bytes(put.get(tag), vr, enc), h.explicit, h.big)); };
    for (let i = 0; i < h.E.length; i++) {
      const e = h.E[i]; if (group(e.tag) < 8 && e.pos < h.dataStart) continue; if (e.pos >= end) break;
      while (add.length && add[0] < e.tag) { copy(e.pos); from = e.pos; const t = add.shift(); write(t, dictVr(t)); }
      if ((low(e.tag) === 0 && groups.has(group(e.tag))) || e.tag === 0x00080001) { copy(e.pos); from = e.end; }   // the old length of the group is no longer right and is optional
      else if (put.has(e.tag)) { copy(e.pos); from = e.end; if (!done.has(e.tag)) { done.add(e.tag); write(e.tag, h.vrOf(i)); } }   // a tag that is there twice is written once
    }
    copy(end); for (const t of add) write(t, dictVr(t)); return join(out);
  }
  const join = a => { let n = 0; for (const x of a) n += x.length; const o = new Uint8Array(n); n = 0; for (const x of a) { o.set(x, n); n += x.length; } return o; };
  // The whole new file. body = what follows the tags in the old file, never read here
  async function whole(h, head, body) {
    if (!h.deflated) return new Blob([head, body]); if (h.N > 256 * 1024 * 1024) throw new Error('The compressed file is too large to change');
    const o = await flow(join([head, h.B.subarray(h.bodyStart)]), new CompressionStream('deflate-raw'), 1024 * 1024 * 1024); return new Blob([h.raw, o, new Uint8Array(o.length + h.raw.length & 1)]);
  }
  // Reads the new file and compares. h = the old file, head = what build gave
  async function verify(h, x, head, changes) {
    const no = t => { throw new Error('The check of the new file failed' + (t ? ': ' + t : '')); }; if (x.kind !== Kind.Ok) no(x.why); if (x.deflated !== h.deflated || x.N < head.length || !same(x.B.subarray(0, head.length), head)) no();
    if (x.pixelPos >= 0 !== h.pixelPos >= 0 || x.pixelLen !== h.pixelLen || x.sop() !== h.sop()) no(); if (h.deflated && !same(x.B.subarray(head.length), h.B.subarray(h.bodyStart))) no(); for (const c of changes) if (x.E.filter(e => e.tag === c.tag).length !== 1 || x.str(c.tag) !== c.neu.replace(/^ +| +$/g, '')) no(show(c.tag));
  }
  // Header for a file that has none
  function metaHeader(h) {
    const el = (t, vr, s) => element(t, vr, typeof s === 'string' ? bytes(s.replace(/[^\x00-\x7F]/g, '?'), vr, Latin) : s, true, false), b = join([el(0x00020001, 'OB', new Uint8Array([0, 1])), el(0x00020002, 'UI', h.str(0x00080016)), el(0x00020003, 'UI', h.str(0x00080018)), el(0x00020010, 'UI', h.ts), el(0x00020012, 'UI', '1.2.826.0.1.3680043.10.1457.1')]), n = new Uint8Array(4); new DataView(n.buffer).setUint32(0, b.length, true);
    return join([new Uint8Array(128), new Uint8Array([0x44, 0x49, 0x43, 0x4D]), el(0x00020000, 'UL', n), b]);
  }
  // "" when the header can be added for certain
  const mayHeader = h => h.hasMeta ? 'The file already has a header' : h.guessed || h.deflated || !h.ts ? 'How the image is stored is not known, so a header would only be a guess' : !h.str(0x00080016) || !h.str(0x00080018) ? 'The type or the ID of the image is missing' : '';

  // ---- folder names for sorting
  const LEVELS = ['Clinic', 'Patient ID', 'Patient', 'Study date', 'Year', 'Modality', 'Study', 'Series'];
  // A name that Windows can use for a file or a folder. A name that is cut gets a number, so two long names never become the same folder
  function safe(s, max = 80) {
    let r = ''; for (const c of s.trim()) r += c.length === 2 ? c : /[\x00-\x1F"<>|:*?\\/\uD800-\uDFFF]/.test(c) ? '_' : c; r = r.replace(/[. ]+$/, '');
    if (r.length > max) { const M = 0xFFFFFFFFFFFFFFFFn, C = 0xD6E8FEB86659FD93n; let y = 0x9E3779B97F4A7C15n; const add = v => { y = (y + v) * C & M; }; for (let i = 0; i < r.length; i++) { const c = r.charCodeAt(i); for (const b of [c & 255, c >> 8]) { add(BigInt(b + 1)); y ^= y >> 32n; } } add(257n); y ^= y >> 29n; let n = max - 7; if (/[\uD800-\uDBFF]/.test(r[n - 1])) n--; r = r.slice(0, n).replace(/[. ]+$/, '') + '~' + (y & 0xFFFFFFn).toString(16).padStart(6, '0'); }
    return /^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(COM|LPT)[\d\u00B9\u00B2\u00B3])$/i.test(r.split('.')[0].replace(/ +$/, '')) ? '_' + r : r;
  }
  // Where a file in an archive ends up below the folder. Never outside it. The extension is kept when the name is long
  function inside(full) { const x = full.split(/[/\\]/).filter(y => { y = y.trim(); return y && y !== '.' && y !== '..'; }); return x.map((s, i) => { let ext = ''; const d = s.lastIndexOf('.'); if (i === x.length - 1 && s.length > 180 && d > 0 && s.length - d <= 12) { ext = safe(s.slice(d + 1), 12); if (ext) ext = '.' + ext; s = s.slice(0, d); } return (safe(s, 180) || '_') + ext; }); }
  function level(m, l, clinic) {
    let v = ''; const d = m[3];
    switch (l) { case 'Clinic': v = clinic.has(m[7]) ? clinic.get(m[7]) : m[7]; break; case 'Patient ID': v = m[12]; break; case 'Patient': v = (m[11] + ' ' + m[12]).trim(); break; case 'Year': v = d.length >= 4 ? d.slice(0, 4) : ''; break; case 'Study date': v = d.length === 8 ? d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6) : d; break; case 'Modality': v = m[5]; break; case 'Study': v = m[17]; break; case 'Series': v = m[18]; break; }
    return safe(v) || 'Unknown ' + l.toLowerCase();
  }
  const folder = (m, levels, clinic) => levels.map(l => level(m, l, clinic));

  // ---- clinic names that belong together
  const NEAR = 0.82, norm = s => s.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{Nd}]/gu, '');
  // The numbers in a name, in order and without zeros first: "Klinik 01" gives 1, "Klinik 1.2" gives 1.2
  const DIGIT = /^\p{Nd}$/u, ascii10 = d => [...d].map(c => { if (c <= '9') return c; let k = c.codePointAt(0), n = 0; while (DIGIT.test(String.fromCodePoint(--k))) n++; return n % 10; }).join(''), numbers = s => (s.normalize('NFKD').match(/\p{Nd}+/gu) || []).map(d => ascii10(d).replace(/^0+(?=.)/, '')).join('.');
  // The last word when it is a single letter, like b in "Klinik Nord B", otherwise ""
  const letter = s => (/[^\p{L}\p{Nd}](\p{L})[^\p{L}\p{Nd}]*$/u.exec(s.normalize('NFKC').toLowerCase()) || ['', ''])[1];
  // Two names can only be the same clinic when this is the same, however alike they look
  const mark = s => numbers(s) + '/' + letter(s);
  // Only upper and lower case and extra spaces may differ. Everything else, like "Klinik 12" and "Klinik 1.2", can be another clinic
  const strict = s => s.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');
  // Which letters a name has, as 64 bits. Names that share too few cannot be alike, so they are not compared
  function letters(s) { let a = 0, b = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i), k = c < 128 ? c & 63 : c * 31 & 63; if (k < 32) a |= 1 << k; else b |= 1 << k - 32; } return [a, b]; }
  const bits = v => { v -= v >>> 1 & 0x55555555; v = (v & 0x33333333) + (v >>> 2 & 0x33333333); return Math.imul(v + (v >>> 4) & 0x0F0F0F0F, 0x01010101) >>> 24; };
  // How alike two names are, 0 when it is less than NEAR
  let P = new Int32Array(64), Q = new Int32Array(64);
  function like(a, b) {
    const s = Math.min(a.length, b.length), l = Math.max(a.length, b.length); if (!s) return 0; if (s >= 7 && (a.length < b.length ? b.startsWith(a) : a.startsWith(b))) return 0.9; const far = Math.floor((1 - NEAR) * l + 1e-9); if (l - s > far) return 0; if (P.length <= b.length) { P = new Int32Array(b.length + 64); Q = new Int32Array(b.length + 64); } let p = P, q = Q; for (let j = 0; j <= b.length; j++) p[j] = j;
    for (let i = 1; i <= a.length; i++) { const from = Math.max(1, i - far), to = Math.min(b.length, i + far); let least = 1e9; q[from - 1] = from === 1 ? i : 9999; for (let j = from; j <= to; j++) { const v = Math.min(Math.min(q[j - 1], j === i + far ? 9999 : p[j]) + 1, p[j - 1] + (a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1)); q[j] = v; if (v < least) least = v; } if (least > far) return 0; [p, q] = [q, p]; }
    const r = 1 - p[b.length] / l; return r >= NEAR ? r : 0;
  }
  // rows: [{ name, files }], the most common first. known: Map from name to clinic. Gives each row clinic and how: Linked, Suggestion or ""
  function suggest(rows, known = new Map()) {
    const main = new Map(), exact = new Map(), equal = new Map(), add = (name, v) => { const n = norm(name), d = mark(name), k = d + '|' + n; if (n && !exact.has(k)) { exact.set(k, v); let l = main.get(d); if (!l) main.set(d, l = []); l.push([n, v, letters(n)]); } }, put = (a, v) => { a = strict(a); if (a && !equal.has(a)) equal.set(a, v); }; for (const [k, v] of known) { put(k, v); put(v, v); add(k, v); add(v, v); }
    for (const r of rows) {
      const set = (c, how) => { r.clinic = c; r.how = how; }; set('', ''); if (known.has(r.name)) { set(known.get(r.name), 'Linked'); continue; } if (!r.name) continue; const n = norm(r.name), d = mark(r.name), e = strict(r.name); if (equal.has(e)) { set(equal.get(e), 'Linked'); continue; } if (exact.has(d + '|' + n)) { set(exact.get(d + '|' + n), 'Suggestion'); continue; }
      let top = 0, best = ''; const h = letters(n); for (const m of main.get(d) || []) { const l = Math.max(n.length, m[0].length), s = Math.min(n.length, m[0].length), far = Math.floor((1 - NEAR) * l + 1e-9); if (s < 7 && (l - s > far || bits(h[0] ^ m[2][0]) + bits(h[1] ^ m[2][1]) > 2 * far)) continue; const v = like(n, m[0]); if (v > top) { top = v; best = m[1]; } }
      if (top > 0) set(best, 'Suggestion'); else { set(r.name.trim(), 'Linked'); add(r.name, r.name.trim()); put(r.name, r.name.trim()); }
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
  return { Kind, META, DICT, TABLE, MAXLEN, LEVELS, Head, apply, plan, build, check, locked, nameOf, dictVr, show, parseTag, safe, level, folder, suggest, table, hash, whole, verify, metaHeader, mayHeader, inside, contents, crc, xml, rowsOf, mergeRows, numbered };
}
if (typeof module !== 'undefined') module.exports = DicomEngine;
