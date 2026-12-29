'use strict';
// Shows the images in DICOM files. A translation of 8-Decode.cs and Pixels, Scale and Place in 8-Convert.cs in the Windows program, with the same rules, texts and values.
// A wrong picture is worse than none, so nothing here ever gives a half one. Everything is inside one function, so the workers can be started from the same code. E is what DicomEngine() gives.
function DicomPixels(E) {
  const { trim, ascii, UNKNOWN, flow } = E.base, fr = Math.fround;
  // format: this way of storing images is not supported. Otherwise the file is damaged. short: the text for a list that counts how often something happened
  const fault = (m, format) => Object.assign(new Error(m), { format, short: format || m.indexOf(':') < 1 ? m : 'The image data is damaged' }), No = m => fault(m, true), Bad = m => fault('The image data is damaged: ' + m, false), Cut = () => fault('The image data is cut off', false);
  // What C# finds out by itself (reading outside an array, too little memory) also becomes a message
  function guard(f) { try { return f(); } catch (e) { throw named(e); } }
  const named = e => e && e.format !== undefined ? e : e instanceof RangeError && /alloc|memory/i.test(e.message) ? No('There is not enough memory for this image') : e instanceof RangeError || e instanceof TypeError ? Bad('it cannot be understood') : e;

  // One decoded frame. D has all samples of the first pixel, then of the next. A signed value has its sign in all 16 bits. P: bits per sample. color: 0 = as the tags say, 1 = the data itself says YCbCr, 2 = it says RGB
  const frame = () => ({ W: 0, H: 0, N: 0, P: 0, signed: false, color: 0, D: new Uint16Array(0), raw: null });
  function sizeOf(f, w, h, n, p) { if (w < 1 || h < 1 || w * h * n > 1 << 29) throw No('The image is too large'); f.W = w; f.H = h; f.N = n; f.P = p; f.signed = false; f.color = 0; const k = w * h * n; if (f.D.length < k || f.D.length > 4 * k + (1 << 20)) f.D = new Uint16Array(k); }

  // ---- RLE (DICOM PS3.5 annex G). bytes: per sample
  function rle(b, end, f, w, h, n, bytes) {
    sizeOf(f, w, h, n, bytes * 8); const size = w * h, segs = n * bytes; if (end < 64) throw Cut(); const v = new DataView(b.buffer, b.byteOffset), count = v.getInt32(0, true); if (count !== segs) throw Bad('RLE has ' + count + ' parts and not ' + segs);
    const d = f.D, from = []; d.fill(0, 0, size * n); for (let i = 0; i < segs; i++) { const o = v.getUint32(4 + 4 * i, true); if (o < 64 || o > end || (i > 0 && o < from[i - 1])) throw Cut(); from.push(o); } from.push(end);
    for (let s = 0; s < segs; s++) {
      const shift = 8 * (bytes - 1 - s % bytes), stop = from[s + 1]; let q = from[s], o = Math.floor(s / bytes), x = 0;   // the first part has the high bytes
      while (x < size) {
        if (q >= stop) throw Cut(); let c = b[q++]; if (c === 128) continue;
        if (c < 128) { c++; if (q + c > stop) throw Cut(); if (x + c > size) throw Bad('RLE is too long'); for (let i = 0; i < c; i++, o += n) d[o] |= b[q++] << shift; }
        else { c = 257 - c; if (q >= stop) throw Cut(); if (x + c > size) throw Bad('RLE is too long'); const y = b[q++] << shift; if (y) for (let i = 0; i < c; i++, o += n) d[o] |= y; else o += c * n; }
        x += c;
      }
      if (stop - q > 16) throw Bad('RLE is too long');
    }
  }

  // ---- JPEG (ITU-T T.81): baseline, extended 8 and 12 bits, progressive, and lossless
  class Huff {
    constructor(b, at, end) {
      this.look = new Uint16Array(1024); this.max = new Int32Array(18); this.ptr = new Int32Array(17); const { look, max, ptr } = this;
      if (at + 16 > end) throw Cut(); let sum = 0, next = 0; for (let k = 1; k <= 16; k++) { const c = b[at + k - 1]; ptr[k] = sum - next; sum += c; next += c; if (next > 1 << k) throw Bad('a code table is not valid'); max[k] = c === 0 ? -1 : next - 1; next <<= 1; }
      max[17] = 0x7FFFFFFF; if (sum > 256 || at + 16 + sum > end) throw Cut(); this.val = b.slice(at + 16, at + 16 + sum); this.used = 16 + sum;
      for (let i = 0; i < 1024; i++) for (let k = 1; k <= 10; k++) { const v = i >> 10 - k; if (v <= max[k]) { look[i] = k << 8 | this.val[ptr[k] + v]; break; } }
    }
  }
  // Reads bits up to the next marker. What is read after it is counted, so data that is missing is always noticed. u: the next bytes, in a ring. p, e: the bits that are used and that are there
  class BitIn {
    constructor(b, at, end) { this.b = b; this.end = end; this.q = at; this.u = new Uint8Array(64); this.p = 0; this.e = 0; this.fake = 0; }
    fill() {
      const { b, u, end } = this; let { q, p, e } = this; if (p > 1 << 28) { const k = p & ~511; p -= k; e -= k; this.p = p; }
      while (e - p <= 48) { let v = 0; if (q < end) { v = b[q]; if (v !== 255) q++; else if (q + 1 < end && b[q + 1] === 0) q += 2; else { v = 0; this.fake += 8; } } else this.fake += 8; u[e >> 3 & 63] = v; e += 8; } this.q = q; this.e = e;
    }
    sym(h) { if (this.e - this.p < 16) this.fill(); const p = this.p, u = this.u, i = p >> 3, v = (u[i & 63] << 16 | u[i + 1 & 63] << 8 | u[i + 2 & 63]) >> 8 - (p & 7) & 0xFFFF, c = h.look[v >> 6]; if (c !== 0) { this.p = p + (c >> 8); return c & 255; } return this.slow(h, v); }
    slow(h, v) { let k = 11; while (k <= 16 && v >> 16 - k > h.max[k]) k++; if (k > 16) throw Bad('a code does not exist'); this.p += k; return h.val[h.ptr[k] + (v >> 16 - k)]; }
    bits(k) { if (k === 0) return 0; if (this.e - this.p < k) this.fill(); const p = this.p, u = this.u, i = p >> 3; this.p = p + k; return (u[i & 63] << 16 | u[i + 1 & 63] << 8 | u[i + 2 & 63]) >> 24 - (p & 7) - k & (1 << k) - 1; }
    bit() { if (this.e === this.p) this.fill(); const p = this.p++; return this.u[p >> 3 & 63] >> 7 - (p & 7) & 1; }
    ext(k) { if (k === 0) return 0; const v = this.bits(k); return v < 1 << k - 1 ? v + 1 - (1 << k) : v; }
    check() { if (this.e - this.p < this.fake) throw Cut(); }
    // All data up to the marker must have been used
    finish() { this.check(); if (this.e - this.p - this.fake > 7 + 16) throw Bad('there is more data than the picture needs'); const { b, end } = this; let left = 0; while (this.q < end && !(b[this.q] === 255 && this.q + 1 < end && b[this.q + 1] !== 0)) { this.q++; if (++left > 2) throw Bad('there is more data than the picture needs'); } this.p = this.e = this.fake = 0; }
    restart(nr) { this.finish(); const { b, end } = this; while (this.q + 1 < end && b[this.q] === 255 && b[this.q + 1] === 255) this.q++; if (this.q + 1 >= end) throw Cut(); if (b[this.q + 1] !== 0xD0 + (nr & 7)) throw Bad('a part is missing'); this.q += 2; }
  }
  const ZZ = new Uint8Array([0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63]);
  const tmp = new Int32Array(64), mul = Math.imul, bad = m => { throw Bad(m); };
  // The accurate whole number method (Loeffler, Ligtenberg, Moschytz)
  function idct(s, o, at, stride, bits) {
    const d = tmp, pass = bits > 8 ? 1 : 2, max = (1 << bits) - 1; let sh = 13 - pass, rnd = 1 << sh - 1;
    for (let i = 0; i < 8; i++) {
      if ((s[8 + i] | s[16 + i] | s[24 + i] | s[32 + i] | s[40 + i] | s[48 + i] | s[56 + i]) === 0) { const v = s[i] << pass; d[i] = v; d[8 + i] = v; d[16 + i] = v; d[24 + i] = v; d[32 + i] = v; d[40 + i] = v; d[48 + i] = v; d[56 + i] = v; continue; }
      let z2 = s[16 + i], z3 = s[48 + i], z1 = mul(z2 + z3, 4433), t2 = z1 - mul(z3, 15137) | 0, t3 = z1 + mul(z2, 6270) | 0; z2 = s[i]; z3 = s[32 + i]; let t0 = z2 + z3 << 13, t1 = z2 - z3 << 13; const a0 = t0 + t3 | 0, a3 = t0 - t3 | 0, a1 = t1 + t2 | 0, a2 = t1 - t2 | 0;
      t0 = s[56 + i]; t1 = s[40 + i]; t2 = s[24 + i]; t3 = s[8 + i]; z1 = mul(t0 + t3, -7373); z2 = mul(t1 + t2, -20995); z3 = t0 + t2 | 0; let z4 = t1 + t3 | 0; const z5 = mul(z3 + z4, 9633); z3 = mul(z3, -16069) + z5 | 0; z4 = mul(z4, -3196) + z5 | 0; t0 = mul(t0, 2446) + z1 + z3 | 0; t1 = mul(t1, 16819) + z2 + z4 | 0; t2 = mul(t2, 25172) + z2 + z3 | 0; t3 = mul(t3, 12299) + z1 + z4 | 0;
      d[i] = a0 + t3 + rnd >> sh; d[56 + i] = a0 - t3 + rnd >> sh; d[8 + i] = a1 + t2 + rnd >> sh; d[48 + i] = a1 - t2 + rnd >> sh; d[16 + i] = a2 + t1 + rnd >> sh; d[40 + i] = a2 - t1 + rnd >> sh; d[24 + i] = a3 + t0 + rnd >> sh; d[32 + i] = a3 - t0 + rnd >> sh;
    }
    sh = 13 + pass + 3; rnd = (1 << sh - 1) + (1 << bits - 1 << sh) | 0;
    for (let k = 0; k < 64; k += 8, at += stride) {
      let z2 = d[k + 2], z3 = d[k + 6], z1 = mul(z2 + z3, 4433), t2 = z1 - mul(z3, 15137) | 0, t3 = z1 + mul(z2, 6270) | 0; z2 = d[k]; z3 = d[k + 4]; let t0 = z2 + z3 << 13, t1 = z2 - z3 << 13; const a0 = t0 + t3 | 0, a3 = t0 - t3 | 0, a1 = t1 + t2 | 0, a2 = t1 - t2 | 0;
      t0 = d[k + 7]; t1 = d[k + 5]; t2 = d[k + 3]; t3 = d[k + 1]; z1 = mul(t0 + t3, -7373); z2 = mul(t1 + t2, -20995); z3 = t0 + t2 | 0; let z4 = t1 + t3 | 0; const z5 = mul(z3 + z4, 9633); z3 = mul(z3, -16069) + z5 | 0; z4 = mul(z4, -3196) + z5 | 0; t0 = mul(t0, 2446) + z1 + z3 | 0; t1 = mul(t1, 16819) + z2 + z4 | 0; t2 = mul(t2, 25172) + z2 + z3 | 0; t3 = mul(t3, 12299) + z1 + z4 | 0;
      let v = a0 + t3 + rnd >> sh; o[at] = v < 0 ? 0 : v > max ? max : v; v = a0 - t3 + rnd >> sh; o[at + 7] = v < 0 ? 0 : v > max ? max : v; v = a1 + t2 + rnd >> sh; o[at + 1] = v < 0 ? 0 : v > max ? max : v; v = a1 - t2 + rnd >> sh; o[at + 6] = v < 0 ? 0 : v > max ? max : v;
      v = a2 + t1 + rnd >> sh; o[at + 2] = v < 0 ? 0 : v > max ? max : v; v = a2 - t1 + rnd >> sh; o[at + 5] = v < 0 ? 0 : v > max ? max : v; v = a3 + t0 + rnd >> sh; o[at + 3] = v < 0 ? 0 : v > max ? max : v; v = a3 - t0 + rnd >> sh; o[at + 4] = v < 0 ? 0 : v > max ? max : v;
    }
  }
  function flat(d, o, at, stride, bits) { let v = (d + 4 >> 3) + (1 << bits - 1); const max = (1 << bits) - 1; v = v < 0 ? 0 : v > max ? max : v; for (let y = 0; y < 8; y++, at += stride) for (let x = 0; x < 8; x++) o[at + x] = v; }
  // One block, multiplied with the table. Returns the place of the last value
  function block(r, c, qq, t) {
    t.fill(0); const k = r.sym(c.dc), ac = c.ac; if (k > 15) bad('a code is not valid'); c.pred += r.ext(k); if (c.pred > 65535 || c.pred < -65535) bad('a value is not valid'); t[0] = c.pred * qq[0]; let last = 0;
    for (let i = 1; i < 64; i++) { let v = r.sym(ac); const z = v & 15; v >>= 4; if (z === 0) { if (v < 15) { if (v !== 0) bad('a code is not valid'); break; } i += 15; if (i > 63) bad('a value is not valid'); continue; } i += v; if (i > 63) bad('a value is not valid'); const o = ZZ[i]; t[o] = r.ext(z) * qq[o]; last = i; } return last;
  }
  // The parts of a progressive JPEG. Give the number of blocks that follow without any new value
  function first(r, c, o, ss, se, al, eob) {
    if (eob > 0) return eob - 1; for (let i = ss; i <= se; i++) { let v = r.sym(c.ac); const z = v & 15; v >>= 4; if (z === 0) { if (v < 15) return (1 << v) - 1 + r.bits(v); i += 15; continue; } i += v; if (i > se) bad('a value is not valid'); c.coef[o + ZZ[i]] = r.ext(z) << al; } return 0;
  }
  function refine(r, c, o, ss, se, al, eob) {
    const p1 = 1 << al, m1 = -1 << al, f = c.coef; let i = ss;
    if (eob === 0) for (; i <= se; i++) {
      let v = r.sym(c.ac), s = 0; const z = v & 15; v >>= 4; if (z > 1) bad('a code is not valid'); if (z === 0) { if (v < 15) { eob = (1 << v) + r.bits(v); break; } } else s = r.bit() === 1 ? p1 : m1;
      for (; i <= se; i++) { const a = o + ZZ[i]; if (f[a] !== 0) { if (r.bit() === 1 && (f[a] & p1) === 0) f[a] += f[a] > 0 ? p1 : m1; } else if (--v < 0) break; } if (s !== 0) { if (i > se) bad('a value is not valid'); f[o + ZZ[i]] = s; }
    }
    if (eob > 0) { for (; i <= se; i++) { const a = o + ZZ[i]; if (f[a] !== 0 && r.bit() === 1 && (f[a] & p1) === 0) f[a] += f[a] > 0 ? p1 : m1; } eob--; } return eob;
  }
  function jpg(b, end, f) {
    const qt = [null, null, null, null], dc = [null, null, null, null], ac = [null, null, null, null], u16 = a => b[a] << 8 | b[a + 1]; let q = 0, w = 0, h = 0, p = 0, sof = -1, ri = 0, hmax = 1, vmax = 1, mw = 0, mh = 0, cs = null, adobe = -1, jfif = false;
    if (end < 4 || b[0] !== 255 || b[1] !== 0xD8) throw Bad('it is not JPEG'); q = 2;
    while (true) {
      if (q + 2 > end) { if (cs && sof !== 0xC2) break; throw Cut(); }   // only the end marker is missing. The parts are counted below
      if (b[q] !== 255) throw Bad('a marker is missing'); const m = b[q + 1]; if (m === 255) { q++; continue; } q += 2; if (m === 0xD9) break; if (m >= 0xD0 && m <= 0xD8 || m === 1) throw Bad('a marker is in the wrong place');
      if (q + 2 > end) throw Cut(); const l = u16(q), e = q + l; let a = q + 2; if (l < 2) throw Bad('a marker is not valid'); if (e > end) throw Cut(); q = e;
      switch (m) {
        case 0xC0: case 0xC1: case 0xC2: case 0xC3: start(m, a, e); break;
        case 0xC4: while (a < e) { const t = b[a++]; if ((t & 15) > 3 || t >> 4 > 1) throw Bad('a code table is not valid'); const x = new Huff(b, a, e); a += x.used; if (t >> 4 === 0) dc[t & 3] = x; else ac[t & 3] = x; } break;
        case 0xDB: while (a < e) { const t = b[a++], n = t >> 4 === 0 ? 1 : 2; if ((t & 15) > 3 || t >> 4 > 1 || a + 64 * n > e) throw Bad('a table is not valid'); const x = new Int32Array(64); for (let i = 0; i < 64; i++, a += n) x[ZZ[i]] = n === 1 ? b[a] : u16(a); qt[t & 3] = x; } break;
        case 0xDD: if (l !== 4) throw Bad('a marker is not valid'); ri = u16(a); break;
        case 0xDA: scan(a, e); break;
        case 0xE0: if (e - a >= 5 && b[a] === 0x4A && b[a + 1] === 0x46 && b[a + 2] === 0x49 && b[a + 3] === 0x46 && b[a + 4] === 0) jfif = true; break;
        case 0xEE: if (e - a >= 12 && b[a] === 0x41 && b[a + 1] === 0x64 && b[a + 2] === 0x6F && b[a + 3] === 0x62 && b[a + 4] === 0x65) adobe = b[a + 11]; break;
        case 0xDC: throw No('This kind of JPEG is not supported (DNL)');
        default: if (m >= 0xC5 && m <= 0xCF) throw No('This kind of JPEG is not supported (SOF' + (m - 0xC0) + ')'); if (m < 0xE0 && m !== 0xDE && m !== 0xDF) throw Bad('an unknown marker');
      }
    }
    if (!cs) throw Cut(); for (const c of cs) { if (c.seen === 0) throw Cut(); if (sof === 0xC2) for (const x of c.low) if (x > 0) throw Cut(); }
    if (sof === 0xC2) for (const c of cs) { const t = new Int32Array(64), qq = quant(c), co = c.coef; for (let y = 0; y < c.bh; y++) for (let x = 0; x < c.bw; x++) { const o = 64 * (y * c.bw + x); for (let i = 0; i < 64; i++) t[i] = co[o + i] * qq[i]; idct(t, c.px, y * 8 * c.stride + x * 8, c.stride, p); } c.coef = null; }
    if (sof !== 0xC3) join();
    if (cs.length === 3) { const names = cs[0].id === 82 && cs[1].id === 71 && cs[2].id === 66, thin = hmax > 1 || vmax > 1; f.color = sof === 0xC3 ? 0 : adobe === 0 || names ? 2 : adobe === 1 || jfif || thin ? 1 : 0; if (thin && f.color === 2) throw Bad('the colours are described in two ways'); }

    function quant(c) { const x = qt[c.tq]; if (!x) throw Bad('a table is missing'); return x; }
    function start(m, a, e) {
      if (cs) throw Bad('two pictures in one'); if (e - a < 6) throw Cut(); sof = m; p = b[a]; h = u16(a + 1); w = u16(a + 3); const n = b[a + 5], less = m === 0xC3; if (e - a < 6 + 3 * n || w === 0) throw Bad('the size is not valid'); if (h === 0) throw No('This kind of JPEG is not supported (DNL)');
      if (n !== 1 && n !== 3) throw No('JPEG with ' + n + ' colours is not supported'); if (less ? p < 2 || p > 16 : p !== 8 && (p !== 12 || m === 0xC0)) throw No('JPEG with ' + p + ' bits is not supported');
      // w, hh: size in samples. bw, bh: in blocks, whole MCUs. low: the lowest bit read for each coefficient
      sizeOf(f, w, h, n, p); const x = []; for (let i = 0; i < n; i++) { const c = { id: b[a + 6 + 3 * i], h: b[a + 7 + 3 * i] >> 4, v: b[a + 7 + 3 * i] & 15, tq: b[a + 8 + 3 * i] & 3, w: 0, hh: 0, bw: 0, bh: 0, pred: 0, seen: 0, dc: null, ac: null, coef: null, px: null, stride: 0, low: null }; if (c.h < 1 || c.h > 4 || c.v < 1 || c.v > 4) throw Bad('the size is not valid'); if (n === 1) c.h = c.v = 1; hmax = Math.max(hmax, c.h); vmax = Math.max(vmax, c.v); if (x.some(y => y.id === c.id)) throw Bad('the size is not valid'); x.push(c); }
      if (less && (hmax > 1 || vmax > 1)) throw No('This kind of lossless JPEG is not supported'); mw = Math.floor((w + 8 * hmax - 1) / (8 * hmax)); mh = Math.floor((h + 8 * vmax - 1) / (8 * vmax));
      if (!less) for (const c of x) { if (hmax % c.h !== 0 || vmax % c.v !== 0) throw No('This kind of JPEG is not supported (colour sampling)'); c.w = Math.floor((w * c.h + hmax - 1) / hmax); c.hh = Math.floor((h * c.v + vmax - 1) / vmax); c.bw = mw * c.h; c.bh = mh * c.v; c.stride = c.bw * 8; c.px = new Uint16Array(c.stride * c.bh * 8); if (m === 0xC2) { c.coef = new Int16Array(c.bw * c.bh * 64); c.low = new Int32Array(64).fill(-1); } }
      cs = x;
    }
    function scan(a, e) {
      if (!cs) throw Bad('the size is missing'); const n = b[a]; if (n < 1 || n > cs.length || e - a !== 4 + 2 * n) throw Bad('a marker is not valid'); const s = [], prog = sof === 0xC2, ss = b[a + 1 + 2 * n], se = b[a + 2 + 2 * n], ah = b[a + 3 + 2 * n] >> 4, al = b[a + 3 + 2 * n] & 15;
      for (let i = 0; i < n; i++) { const id = b[a + 1 + 2 * i], t = b[a + 2 + 2 * i], c = cs.find(y => y.id === id); if (!c || s.includes(c) || t >> 4 > 3 || (t & 15) > 3) throw Bad('a marker is not valid'); s.push(c); c.dc = dc[t >> 4]; c.ac = ac[t & 15]; if (!prog && c.seen++ > 0) throw Bad('a part is there twice'); c.pred = 0; if (!prog && !c.dc || !prog && sof !== 0xC3 && !c.ac) throw Bad('a code table is missing'); }
      if (sof === 0xC3) return lossless(s, ss, al);
      if (prog) {
        if (ss > se || se > 63 || (ss === 0 && se !== 0) || (ss > 0 && n !== 1) || al > 13 || (ah !== 0 && ah !== al + 1)) throw Bad('a marker is not valid'); for (const c of s) { if (ss === 0) c.seen++; else if (c.seen === 0) throw Bad('a part is missing'); if (ss === 0 && ah === 0 && !c.dc || ss > 0 && !c.ac) throw Bad('a code table is missing'); for (let i = ss; i <= se; i++) { if (ah === 0 ? c.low[i] !== -1 : c.low[i] !== ah) throw Bad('a part is missing'); c.low[i] = al; } }
      } else if (ss !== 0 || se !== 63 || ah !== 0 || al !== 0) throw Bad('a marker is not valid');
      const r = new BitIn(b, q, end), t = new Int32Array(64), one = n === 1, uw = one ? s[0].w + 7 >> 3 : mw, uh = one ? s[0].hh + 7 >> 3 : mh, qs = prog ? null : s.map(quant); let eob = 0, count = 0, rst = 0;
      for (let y = 0; y < uh; y++) {
        for (let x = 0; x < uw; x++) {
          if (ri > 0 && count === ri) { if (eob > 0) throw Bad('a part is missing'); r.restart(rst++); count = 0; for (const c of s) c.pred = 0; } count++;
          for (let i = 0; i < n; i++) {
            const c = s[i], cw = one ? 1 : c.h, ch = one ? 1 : c.v; for (let v = 0; v < ch; v++) for (let u = 0; u < cw; u++) {
              const bx = x * cw + u, by = y * ch + v; if (!prog) { const last = block(r, c, qs[i], t), at = by * 8 * c.stride + bx * 8; if (last === 0) flat(t[0], c.px, at, c.stride, p); else idct(t, c.px, at, c.stride, p); continue; }
              const o = 64 * (by * c.bw + bx); if (ss > 0) eob = ah === 0 ? first(r, c, o, ss, se, al, eob) : refine(r, c, o, ss, se, al, eob); else if (ah > 0) { if (r.bit() === 1) c.coef[o] |= 1 << al; } else { const k = r.sym(c.dc); if (k > 15) throw Bad('a code is not valid'); c.pred = c.pred + r.ext(k) | 0; c.coef[o] = c.pred << al; }
            }
          }
        }
        r.check();
      }
      if (eob > 0) throw Bad('a part is missing'); r.finish(); q = r.q;
    }
    // Puts the colours together. Colours that are stored with fewer points are spread softly over the picture
    function join() {
      const n = cs.length, d = f.D; for (let i = 0; i < n; i++) {
        const c = cs[i], fx = hmax / c.h, fy = vmax / c.v, px = c.px; c.px = null; if (fx === 1 && fy === 1) { for (let y = 0; y < h; y++) { const a = y * c.stride; let o = y * w * n + i; for (let x = 0; x < w; x++, o += n) d[o] = px[a + x]; } continue; }
        const sx = fx === 2 && c.w > 2, sy = fy === 2 && c.hh > 1, row = new Int32Array(c.w);
        for (let y = 0; y < h; y++) {
          const cy = Math.floor(y / fy), a = cy * c.stride, near = sy ? Math.max(0, Math.min(c.hh - 1, (y & 1) === 0 ? cy - 1 : cy + 1)) * c.stride : a; for (let x = 0; x < c.w; x++) row[x] = 3 * px[a + x] + px[near + x]; let o = y * w * n + i;   // four times the value
          if (!sx) for (let x = 0; x < w; x++, o += n) d[o] = row[Math.floor(x / fx)] + 2 >> 2; else for (let x = 0; x < w; x++, o += n) { const cx = x >> 1; let k = (x & 1) === 0 ? cx - 1 : cx + 1; if (k > c.w - 1) k = c.w - 1; if (k < 0) k = 0; d[o] = 3 * row[cx] + row[k] + ((x & 1) === 0 ? 8 : 7) >> 4; }
        }
      }
    }
    // Process 14, all seven ways to guess the next value
    function lossless(s, sel, pt) {
      if (sel < 1 || sel > 7 || pt >= p) throw Bad('a marker is not valid'); const n = s.length, all = cs.length; if (ri > 0 && ri % w !== 0) throw No('This kind of lossless JPEG is not supported'); const lines = ri / w, start0 = 1 << p - pt - 1, lim = ~((1 << p - pt) - 1), d = f.D, off = s.map(c => cs.indexOf(c)); for (const c of s) if (c.dc.val.some(v => v > 16)) throw Bad('a code table is not valid');
      const r = new BitIn(b, q, end), u = r.u, step = w * all; let rst = 0, over = 0, top = true;
      for (let y = 0; y < h; y++) {
        if (y > 0) { top = false; if (lines > 0 && y % lines === 0) { r.restart(rst++); top = true; } }
        for (let i = 0; i < n; i++) if (n === 1 || i === 0) {
          let k = y * step + off[0]; let P = r.p, e = r.e; const look = s[0].dc.look, way = top ? 1 : sel;
          if (n === 1) for (let x = 0; x < w; x++, k += all) {
            // Mostly the code and the value fit in one look at the data
            if (e - P < 16) { r.p = P; r.fill(); P = r.p; e = r.e; } const j = P >> 3, v32 = (u[j & 63] << 24 | u[j + 1 & 63] << 16 | u[j + 2 & 63] << 8 | u[j + 3 & 63]) << (P & 7), c = look[v32 >>> 22], z0 = c & 255; let diff;
            if (c !== 0 && z0 < 16 && (c >> 8) + z0 <= 25 && e - P >= (c >> 8) + z0) { P += (c >> 8) + z0; if (z0 === 0) diff = 0; else { diff = v32 << (c >> 8) >>> 32 - z0; if (diff < 1 << z0 - 1) diff += 1 - (1 << z0); } } else { r.p = P; const z = r.sym(s[0].dc); diff = z === 16 ? 32768 : r.ext(z); P = r.p; e = r.e; }
            let v; if (x === 0) v = top ? start0 : d[k - step]; else if (way === 1) v = d[k - all]; else v = guess(way, d[k - all], d[k - step], d[k - step - all]); v = v + diff & 0xFFFF; over |= v; d[k] = v;
          } else { for (let x = 0; x < w; x++, k += all) for (let j = 0; j < n; j++) { const z = r.sym(s[j].dc), g = k - off[0] + off[j], diff = z === 16 ? 32768 : r.ext(z); let v; if (x === 0) v = top ? start0 : d[g - step]; else if (way === 1) v = d[g - all]; else v = guess(way, d[g - all], d[g - step], d[g - step - all]); v = v + diff & 0xFFFF; over |= v; d[g] = v; } P = r.p; }
          r.p = P;
        }
        r.check(); if ((over & lim) !== 0) throw Bad('a value is not valid');
      }
      r.finish(); q = r.q; if (pt > 0) for (const o of off) for (let k = o, e = w * h * all; k < e; k += all) d[k] <<= pt;
    }
  }
  function guess(sel, a, b, c) { switch (sel) { case 2: return b; case 3: return c; case 4: return a + b - c; case 5: return a + (b - c >> 1); case 6: return b + (a - c >> 1); default: return a + b >> 1; } }

  // ---- JPEG-LS (ITU-T T.87), lossless and near lossless
  const J = new Uint8Array([0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  function jls(b, end, f) {
    const A = new Int32Array(367), B = new Int32Array(365), C = new Int32Array(365), N = new Int32Array(367), Nn = new Int32Array(2), u = new Uint8Array(64), u16 = a => b[a] << 8 | b[a + 1], lm = [0, 0, 0, 0, 0];
    let q = 0, w = 0, h = 0, p = 0, n = 0, near = 0, maxv = 0, reset = 0, range = 0, qbpp = 0, limit = 0, step = 0, any = false, quant = null, ids = [], seen = [], P = 0, e = 0, fake = 0, was = false;
    if (end < 4 || b[0] !== 255 || b[1] !== 0xD8) throw Bad('it is not JPEG-LS'); q = 2;
    while (true) {
      if (q + 2 > end) { if (any) break; throw Cut(); } if (b[q] !== 255) throw Bad('a marker is missing'); const m = b[q + 1]; if (m === 255) { q++; continue; } q += 2; if (m === 0xD9) break; if (q + 2 > end) throw Cut(); const l = u16(q), a = q + 2, z = q + l; if (l < 2) throw Bad('a marker is not valid'); if (z > end) throw Cut(); q = z;
      if (m === 0xF7) {
        if (any || l < 11) throw Bad('the size is not valid'); any = true; p = b[a]; h = u16(a + 1); w = u16(a + 3); n = b[a + 5]; if (l !== 8 + 3 * n || p < 2 || p > 16 || w === 0 || h === 0) throw Bad('the size is not valid'); if (n !== 1 && n !== 3) throw No('JPEG-LS with ' + n + ' colours is not supported');
        for (let i = 0; i < n; i++) { ids.push(b[a + 6 + 3 * i]); seen.push(false); if (b[a + 7 + 3 * i] !== 0x11) throw No('This kind of JPEG-LS is not supported (colour sampling)'); } sizeOf(f, w, h, n, p);
      }
      else if (m === 0xF8) { if (l !== 13 || b[a] !== 1) throw No('This kind of JPEG-LS is not supported (tables)'); for (let i = 0; i < 5; i++) lm[i] = u16(a + 1 + 2 * i); }
      else if (m === 0xDA) scan(a, z); else if (m === 0xDD) { if (l !== 4 || u16(a) !== 0) throw No('This kind of JPEG-LS is not supported (restart)'); }
      else if (m === 0xE8) { if (z - a >= 5 && b[a] === 0x6D && b[a + 1] === 0x72 && b[a + 2] === 0x66 && b[a + 3] === 0x78 && b[a + 4] !== 0) throw No('This kind of JPEG-LS is not supported (colour transform)'); }
      else if (m < 0xE0 && m !== 0xDE) throw Bad('an unknown marker');
    }
    if (!any || seen.includes(false)) throw Cut();

    function scan(a, z) {
      const cl = (v, low, max) => v > max || v < low ? low : v, k = b[a]; if (!any) throw Bad('the size is missing'); if (k < 1 || k > n || z - a !== 4 + 2 * k) throw Bad('a marker is not valid'); const at = []; for (let i = 0; i < k; i++) { const c = ids.indexOf(b[a + 1 + 2 * i]); if (c < 0 || seen[c]) throw Bad('a marker is not valid'); at.push(c); seen[c] = true; if (b[a + 2 + 2 * i] !== 0) throw No('This kind of JPEG-LS is not supported (tables)'); }
      near = b[a + 1 + 2 * k]; let ilv = b[a + 2 + 2 * k]; if (b[a + 3 + 2 * k] !== 0) throw No('This kind of JPEG-LS is not supported (point transform)'); if (ilv > 2 || (ilv === 0) !== (k === 1)) { if (!(k === 1 && ilv <= 2)) throw Bad('a marker is not valid'); ilv = 0; }
      maxv = lm[0] > 0 ? lm[0] : (1 << p) - 1; if (maxv > (1 << p) - 1 || near > Math.min(255, maxv >> 1)) throw Bad('a value is not valid'); let d1, d2, d3; if (maxv >= 128) { const x = Math.min(maxv, 4095) + 128 >> 8; d1 = cl(x + 2 + 3 * near, near + 1, maxv); d2 = cl(4 * x + 3 + 5 * near, d1, maxv); d3 = cl(17 * x + 4 + 7 * near, d2, maxv); } else { const x = Math.floor(256 / (maxv + 1)); d1 = cl(Math.max(2, Math.floor(3 / x) + 3 * near), near + 1, maxv); d2 = cl(Math.max(3, Math.floor(7 / x) + 5 * near), d1, maxv); d3 = cl(Math.max(4, Math.floor(21 / x) + 7 * near), d2, maxv); }
      const t1 = lm[1] > 0 ? lm[1] : d1, t2 = lm[2] > 0 ? lm[2] : d2, t3 = lm[3] > 0 ? lm[3] : d3; reset = lm[4] > 0 ? lm[4] : 64; if (t1 < near + 1 || t2 < t1 || t3 < t2 || t3 > maxv || reset < 3) throw Bad('a value is not valid');
      step = 2 * near + 1; range = Math.floor((maxv + 2 * near) / step) + 1; qbpp = 0; while (1 << qbpp < range) qbpp++; let bpp = 1; while (1 << bpp < maxv + 1) bpp++; bpp = Math.max(2, bpp); limit = 2 * (bpp + Math.max(8, bpp));
      A.fill(Math.max(2, range + 32 >> 6)); N.fill(1); B.fill(0); C.fill(0); Nn.fill(0); quant = new Int8Array(2 * maxv + 1); for (let d = -maxv; d <= maxv; d++) quant[d + maxv] = d <= -t3 ? -4 : d <= -t2 ? -3 : d <= -t1 ? -2 : d < -near ? -1 : d <= near ? 0 : d < t1 ? 1 : d < t2 ? 2 : d < t3 ? 3 : 4;
      P = e = fake = 0; was = false; const prev = [], cur = [], run = new Int32Array(k), o = f.D; for (let i = 0; i < k; i++) { prev.push(new Int32Array(w + 2)); cur.push(new Int32Array(w + 2)); }
      for (let y = 0; y < h; y++) {
        for (let i = 0; i < k; i++) { prev[i][w + 1] = prev[i][w]; cur[i][0] = prev[i][1]; }
        if (ilv === 2) triple(prev, cur, run); else for (let i = 0; i < k; i++) line(prev[i], cur[i], run, i);
        if (e - P < fake) throw Cut(); for (let i = 0; i < k; i++) { const c = cur[i]; let j = y * w * n + at[i]; for (let x = 1; x <= w; x++, j += n) o[j] = c[x]; cur[i] = prev[i]; prev[i] = c; }
      }
      // Up to the marker there may only be the last bits
      if (e - P - fake > 15) throw Bad('there is more data than the picture needs'); let left = 0; while (q < end && !(b[q] === 255 && q + 1 < end && b[q + 1] >= 128)) { q++; if (++left > 2) throw Bad('there is more data than the picture needs'); }
    }
    // After a byte with only ones the next has seven bits
    function fill() {
      if (P > 1 << 28) { const k = P & ~511; P -= k; e -= k; }
      while (e - P <= 48) { let v = 0, c = 8; if (q >= end || b[q] === 255 && (q + 1 >= end || b[q + 1] >= 128)) fake += 8; else { v = b[q++]; if (was) { was = false; c = 7; v = v << 1 & 255; } else was = v === 255; } const i = e >> 3, s = e & 7; if (s === 0) u[i & 63] = v; else { u[i & 63] |= v >> s; u[i + 1 & 63] = v << 8 - s; } e += c; }
    }
    function bit() { if (P === e) fill(); const x = u[P >> 3 & 63] >> 7 - (P & 7) & 1; P++; return x; }
    function peek(k) { const i = P >> 3; return (u[i & 63] << 16 | u[i + 1 & 63] << 8 | u[i + 2 & 63]) >> 24 - (P & 7) - k & (1 << k) - 1; }
    function bits(k) { if (k === 0) return 0; if (e - P < k) fill(); let v = 0; if (k > 16) { k -= 16; v = peek(16) << k; P += 16; } v |= peek(k); P += k; return v; }
    function golomb(k, lim) {
      let z = 0; const most = lim - qbpp - 1; while (true) {
        if (P === e) fill(); const have = e - P < 16 ? e - P : 16; let c = Math.clz32(peek(16)) - 16; const found = c < have; if (!found) c = have; if (z + c > most) { P += Math.max(0, most - z) + 1; throw e - P < fake ? Cut() : Bad('a code does not exist'); } z += c; P += c; if (found) { P++; break; }
      }
      return z < most ? (z << k) + bits(k) | 0 : bits(qbpp) + 1;
    }
    function fix(v) { if (v < -near) v += range * step; else if (v > maxv + near) v -= range * step; return v < 0 ? 0 : v > maxv ? maxv : v; }
    function regular(s, ra, rb, rc) {
      let sign = 1; if (s < 0) { s = -s; sign = -1; } const hi = ra > rb ? ra : rb, lo = ra > rb ? rb : ra; let px = rc >= hi ? lo : rc <= lo ? hi : ra + rb - rc; px += sign === 1 ? C[s] : -C[s]; px = px < 0 ? 0 : px > maxv ? maxv : px;
      let k = 0, nn = N[s], aa = A[s]; while (nn << k < aa) k++; const m = golomb(k, limit); let err; if (near === 0 && k === 0 && 2 * B[s] <= -nn) err = (m & 1) === 1 ? m >> 1 : -(m >> 1) - 1; else err = (m & 1) === 0 ? m >> 1 : -(m + 1 >> 1);
      let bb = B[s] + mul(err, step) | 0; aa = aa + (err < 0 ? -err : err) | 0; if (nn === reset) { aa >>= 1; bb = bb >= 0 ? bb >> 1 : -(1 - bb >> 1); nn >>= 1; } nn++; if (bb <= -nn) { bb += nn; if (C[s] > -128) C[s]--; if (bb <= -nn) bb = 1 - nn; } else if (bb > 0) { bb -= nn; if (C[s] < 127) C[s]++; if (bb > 0) bb = 0; } A[s] = aa; B[s] = bb; N[s] = nn; if (aa > 1 << 28) throw Bad('a value is not valid');
      return fix(px + mul(sign === 1 ? err : -err, step) | 0);
    }
    // The value that ends a run
    function stop(ra, rb, type, run) {
      const c = 365 + type, t = type === 1 ? A[c] + (N[c] >> 1) : A[c]; let k = 0; while (N[c] << k < t) k++; const m = golomb(k, limit - J[run] - 1), x = m + type | 0, map = x & 1; let err = x + map >> 1; if ((k !== 0 || 2 * Nn[type] >= N[c]) === (map === 1)) err = -err;
      if (err < 0) Nn[type]++; A[c] += m + 1 - type >> 1; if (N[c] === reset) { A[c] >>= 1; N[c] >>= 1; Nn[type] >>= 1; } N[c]++; if (A[c] > 1 << 28) throw Bad('a value is not valid'); return type === 1 ? fix(ra + mul(err, step) | 0) : fix(rb + (rb >= ra ? mul(err, step) : -mul(err, step)) | 0);
    }
    // How many values are the same as the one before. rest: how many are left in the line
    function runs(rest, run, i) { let len = 0; while (true) { if (bit() === 1) { const c = 1 << J[run[i]]; if (c <= rest - len) { len += c; if (run[i] < 31) run[i]++; } else len = rest; if (len === rest) return len; } else { len += bits(J[run[i]]); if (len >= rest) throw e - P < fake ? Cut() : Bad('a value is not valid'); return len; } if (e - P < fake) throw Cut(); } }
    function line(pr, cu, run, i) {
      const m = maxv, Q = quant; let ra = cu[0], rc = pr[0], rb = pr[1]; for (let x = 1; x <= w; x++) {
        const rd = pr[x + 1], s = 81 * Q[rd - rb + m] + 9 * Q[rb - rc + m] + Q[rc - ra + m]; if (s !== 0) { ra = regular(s, ra, rb, rc); cu[x] = ra; rc = rb; rb = rd; continue; }
        const len = runs(w - x + 1, run, i); for (let j = 0; j < len; j++) cu[x++] = ra; if (x > w) break; const t = pr[x], d = ra - t; ra = stop(ra, t, (d < 0 ? -d : d) <= near ? 1 : 0, run[i]); cu[x] = ra; if (run[i] > 0) run[i]--; rc = t; rb = pr[x + 1];
      }
    }
    function triple(pr, cu, run) {
      const m = maxv, k = pr.length, s = new Int32Array(k); for (let x = 1; x <= w; x++) {
        let any = 0; for (let i = 0; i < k; i++) { const v = pr[i]; s[i] = 81 * quant[v[x + 1] - v[x] + m] + 9 * quant[v[x] - v[x - 1] + m] + quant[v[x - 1] - cu[i][x - 1] + m]; any |= s[i]; } if (any !== 0) { for (let i = 0; i < k; i++) cu[i][x] = regular(s[i], cu[i][x - 1], pr[i][x], pr[i][x - 1]); continue; }
        const len = runs(w - x + 1, run, 0); for (let i = 0; i < k; i++) { const v = cu[i][x - 1]; for (let j = 0; j < len; j++) cu[i][x + j] = v; } x += len; if (x > w) break; for (let i = 0; i < k; i++) cu[i][x] = stop(cu[i][x - 1], pr[i][x], 0, run[0]); if (run[0] > 0) run[0]--;
      }
    }
  }

  // ---- JPEG 2000 (ITU-T T.800), lossless and lossy
  const up = (a, s) => Math.floor((a + 2 ** s - 1) / 2 ** s), div = (a, d) => Math.floor((a + d - 1) / d), shr = (a, s) => Math.floor(a / 2 ** s);
  class Tree {
    constructor(w, h) { const a = [], o = []; let n = 0; while (true) { a.push(w); o.push(n); n += w * h; if (w * h <= 1) break; w = w + 1 >> 1; h = h + 1 >> 1; } this.lw = a; this.off = o; this.val = new Int32Array(n).fill(0x7FFFFFFF); this.low = new Int32Array(n); }
    // Is the value of this leaf less than t?
    under(r, x, y, t) { const { lw, off, val, low } = this; let l = 0; for (let k = lw.length - 1; k >= 0; k--) { const i = off[k] + (y >> k) * lw[k] + (x >> k); if (l > low[i]) low[i] = l; else l = low[i]; while (l < t && l < val[i]) if (r.bit() === 1) val[i] = l; else l++; low[i] = l; } return val[off[0] + y * lw[0] + x] < t; }
  }
  class Hdr {
    constructor(b, q, end) { this.b = b; this.q = q; this.end = end; this.acc = 0; this.n = 0; this.ff = false; }
    bit() { if (this.n === 0) { if (this.q >= this.end) throw Cut(); this.acc = this.b[this.q++]; this.n = this.ff ? 7 : 8; if (this.ff && this.acc > 127) throw Bad('a header is not valid'); this.ff = this.acc === 255; } this.n--; return this.acc >> this.n & 1; }
    bits(k) { let v = 0; while (k-- > 0) v = v << 1 | this.bit(); return v; }
    align() { this.n = 0; if (this.ff) { if (this.q >= this.end) throw Cut(); this.q++; this.ff = false; } }
  }
  // Decodes one code block: arithmetic decoder and the three passes over the bit planes. The state and the more likely value are in one number (cx), and the tables follow that
  const coder = (() => {
    const qe = [0x5601, 0x3401, 0x1801, 0x0AC1, 0x0521, 0x0221, 0x5601, 0x5401, 0x4801, 0x3801, 0x3001, 0x2401, 0x1C01, 0x1601, 0x5601, 0x5401, 0x5101, 0x4801, 0x3801, 0x3401, 0x3001, 0x2801, 0x2401, 0x2201, 0x1C01, 0x1801, 0x1601, 0x1401, 0x1201, 0x1101, 0x0AC1, 0x09C1, 0x08A1, 0x0521, 0x0441, 0x02A1, 0x0221, 0x0141, 0x0111, 0x0085, 0x0049, 0x0025, 0x0015, 0x0009, 0x0005, 0x0001, 0x5601];
    const nm = [1, 2, 3, 4, 5, 38, 7, 8, 9, 10, 11, 12, 13, 29, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 45, 46], nl = [1, 6, 9, 12, 29, 33, 6, 14, 14, 14, 17, 18, 20, 21, 14, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 46];
    const QE = new Uint16Array(94), NM = new Uint8Array(94), NL = new Uint8Array(94); for (let i = 0; i < 47; i++) for (let d = 0; d < 2; d++) { const k = 2 * i + d; QE[k] = qe[i]; NM[k] = 2 * nm[i] + d; NL[k] = 2 * nl[i] + (i === 0 || i === 6 || i === 14 ? 1 - d : d); }
    // Neighbours with a value: 1 above, 2 below, 4 left, 8 right, 16 to 128 the corners. 256 to 2048: those of the first four that are negative. Then: has a value, visited in this plane, has been refined
    const NB = 255, SIG = 4096, VIS = 8192, REF = 16384, BELOW = 2 | 64 | 128 | 512, ZC = [];
    for (let k = 0; k < 4; k++) { ZC.push(new Uint8Array(256)); for (let f = 0; f < 256; f++) { let v = (f & 1) + (f >> 1 & 1), h = (f >> 2 & 1) + (f >> 3 & 1), c; const d = (f >> 4 & 1) + (f >> 5 & 1) + (f >> 6 & 1) + (f >> 7 & 1); if (k === 1) [h, v] = [v, h]; if (k === 3) { const hv = h + v; c = d >= 3 ? 8 : d === 2 ? hv >= 1 ? 7 : 6 : d === 1 ? hv >= 2 ? 5 : 3 + hv : Math.min(2, hv); } else c = h === 2 ? 8 : h === 1 ? v >= 1 ? 7 : d >= 1 ? 6 : 5 : v === 2 ? 4 : v === 1 ? 3 : Math.min(2, d); ZC[k][f] = c; } }
    // Index: which of the four neighbours have a value, and which are negative. Answer: context, and 128 when the sign is turned
    const SC = new Uint8Array(256); for (let i = 0; i < 256; i++) { const s = [0, 1, 2, 3].map(j => (i >> j & 1) === 0 ? 0 : (i >> j + 4 & 1) === 0 ? 1 : -1); let v = Math.max(-1, Math.min(1, s[0] + s[1])), h = Math.max(-1, Math.min(1, s[2] + s[3])), x = 0; if (h < 0 || h === 0 && v < 0) { h = -h; v = -v; x = 128; } SC[i] = (h === 1 ? 12 + v : 9 + v) | x; }
    const cx = new Uint8Array(19); let b = new Uint8Array(4096), F = new Int32Array(66 * 66), Mag = new Int32Array(4096), bp = 0, end = 0, C = 0, A = 0, ct = 0, w = 0, h = 0, fw = 0, zt = ZC[0], causal = false, rawOn = false, rawN = 0, rawV = 0;
    // C has 8 bits fewer than in the standard, because they are always 0. So it is a small number, and those are fast
    function next() { const v = bp < end ? b[bp] : 255, u = bp + 1 < end ? b[bp + 1] : 255; if (v === 255) { if (u > 0x8F) { C = C + 0xFF & 0xFFFFFF; ct = 8; } else { bp++; C = C + (u << 1) & 0xFFFFFF; ct = 7; } } else { bp++; C = C + u & 0xFFFFFF; ct = 8; } }
    function init(len) { bp = 0; end = len; C = (len > 0 ? b[0] : 255) << 8; next(); C = C << 7 & 0xFFFFFF; ct -= 7; A = 0x8000; }
    function mq(x) {
      const k = cx[x], e = QE[k]; let d = k & 1; A -= e; if (C >> 8 < e) { if (A < e) cx[x] = NM[k]; else { d ^= 1; cx[x] = NL[k]; } A = e; } else { C -= e << 8; if ((A & 0x8000) !== 0) return d; if (A < e) { d ^= 1; cx[x] = NL[k]; } else cx[x] = NM[k]; }
      do { if (ct === 0) next(); A <<= 1; C = C << 1 & 0xFFFFFF; ct--; } while ((A & 0x8000) === 0); return d;
    }
    function raw() { if (rawN === 0) { const ff = rawV === 255; rawV = bp < end ? b[bp++] : 255; rawN = ff ? 7 : 8; } rawN--; return rawV >> rawN & 1; }
    function clear() { cx.fill(0); cx[0] = 8; cx[17] = 6; cx[18] = 92; }
    function set(f, s) { const n = s << 8; F[f] |= SIG; F[f - fw] |= 2 | n << 1; F[f + fw] |= 1 | n; F[f - 1] |= 8 | n << 3; F[f + 1] |= 4 | n << 2; F[f - fw - 1] |= 128; F[f - fw + 1] |= 64; F[f + fw - 1] |= 32; F[f + fw + 1] |= 16; }
    function sign(v) { const x = SC[v & 15 | v >> 4 & 240]; return mq(x & 127) ^ x >> 7; }
    function spread(one) {
      const val = one | one >> 1, f0 = F, z = zt; for (let y0 = 0; y0 < h; y0 += 4) { const ye = Math.min(h, y0 + 4); for (let x = 0; x < w; x++) for (let y = y0, f = (y0 + 1) * fw + x + 1; y < ye; y++, f += fw) { let v = f0[f]; if (causal && y === y0 + 3) v &= ~BELOW; if ((v & SIG) !== 0 || (v & NB) === 0) continue; if (rawOn) { if (raw() === 1) { const s = raw(); Mag[y * w + x] = s === 1 ? -val : val; set(f, s); } } else if (mq(z[v & NB]) === 1) { const s = sign(v); Mag[y * w + x] = s === 1 ? -val : val; set(f, s); } f0[f] |= VIS; } }
    }
    function better(one) {
      const half = one >> 1, f0 = F, mag = Mag; for (let y0 = 0; y0 < h; y0 += 4) { const ye = Math.min(h, y0 + 4); for (let x = 0; x < w; x++) for (let y = y0, f = (y0 + 1) * fw + x + 1; y < ye; y++, f += fw) { let v = f0[f]; if ((v & (SIG | VIS)) !== SIG) continue; if (causal && y === y0 + 3) v &= ~BELOW; const bit = rawOn ? raw() : mq((v & REF) !== 0 ? 16 : (v & NB) !== 0 ? 15 : 14), t = bit === 1 ? half : -half, m = y * w + x; mag[m] += mag[m] < 0 ? -t : t; f0[f] |= REF; } }
    }
    function clean(one) {
      const val = one | one >> 1, f0 = F, z = zt; for (let y0 = 0; y0 < h; y0 += 4) {
        const ye = Math.min(h, y0 + 4); for (let x = 0; x < w; x++) {
          let y = y0, f = (y + 1) * fw + x + 1, hit = false; if (ye - y0 === 4 && ((f0[f] | f0[f + fw] | f0[f + 2 * fw] | (causal ? f0[f + 3 * fw] & ~BELOW : f0[f + 3 * fw])) & (SIG | VIS | NB)) === 0) { if (mq(17) === 0) continue; let k = mq(18) << 1; k |= mq(18); y += k; f += k * fw; hit = true; }
          for (; y < ye; y++, f += fw) { let v = f0[f]; if (hit || (v & (SIG | VIS)) === 0) { if (causal && y === y0 + 3) v &= ~BELOW; if (hit || mq(z[v & NB]) === 1) { const s = sign(v); Mag[y * w + x] = s === 1 ? -val : val; set(f, s); } hit = false; } f0[f] &= ~VIS; }
        }
      }
    }
    // Gives the values, with half a step added
    return (d, segs, cw, ch, kind, planes, style) => {
      w = cw; h = ch; fw = w + 2; const n = w * h, fn = fw * (h + 2); if (Mag.length < n) Mag = new Int32Array(n); else Mag.fill(0, 0, n); if (F.length < fn) F = new Int32Array(fn); else F.fill(0, 0, fn); if (planes > 30) throw No('JPEG 2000 with this many bits is not supported'); zt = ZC[kind]; causal = (style & 8) !== 0; clear(); let pass = 2, bit = planes, nr = 0;   // bit: the plane + 1, because the values have half a step
      for (const s of segs) {
        if (b.length < s.len + 2) b = new Uint8Array(s.len * 2 + 2); let o = 0; for (let i = 0; i < s.at.length; i += 2) { b.set(d.subarray(s.at[i], s.at[i] + s.at[i + 1]), o); o += s.at[i + 1]; } rawOn = (style & 1) !== 0 && nr >= 10 && pass !== 2; if (rawOn) { bp = 0; end = o; rawN = 0; rawV = 0; } else init(o);
        for (let i = 0; i < s.passes; i++, nr++) { const one = 1 << bit; if (pass === 0) spread(one); else if (pass === 1) better(one); else { clean(one); if ((style & 32) !== 0 && (mq(18) << 3 | mq(18) << 2 | mq(18) << 1 | mq(18)) !== 10) throw Bad('a check sign is wrong'); } if ((style & 2) !== 0) clear(); if (++pass === 3) { pass = 0; bit--; } }
      }
      return Mag;
    };
  })();
  function j2k(b, end, f) {
    const u16 = a => b[a] << 8 | b[a + 1], i32 = a => { const v = b[a] << 24 | b[a + 1] << 16 | b[a + 2] << 8 | b[a + 3]; if (v < 0) throw Bad('the size is not valid'); return v; }, KIND = 'This kind of JPEG 2000 is not supported (', cods = [], qs = [], ownC = [], ownQ = [], prec = [], sgn = [];
    let q = 2, x1 = 0, y1 = 0, x0 = 0, y0 = 0, tw = 0, th = 0, tx = 0, ty = 0, nc = 0, gotC = false, gotQ = false, tiles = null, t = null, bodyEnd = 0; if (end < 4) throw Cut(); if (b[0] !== 255 || b[1] !== 0x4F) throw Bad('it is not JPEG 2000');
    const need = () => { if (nc === 0) throw Bad('the size is missing'); };
    while (true) {
      if (q + 2 > end) { if (!t && tiles && !tiles.includes(null)) break; throw Cut(); }   // only the end marker is missing. The packets are counted below
      if (b[q] !== 255) throw Bad('a marker is missing'); const m = b[q + 1]; q += 2; if (m === 0xD9) break;
      if (m === 0x93) {
        if (!t || bodyEnd === 0) throw Bad('a marker is in the wrong place'); if (bodyEnd < 0) { bodyEnd = end; while (bodyEnd > q && b[bodyEnd - 1] === 0) bodyEnd--; bodyEnd -= 2; if (bodyEnd < q || b[bodyEnd] !== 255 || b[bodyEnd + 1] !== 0xD9) throw Cut(); } if (bodyEnd < q || bodyEnd > end) throw Cut(); t.data.push(b.subarray(q, bodyEnd)); q = bodyEnd; t = null; continue;
      }
      if (q + 2 > end) throw Cut(); const l = u16(q), e = q + l; let a = q + 2; if (l < 2) throw Bad('a marker is not valid'); if (e > end) throw Cut(); q = e;
      switch (m) {
        case 0x51: { siz(a, e); const nt = mul(div(x1 - tx, tw), div(y1 - ty, th)); if (nt < 1 || nt > 65535) throw Bad('the size is not valid'); tiles = new Array(nt).fill(null); break; }
        case 0x90: {
          if (!tiles || !gotC || !gotQ || t || l !== 10) throw Bad('a marker is in the wrong place'); const nr = u16(a), len = i32(a + 2); if (nr >= tiles.length) throw Bad('a part is not valid'); t = tiles[nr]; if (!t) t = tiles[nr] = { nr, cods: cods.slice(), qs: qs.slice(), ownC: [], ownQ: [], data: [], part: 0 }; if (b[a + 6] !== (t.part)) throw Bad('a part is missing'); t.part++;
          bodyEnd = len === 0 ? -1 : e - 12 + len; if (len !== 0 && (len < 14 || bodyEnd > end)) throw Cut(); break;
        }
        case 0x52: {
          need(); const s = b[a], c = { sop: (s & 2) !== 0, eph: (s & 4) !== 0, prog: b[a + 1], layers: u16(a + 2), mct: b[a + 4] !== 0 }, to = t ? t.cods : cods, own = t ? t.ownC : ownC; if (c.prog > 4 || c.layers < 1 || b[a + 4] > 1) throw Bad('a marker is not valid'); spc(c, a + 5, e, (s & 1) !== 0);
          for (let i = 0; i < nc; i++) if (!own[i]) to[i] = c; else { const o = to[i]; o.sop = c.sop; o.eph = c.eph; o.prog = c.prog; o.layers = c.layers; o.mct = c.mct; } if (!t) gotC = true; break;
        }
        case 0x53: { need(); const k = nc < 257 ? b[a] : u16(a), to = t ? t.cods : cods; a += nc < 257 ? 1 : 2; if (k >= nc) throw Bad('a marker is not valid'); const x = { sop: false, eph: false, prog: 0, layers: 0, mct: false, ...to[k] }; spc(x, a + 1, e, (b[a] & 1) !== 0); to[k] = x; (t ? t.ownC : ownC)[k] = true; break; }
        case 0x5C: { need(); const x = quant(a, e); for (let i = 0; i < nc; i++) if (!(t ? t.ownQ : ownQ)[i]) (t ? t.qs : qs)[i] = x; if (!t) gotQ = true; break; }
        case 0x5D: { need(); const k = nc < 257 ? b[a] : u16(a); a += nc < 257 ? 1 : 2; if (k >= nc) throw Bad('a marker is not valid'); (t ? t.qs : qs)[k] = quant(a, e); (t ? t.ownQ : ownQ)[k] = true; break; }
        case 0x55: case 0x57: case 0x58: case 0x63: case 0x64: break;
        case 0x50: throw No('High throughput JPEG 2000 is not supported'); case 0x5E: throw No(KIND + 'RGN)'); case 0x5F: throw No(KIND + 'POC)'); case 0x60: case 0x61: throw No(KIND + 'packed headers)');
        default: throw Bad('an unknown marker');
      }
    }
    if (!tiles || t || tiles.includes(null)) throw Cut(); for (const z of tiles) { one(z); z.data = null; }

    function siz(a, e) {
      if (nc > 0 || e - a < 39) throw Bad('the size is not valid'); if ((u16(a) & 0xC000) !== 0) throw No(KIND + 'part 2)'); x1 = i32(a + 2); y1 = i32(a + 6); x0 = i32(a + 10); y0 = i32(a + 14); tw = i32(a + 18); th = i32(a + 22); tx = i32(a + 26); ty = i32(a + 30); nc = u16(a + 34);
      if (e - a !== 36 + 3 * nc || x1 <= x0 || y1 <= y0 || tw === 0 || th === 0 || tx > x0 || ty > y0 || tx + tw <= x0 || ty + th <= y0) throw Bad('the size is not valid'); if (nc !== 1 && nc !== 3) throw No('JPEG 2000 with ' + nc + ' colours is not supported');
      for (let i = 0; i < nc; i++) { const s = b[a + 36 + 3 * i]; prec.push((s & 127) + 1); sgn.push(s > 127); if (b[a + 37 + 3 * i] !== 1 || b[a + 38 + 3 * i] !== 1) throw No(KIND + 'colour sampling)'); if (prec[i] > 16 || prec[i] !== prec[0] || sgn[i] !== sgn[0]) throw No('JPEG 2000 with ' + prec[i] + ' bits is not supported'); } sizeOf(f, x1 - x0, y1 - y0, nc, prec[0]); f.signed = sgn[0];
    }
    function spc(c, a, e, own) {
      if (e - a < 5) throw Cut(); c.levels = b[a]; c.cw = b[a + 1] + 2; c.ch = b[a + 2] + 2; c.style = b[a + 3]; if (b[a + 4] > 1 || c.levels > 32 || c.cw > 10 || c.ch > 10 || c.cw + c.ch > 12) throw Bad('a marker is not valid'); if (c.style > 63) throw No('High throughput JPEG 2000 is not supported'); c.rev = b[a + 4] === 1; c.pw = []; c.ph = []; if (own && e - a < 6 + c.levels) throw Cut();
      for (let i = 0; i <= c.levels; i++) { const v = own ? b[a + 5 + i] : 255; c.pw.push(v & 15); c.ph.push(v >> 4); if (i > 0 && (c.pw[i] === 0 || c.ph[i] === 0)) throw Bad('a marker is not valid'); }
    }
    function quant(a, e) { if (e - a < 2) throw Cut(); const x = { style: b[a] & 31, guard: b[a] >> 5, exp: [], man: [] }; if (x.style > 2) throw Bad('a marker is not valid'); const s = x.style === 0 ? 1 : 2, n = Math.floor((e - a - 1) / s); if (n < 1) throw Cut(); for (let i = 0; i < n; i++) { const v = s === 1 ? b[a + 1 + i] << 8 : u16(a + 1 + 2 * i); x.exp.push(v >> 11); x.man.push(v & 2047); } return x; }
    function one(t) {
      const cols = div(x1 - tx, tw), pc = t.nr % cols, pr = Math.floor(t.nr / cols), ax = Math.max(tx + pc * tw, x0), ay = Math.max(ty + pr * th, y0), bx = Math.min(tx + (pc + 1) * tw, x1), by = Math.min(ty + (pr + 1) * th, y1), w = bx - ax, h = by - ay; if (w < 1 || h < 1) throw Bad('the size is not valid');
      const all = []; for (let c = 0; c < nc; c++) all.push(build(t.cods[c], t.qs[c], prec[c], ax, ay, bx, by)); const d = t.data.length === 1 ? t.data[0] : E.base.join(t.data), size = w * h; packets(t.cods[0], all, d, ax, ay); const iv = [];
      for (let c = 0; c < nc; c++) {
        const o = t.cods[c], rev = o.rev, v = rev ? new Int32Array(size) : new Float32Array(size); iv.push(v);
        for (const r of all[c]) for (const p of r.precs) for (let i = 0; i < r.bands.length; i++) for (const z of p.blocks[i]) if (z.passes > 0) {
          const g = r.bands[i], cw = z.x1 - z.x0, ch = z.y1 - z.y0, mag = coder(d, z.segs, cw, ch, g.kind, g.mb - z.zero, o.style), to = (g.py + z.y0 - g.y0) * w + g.px + z.x0 - g.x0, q2 = fr(g.step * 0.5);
          for (let y = 0; y < ch; y++) { const s = y * cw, u = to + y * w; if (rev) for (let x = 0; x < cw; x++) { const m = mag[s + x]; v[u + x] = m >= 0 ? m >> 1 : -(-m >> 1); } else for (let x = 0; x < cw; x++) v[u + x] = fr(fr(mag[s + x]) * q2); }
        }
        const edges = all[c].map(r => [r.x0, r.y0, r.x1, r.y1]); if (rev) wave53(v, w, edges); else wave97(v, w, edges); all[c] = null;
      }
      const mct = t.cods[0].mct, whole = t.cods[0].rev; if (mct) { f.color = 2; if (nc !== 3 || t.cods[1].rev !== whole || t.cods[2].rev !== whole) throw Bad('the colours are not valid'); const [y, u, v] = iv; if (whole) rct(y, u, v, size); else ict(y, u, v, size); }
      const s0 = sgn[0], lo = s0 ? -(1 << prec[0] - 1) : 0, hi = s0 ? (1 << prec[0] - 1) - 1 : (1 << prec[0]) - 1, dc = s0 ? 0 : 1 << prec[0] - 1, D = f.D;
      for (let c = 0; c < nc; c++) { const a = iv[c], rev = t.cods[c].rev; for (let y = 0; y < h; y++) { const o = ((ay - y0 + y) * f.W + ax - x0) * nc + c; if (rev) putInt(a, y * w, D, o, w, nc, dc, lo, hi); else putFloat(a, y * w, D, o, w, nc, dc, lo, hi); } }
    }
    function build(c, g, bits, ax, ay, bx, by) {
      const nl = c.levels, all = []; if (g.style !== 1 && g.exp.length < 3 * nl + 1 || (g.style === 0) !== c.rev) throw Bad('a table is missing');
      for (let r = 0; r <= nl; r++) {
        const lev = nl - r, o = { x0: up(ax, lev), y0: up(ay, lev), x1: up(bx, lev), y1: up(by, lev), pw: c.pw[r], ph: c.ph[r], np: 0, nq: 0, bands: [], precs: [] }, px = o.x0 >> o.pw, py = o.y0 >> o.ph; o.np = o.x1 > o.x0 ? up(o.x1, o.pw) - px : 0; o.nq = o.y1 > o.y0 ? up(o.y1, o.ph) - py : 0; if (o.np * o.nq > 1 << 20) throw No(KIND + 'too many parts)');
        // kind: 0 LL, 1 HL, 2 LH, 3 HH. px, py: where it is in the array of the tile
        const nb = r === 0 ? nl : lev + 1, was = all[r - 1]; for (let i = 0; i < (r === 0 ? 1 : 3); i++) {
          const kind = r === 0 ? 0 : i + 1, xo = kind & 1, yo = kind >> 1, d = { x0: o.x0, y0: o.y0, x1: o.x1, y1: o.y1, kind, px: 0, py: 0, mb: 0, step: 1 }; if (r > 0) { const hx = xo === 1 ? 2 ** (nb - 1) : 0, hy = yo === 1 ? 2 ** (nb - 1) : 0, add = 2 ** nb - 1; d.x0 = shr(ax - hx + add, nb); d.x1 = shr(bx - hx + add, nb); d.y0 = shr(ay - hy + add, nb); d.y1 = shr(by - hy + add, nb); if (xo === 1) d.px = was.x1 - was.x0; if (yo === 1) d.py = was.y1 - was.y0; }
          const k = r === 0 ? 0 : 3 * (r - 1) + 1 + i, ex = g.style === 1 ? g.exp[0] - (r === 0 ? 0 : r - 1) : g.exp[k], mu = g.style === 1 ? g.man[0] : g.man[k]; d.mb = g.guard + ex - 1; if (ex < 0 || d.mb < 0) throw Bad('a value is not valid'); if (!c.rev) d.step = fr(2 ** (bits + xo + yo - ex) * (1 + mu / 2048)); o.bands.push(d);
        }
        const sx = r === 0 ? o.pw : o.pw - 1, sy = r === 0 ? o.ph : o.ph - 1, cw = Math.min(c.cw, sx), ch = Math.min(c.ch, sy), CW = 1 << cw, CH = 1 << ch, SX = 1 << sx, SY = 1 << sy, np = o.np * o.nq;
        for (let p = 0; p < np; p++) {
          const z = { blocks: [], nw: [], inc: [], zer: [] }, ux = (px + p % o.np) * SX, uy = (py + Math.floor(p / o.np)) * SY;
          for (const d of o.bands) {
            const qx0 = Math.max(ux, d.x0), qy0 = Math.max(uy, d.y0), qx1 = Math.min(ux + SX, d.x1), qy1 = Math.min(uy + SY, d.y1), l = []; z.blocks.push(l); if (qx1 <= qx0 || qy1 <= qy0) { z.nw.push(0); z.inc.push(null); z.zer.push(null); continue; }
            const gx = qx0 >> cw, gy = qy0 >> ch, nw = up(qx1, cw) - gx, nh = up(qy1, ch) - gy; z.nw.push(nw); for (let cy = gy; cy < gy + nh; cy++) for (let cx = gx; cx < gx + nw; cx++) l.push({ x0: Math.max(qx0, cx * CW), y0: Math.max(qy0, cy * CH), x1: Math.min(qx1, (cx + 1) * CW), y1: Math.min(qy1, (cy + 1) * CH), zero: 0, lb: 3, passes: 0, seen: false, segs: null }); z.inc.push(new Tree(nw, nh)); z.zer.push(new Tree(nw, nh));
          }
          o.precs.push(z);
        }
        all.push(o);
      }
      return all;
    }
    // All packets in the order that the file has them
    function packets(c, all, d, ax, ay) {
      const v = [], n = d.length; all.forEach((list, k) => list.forEach((o, r) => {
        const lev = list.length - 1 - r; for (let p = 0; p < o.precs.length; p++) {
          let gx = ((o.x0 >> o.pw) + p % o.np) * 2 ** o.pw, gy = ((o.y0 >> o.ph) + Math.floor(p / o.np)) * 2 ** o.ph; gx = gx < o.x0 ? ax : gx * 2 ** lev; gy = gy < o.y0 ? ay : gy * 2 ** lev; const s = { p: o.precs[p], r: o, a: r, b: k, c: 0, d: 0 };
          if (c.prog === 2) { s.b = gy; s.c = gx; s.d = k; } else if (c.prog === 3) { s.a = gy; s.b = gx; s.c = k; s.d = r; } else if (c.prog === 4) { s.a = k; s.b = gy; s.c = gx; s.d = r; } v.push(s);
        }
      })); v.sort((x, y) => x.a - y.a || x.b - y.b || x.c - y.c || x.d - y.d);   // the same places keep their order
      let q2 = 0; if (c.prog === 0) { for (let y = 0; y < c.layers; y++) for (const s of v) q2 = packet(c, s, y, d, q2, n); }
      else if (c.prog === 1) { for (let i = 0; i < v.length;) { let j = i; while (j < v.length && v[j].a === v[i].a) j++; for (let y = 0; y < c.layers; y++) for (let k = i; k < j; k++) q2 = packet(c, v[k], y, d, q2, n); i = j; } }
      else for (const s of v) for (let y = 0; y < c.layers; y++) q2 = packet(c, s, y, d, q2, n);
      if (n - q2 > 2) throw Bad('there is more data than the picture needs');
    }
    function packet(c, s, layer, d, at, n) {
      if (at + 6 <= n && d[at] === 255 && d[at + 1] === 0x91) at += 6; const r = new Hdr(d, at, n), p = s.p, todo = [], where = [];
      if (r.bit() === 1) for (let i = 0; i < p.blocks.length; i++) {
        const nw = p.nw[i], l = p.blocks[i], mb = s.r.bands[i].mb; for (let j = 0; j < l.length; j++) {
          const z = l[j], x = j % nw, y = Math.floor(j / nw), on = z.seen ? r.bit() === 1 : p.inc[i].under(r, x, y, layer + 1); if (!on) continue;
          if (!z.seen) { z.seen = true; let k = 1; while (!p.zer[i].under(r, x, y, k)) if (++k > 80) throw Bad('a header is not valid'); z.zero = k - 1; if (z.zero > mb) throw Bad('a header is not valid'); z.segs = []; }
          let np; if (r.bit() === 0) np = 1; else if (r.bit() === 0) np = 2; else { let v = r.bits(2); if (v < 3) np = 3 + v; else { v = r.bits(5); np = v < 31 ? 6 + v : 37 + r.bits(7); } } while (r.bit() === 1) if (++z.lb > 32) throw Bad('a header is not valid');
          while (np > 0) {
            let g = z.segs[z.segs.length - 1]; if (!g || g.passes === g.max) { const o = g; g = { passes: 0, max: (c.style & 4) !== 0 ? 1 : (c.style & 1) !== 0 ? !o ? 10 : o.max === 1 || o.max === 10 ? 2 : 1 : 400, len: 0, at: [] }; z.segs.push(g); }   // at: place and length of each piece
            const k = Math.min(np, g.max - g.passes), bits = z.lb + 31 - Math.clz32(k), len = r.bits(Math.min(bits, 31)); if (bits > 31 || len > n) throw Cut(); g.passes += k; z.passes += k; np -= k; todo.push(len); where.push(g);
          }
          if (z.passes > 3 * Math.max(0, mb - z.zero) - 2) throw Bad('a header is not valid');
        }
      }
      r.align(); at = r.q; if (at + 2 <= n && d[at] === 255 && d[at + 1] === 0x92) at += 2; else if (c.eph) throw Bad('a marker is missing'); for (let i = 0; i < todo.length; i++) { if (todo[i] > n - at) throw Cut(); where[i].at.push(at, todo[i]); where[i].len += todo[i]; at += todo[i]; } return at;
    }
  }
  function rct(y, u, v, n) { for (let i = 0; i < n; i++) { const g = y[i] - (u[i] + v[i] >> 2) | 0, r = v[i] + g | 0, b = u[i] + g | 0; y[i] = r; u[i] = g; v[i] = b; } }
  function ict(y, u, v, n) { const a = fr(1.402), b = fr(0.344136), c = fr(0.714136), d = fr(1.772); for (let i = 0; i < n; i++) { const r = fr(y[i] + fr(a * v[i])), g = fr(fr(y[i] - fr(b * u[i])) - fr(c * v[i])), l = fr(y[i] + fr(d * u[i])); y[i] = r; u[i] = g; v[i] = l; } }
  function putInt(a, s, d, o, w, nc, dc, lo, hi) { for (let x = 0; x < w; x++, o += nc) { const v = a[s + x] + dc; d[o] = v < lo ? lo : v > hi ? hi : v; } }
  function putFloat(a, s, d, o, w, nc, dc, lo, hi) { for (let x = 0; x < w; x++, o += nc) { const v = Math.floor(fr(a[s + x] + 0.5)) + dc; d[o] = v < lo ? lo : v > hi ? hi : v; } }
  // The wavelets of JPEG 2000, from many small pictures back to the large one. r: the edges of every size, the smallest first
  function wave53(a, stride, r) {
    const L = r.length - 1, full = r[L][2] - r[L][0], t = new Int32Array(Math.max(1, full)); let big = null;
    for (let l = 1; l <= L; l++) {
      const w = r[l][2] - r[l][0], h = r[l][3] - r[l][1], lw = r[l - 1][2] - r[l - 1][0], lh = r[l - 1][3] - r[l - 1][1], px = r[l][0] & 1, py = r[l][1] & 1; if (w < 1 || h < 1) continue;
      for (let y = 0; y < h; y++) {
        const o = y * stride; if (w === 1) { if (px === 1) a[o] = Math.trunc(a[o] / 2); continue; } for (let i = 0, x = px; i < lw; i++, x += 2) t[x] = a[o + i]; for (let i = lw, x = 1 - px; i < w; i++, x += 2) t[x] = a[o + i];
        for (let x = px; x < w; x += 2) t[x] -= t[x > 0 ? x - 1 : 1] + t[x < w - 1 ? x + 1 : w - 2] + 2 >> 2; for (let x = 1 - px; x < w; x += 2) t[x] += t[x > 0 ? x - 1 : 1] + t[x < w - 1 ? x + 1 : w - 2] >> 1; for (let x = 0; x < w; x++) a[o + x] = t[x];
      }
      if (h === 1) { if (py === 1) for (let x = 0; x < w; x++) a[x] = Math.trunc(a[x] / 2); continue; } if (!big) big = new Int32Array(full * (r[L][3] - r[L][1])); for (let i = 0; i < h; i++) { const o = i * stride, u = (i < lh ? 2 * i + py : 2 * (i - lh) + 1 - py) * w; for (let x = 0; x < w; x++) big[u + x] = a[o + x]; }
      for (let y = py; y < h; y += 2) { const o = y * w, u = (y > 0 ? y - 1 : 1) * w, d = (y < h - 1 ? y + 1 : h - 2) * w; for (let x = 0; x < w; x++) big[o + x] -= big[u + x] + big[d + x] + 2 >> 2; } for (let y = 1 - py; y < h; y += 2) { const o = y * w, u = (y > 0 ? y - 1 : 1) * w, d = (y < h - 1 ? y + 1 : h - 2) * w; for (let x = 0; x < w; x++) big[o + x] += big[u + x] + big[d + x] >> 1; }
      for (let y = 0; y < h; y++) { const o = y * stride, u = y * w; for (let x = 0; x < w; x++) a[o + x] = big[u + x]; }
    }
  }
  const K = fr(1.230174104914001), KH = fr(1 / K), LIFT = [0.443506852043971, 0.882911075530934, -0.052980118572961, -1.586134342059924].map(fr);
  function wave97(a, stride, r) {
    const L = r.length - 1, full = r[L][2] - r[L][0], t = new Float32Array(Math.max(1, full)); let big = null; const mir = (i, n) => { if (n === 1) return 0; const m = 2 * (n - 1); i %= m; if (i < 0) i += m; return i < n ? i : m - i; };   // the nearest place inside, mirrored at the edges
    for (let l = 1; l <= L; l++) {
      const w = r[l][2] - r[l][0], h = r[l][3] - r[l][1], lw = r[l - 1][2] - r[l - 1][0], lh = r[l - 1][3] - r[l - 1][1], px = r[l][0] & 1, py = r[l][1] & 1; if (w < 1 || h < 1) continue;
      for (let y = 0; y < h; y++) {
        const o = y * stride; if (w === 1) { if (px === 1) a[o] /= 2; continue; } for (let i = 0, x = px; i < lw; i++, x += 2) t[x] = fr(a[o + i] * K); for (let i = lw, x = 1 - px; i < w; i++, x += 2) t[x] = fr(a[o + i] * KH);
        for (let s = 0; s < 4; s++) { const c = LIFT[s], c2 = fr(c * 2); let x = (s & 1) === 0 ? px : 1 - px; if (x === 0) { t[0] = fr(t[0] - fr(c2 * t[1])); x = 2; } for (; x < w - 1; x += 2) t[x] = fr(t[x] - fr(c * fr(t[x - 1] + t[x + 1]))); if (x === w - 1) t[x] = fr(t[x] - fr(c2 * t[x - 1])); } for (let x = 0; x < w; x++) a[o + x] = t[x];
      }
      if (h === 1) { if (py === 1) for (let x = 0; x < w; x++) a[x] /= 2; continue; } if (!big) big = new Float32Array(full * (r[L][3] - r[L][1])); for (let i = 0; i < h; i++) { const low = i < lh, o = i * stride, u = (low ? 2 * i + py : 2 * (i - lh) + 1 - py) * w, c = low ? K : KH; for (let x = 0; x < w; x++) big[u + x] = fr(a[o + x] * c); }
      for (let s = 0; s < 4; s++) { const c = LIFT[s]; for (let y = (s & 1) === 0 ? py : 1 - py; y < h; y += 2) { const o = y * w, u = mir(y - 1, h) * w, d = mir(y + 1, h) * w; for (let x = 0; x < w; x++) big[o + x] = fr(big[o + x] - fr(c * fr(big[u + x] + big[d + x]))); } }
      for (let y = 0; y < h; y++) { const o = y * stride, u = y * w; for (let x = 0; x < w; x++) a[o + x] = big[u + x]; }
    }
  }

  // ---- from a DICOM file to grey or colour points
  // Numbers as C# reads them. NaN = it is not a number
  const parse = s => /^[\t-\r ]*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?[\t-\r ]*\0*$/.test(s) ? Number(s.replace(/\0/g, '')) : NaN;
  const num = (h, tag, none) => { const v = parse(h.str(tag).split('\\')[0].trim()); return Math.abs(v) < 0x7FFFFFFF ? Math.trunc(v) + 0 : none; }, dbl = (s, i) => { const p = s.split('\\'); const v = i < p.length ? parse(trim(p[i])) : NaN; return isFinite(v) ? v : NaN; };
  const has = h => h.pixelPos > 0 && h.find(0x7FE00010) >= 0 && h.str(0x00280010).length > 0, frames = h => Math.max(1, num(h, 0x00280008, 1)), at0 = ' is not supported', NATIVE = new Set([...E.base.PLAIN, '1.2.840.10008.1.2.1.99']);
  // 1 RLE, 2 JPEG, 3 JPEG-LS, 4 JPEG 2000, 0 not known
  function coderOf(ts) {
    switch (ts) { case '1.2.840.10008.1.2.5': return 1; case '1.2.840.10008.1.2.4.80': case '1.2.840.10008.1.2.4.81': return 3; case '1.2.840.10008.1.2.4.90': case '1.2.840.10008.1.2.4.91': return 4; case '1.2.840.10008.1.2.4.201': case '1.2.840.10008.1.2.4.202': case '1.2.840.10008.1.2.4.203': throw No('High throughput JPEG 2000 is not supported'); }
    const n = ts.startsWith('1.2.840.10008.1.2.4.') && /^\d+$/.test(ts.slice(20)) ? +ts.slice(20) : 0; return n >= 50 && n <= 70 ? 2 : 0;
  }
  // The bytes from..to of the file. What Head has read already is not read again
  async function bytes(h, read, from, to) {
    if (from < 0 || to > h.fileLen) throw Cut(); if (to <= h.N) return h.B.subarray(from, to); if (h.deflated) throw Cut(); let b; try { b = await read(from, to); } catch (e) { throw e instanceof RangeError ? named(e) : new Error(e && e.name === 'NotFoundError' ? 'The file is gone' : 'The file cannot be read'); } if (b.length < to - from) throw Cut(); return b.length === to - from ? b : b.subarray(0, to - from);
  }
  async function open(h, read) {
    if (h.kind === E.Kind.Ok && !has(h)) throw Object.assign(new Error('The file has no image'), { none: true }); if (await h.checkEnd(read) !== E.Kind.Ok) throw fault(h.why, false); return guardAsync(() => begin(h, read));
  }
  async function guardAsync(f) { try { return await f(); } catch (e) { throw named(e); } }
  async function begin(h, read) {
    const ts = h.ts, H = num(h, 0x00280010, 0), W = num(h, 0x00280011, 0), N = num(h, 0x00280002, 1), alloc = num(h, 0x00280100, 0), bits = num(h, 0x00280101, alloc), high = num(h, 0x00280102, bits - 1), s = { h, B: h.B, W, H, N, alloc, bits, shift: 0, frames: frames(h), signed: num(h, 0x00280103, 0) === 1, planar: num(h, 0x00280006, 0) === 1, one: false, isPal: false, half: false, photo: h.str(0x00280004).toUpperCase(), packed: false, kind: 0, size: 0, parts: null, per: [], shared: null, map: null, making: null, pal: null, pad: null };
    if (W < 1 || H < 1) throw Bad('the size is not valid'); if (W * H * N > 1 << 29) throw No('The image is too large'); if (!s.photo) s.photo = N === 3 ? 'RGB' : 'MONOCHROME2'; const photo = s.photo;
    const grey = photo === 'MONOCHROME1' || photo === 'MONOCHROME2', odd = () => No('The colours are stored in a way that is not supported (' + photo + ')'); s.one = photo === 'MONOCHROME1'; s.isPal = photo === 'PALETTE COLOR'; s.half = photo === 'YBR_FULL_422'; if (!grey && !s.isPal && !s.half && !['RGB', 'YBR_FULL', 'YBR_RCT', 'YBR_ICT'].includes(photo)) throw odd(); if (N !== (grey || s.isPal ? 1 : 3)) throw Bad('the number of colours does not match ' + photo);
    if (alloc !== 8 && alloc !== 16) throw No('Images with ' + alloc + ' bits per value are not supported'); if (bits < 1 || bits > alloc || high < bits - 1 || high >= alloc) throw Bad('the number of bits is not valid'); s.shift = high - bits + 1; if (N === 3 && (s.signed || bits < 8)) throw No('Colours with a sign or fewer than 8 bits are not supported');
    s.packed = h.pixelLen === UNKNOWN; const native = NATIVE.has(ts); if (!native && ts.startsWith('1.2.840.10008.1.2.4.1') && ts.length === 23) throw No('The film is already video (MPEG) and is not converted');
    if (s.packed) { s.kind = coderOf(ts); if (native || s.kind === 0) throw No('The compression is not supported (' + ts + ')'); if (s.shift !== 0) throw No('This order of the bits is not supported in compressed images'); await index(s, read); }
    else {
      if (!native && coderOf(ts) !== 0) throw Bad('the file says that the image is compressed, but it is not'); if (!native) throw No('The format is not supported (' + ts + ')'); if (photo === 'YBR_RCT' || photo === 'YBR_ICT') throw Bad('the colours do not match the format'); if (s.half && (W & 1) === 1) throw Bad('the width does not match the colours');
      s.size = W * H * (s.half ? 2 : N) * (alloc / 8); if (s.half && alloc !== 8) throw odd(); const all = s.size * s.frames, extra = h.pixelLen - all; if (extra < 0) throw Cut(); if (extra > Math.max(Math.floor(s.size / 4), 4096)) throw Bad('there is more data than the picture needs'); if (h.pixelPos + all > h.fileLen) throw Cut();
    }
    let i = h.find(0x52009229); if (i >= 0) s.shared = firstOf(s, h.E[i]); i = h.find(0x52009230); if (i >= 0) { items(s, h.E[i].val, h.E[i].end, s.per, 0); if (s.per.length !== s.frames) s.per = []; } return s;
  }
  // Finds the parts of every frame
  async function index(s, read) {
    const { h, kind, frames } = s, all = [], u32 = (b, p) => (b[p] | b[p + 1] << 8 | b[p + 2] << 16 | b[p + 3] << 24) >>> 0; let p = h.pixelPos, bot = null, first = 0, near = null, nearAt = 0;
    const peek = async (at, n) => { if (!near || at < nearAt || at + n > nearAt + near.length) { if (at + n > h.fileLen) throw Cut(); near = null; near = await bytes(h, read, at, Math.min(at + 4096, h.fileLen)); nearAt = at; } return at - nearAt; };   // read ahead, because the next ones are often close
    while (true) {
      const a = near && p >= nearAt && p + 8 <= nearAt + near.length ? p - nearAt : await peek(p, 8), { tag, len: n } = E.base.item(near, a); if (tag === 0xFFFEE0DD) break; if (tag !== 0xFFFEE000 || n > 0x7FFFFFFF) throw Bad('a part is not valid'); if (p + 8 + n > h.fileLen) throw Cut();
      if (!bot) { if (n > 64 << 20) throw Bad('a part is not valid'); bot = await bytes(h, read, p + 8, p + 8 + n); first = p + 8 + n; } else all.push([p + 8, n, p - first]); p += 8 + n;
    }
    if (!all.length) throw Cut(); if (frames === 1) { if (kind === 1 && all.length > 1) throw Bad('a part is not valid'); s.parts = [all]; return; } if (all.length === frames) { s.parts = all.map(x => [x]); return; } if (all.length < frames) throw Bad('frames are missing'); if (kind === 1) throw Bad('the number of frames does not match');
    let start = null; const x = h.find(0x7FE00001); if (x >= 0 && h.E[x].len === 8 * frames) start = Array.from({ length: frames }, (_, i) => u32(h.B, h.E[x].val + 8 * i) + (u32(h.B, h.E[x].val + 8 * i + 4) | 0) * 0x100000000); else if (bot.length === 4 * frames) start = Array.from({ length: frames }, (_, i) => u32(bot, 4 * i));
    s.parts = Array.from({ length: frames }, () => []); let f = -1;
    for (const a of all) { let yes = false; if (start) yes = f + 1 < frames && a[2] === start[f + 1]; else if (a[1] >= 4) { const q = await peek(a[0], 4); yes = near[q] === 255 && (kind === 4 ? near[q + 1] === 0x4F && near[q + 2] === 255 && near[q + 3] === 0x51 : near[q + 1] === 0xD8 && near[q + 2] === 255); } if (yes) f++; if (f < 0 || f >= frames) throw Bad('the number of frames does not match'); s.parts[f].push(a); }
    if (f !== frames - 1) throw Bad('the number of frames does not match');
  }
  // The bytes of one frame as they are stored. Compressed: with zeros after them, so a marker that is cut off is never read from outside
  async function fetch1(s, read, i) {
    if (!s.packed) return bytes(s.h, read, s.h.pixelPos + s.size * i, s.h.pixelPos + s.size * (i + 1)); let n = 0, at = 0; for (const a of s.parts[i]) n += a[1]; if (n > 0x7FFFFFFF - 64) throw No('The image is too large'); let o; try { o = new Uint8Array(n + 64); } catch (e) { throw named(e); } for (const a of s.parts[i]) { o.set(await bytes(s.h, read, a[0], a[0] + a[1]), at); at += a[1]; } return o;
  }
  let work = frame();   // one for all files. It is only used between two reads
  // The points of one frame. raw: from fetch1
  function decode(s, raw) {
    const { W, H, N, alloc, h } = s, count = W * H * N, px = W * H; let f = work; f.raw = null;
    if (!s.packed) {
      f = { W, H, N, P: alloc, signed: false, color: 0, D: null, raw }; let r = raw; if (alloc === 8 && h.big && h.vrOf(h.find(0x7FE00010)) === 'OW') r = turned(r);
      if (s.half) { const d = f.D = new Uint8Array(3 * px); for (let k = 0, q = 0, o = 0; k < px; k += 2, q += 4, o += 6) { d[o] = r[q]; d[o + 3] = r[q + 1]; d[o + 1] = d[o + 4] = r[q + 2]; d[o + 2] = d[o + 5] = r[q + 3]; } return f; }
      if (alloc === 16) { if (h.big) r = turned(r); else if (r.byteOffset & 1) r = r.slice(); r = new Uint16Array(r.buffer, r.byteOffset, count); } if (N !== 3 || !s.planar) { f.D = r; return f; }
      const d = f.D = alloc === 8 ? new Uint8Array(count) : new Uint16Array(count); for (let k = 0, o = 0; k < px; k++, o += 3) { d[o] = r[k]; d[o + 1] = r[k + px]; d[o + 2] = r[k + 2 * px]; } return f;
    }
    const len = raw.length - 64; if (s.kind === 1) rle(raw, len, f, W, H, N, alloc / 8); else if (s.kind === 2) jpg(raw, len, f); else if (s.kind === 3) jls(raw, len, f); else j2k(raw, len, f);
    if (f.W !== W || f.H !== H || f.N !== N) throw Bad('the size is ' + f.W + ' x ' + f.H + ' and not ' + W + ' x ' + H); if (f.P > alloc) throw Bad('the number of bits does not match'); if (f.signed && !s.signed || s.signed && !f.signed && f.P !== s.bits && f.P !== alloc) throw Bad('the sign of the values does not match');
    if (!s.signed && f.P > s.bits) { let most = 0; const d = f.D; for (let k = 0; k < count; k++) most |= d[k]; if (most >> s.bits !== 0) throw Bad('the values are larger than the file says'); }
    if (N === 3) { if (f.color === 0 && (s.photo === 'YBR_RCT' || s.photo === 'YBR_ICT')) throw Bad('the colours do not match the format'); if (f.P !== s.bits) { if (f.P < 8) throw No('Colours with fewer than 8 bits are not supported'); s.bits = f.P; } } f.raw = raw; return f;
  }
  const turned = r => { const o = new Uint8Array(r.length); let k = 0; for (; k + 1 < r.length; k += 2) { o[k] = r[k + 1]; o[k + 1] = r[k]; } if (k < r.length) o[k] = r[k]; return o; };

  // ---- tags inside sequences. An item is [from, to]
  const TAGS = 'the tags are not valid', WIDE = 'OB OD OF OL OV OW SQ SV UC UN UR UT UV', tagAt = (h, p) => (h.u16(p) << 16 | h.u16(p + 2)) >>> 0;
  // Reads tags from p. Stops at end, or at the mark that ends an item. Gives the place after them
  function walk(s, p, end, o, depth) {
    const h = s.h; if (depth > 20) throw Bad(TAGS); while (p < end) {
      if (p + 8 > end) throw Bad(TAGS); const e = { tag: tagAt(h, p), len: 0, val: 0, end: 0 }; if (e.tag === 0xFFFEE00D) return p + 8;
      if (h.explicit) { if (WIDE.includes(String.fromCharCode(h.B[p + 4], h.B[p + 5]))) { if (p + 12 > end) throw Bad(TAGS); e.len = h.u32(p + 8); e.val = p + 12; } else { e.len = h.u16(p + 6); e.val = p + 8; } } else { e.len = h.u32(p + 4); e.val = p + 8; }
      if (e.len === UNKNOWN) e.end = items(s, e.val, end, null, depth + 1); else { if (e.val + e.len > end) throw Bad(TAGS); e.end = e.val + e.len; } if (o) o.push(e); p = e.end;
    } return p;
  }
  // The places of the items of a sequence
  function items(s, p, end, o, depth) {
    while (p < end) { if (p + 8 > end) throw Bad(TAGS); const tag = tagAt(s.h, p), n = s.h.u32(p + 4); p += 8; if (tag === 0xFFFEE0DD) return p; if (tag !== 0xFFFEE000) throw Bad(TAGS); const from = p; if (n === UNKNOWN) { p = walk(s, p, end, null, depth); if (o) o.push([from, p - 8]); } else { if (p + n > end) throw Bad(TAGS); p += n; if (o) o.push([from, p]); } } return p;
  }
  const firstOf = (s, e) => { const l = []; items(s, e.val, e.end, l, 0); return l[0] || null; }, inside = (s, item, tag) => { if (!item) return null; const l = []; walk(s, item[0], item[1], l, 0); return l.find(x => x.tag === tag) || null; };
  // The first item of a sequence: of this frame, of all frames, or of the file itself
  function seq(s, frame, group, tag) {
    for (const from of [frame < s.per.length ? s.per[frame] : null, s.shared]) { const a = inside(s, from, group); if (a) { if (!tag) return firstOf(s, a); const b = inside(s, firstOf(s, a), tag); if (b) return firstOf(s, b); } } const i = tag ? s.h.find(tag) : -1; return i < 0 ? null : firstOf(s, s.h.E[i]);
  }
  function text(s, frame, group, tag) { const q = seq(s, frame, group, 0), e = q && inside(s, q, tag); return e ? trim(ascii(s.h.B, e.val, e.end)) : s.h.str(tag); }

  // ---- brightness and contrast
  function table(s, item, signed) {
    const h = s.h, d = inside(s, item, 0x00283002), v = d && inside(s, item, 0x00283006); if (!v || d.end - d.val < 6) return null; const l = { count: h.u16(d.val) || 65536, first: h.u16(d.val + 2), bits: h.u16(d.val + 4), v: null }, n = v.end - v.val; if (signed) l.first = l.first << 16 >> 16; if (l.bits < 1 || l.bits > 16) throw Bad('a table is not valid'); l.v = new Uint16Array(l.count);
    if (n >= 2 * l.count) for (let i = 0; i < l.count; i++) l.v[i] = h.u16(v.val + 2 * i); else if (n >= l.count && l.bits <= 8) for (let i = 0; i < l.count; i++) l.v[i] = h.B[v.val + (h.big ? i ^ 1 : i)]; else throw Bad('a table is cut off'); return l;
  }
  const lookUp = (l, x) => { const i = Math.floor(x) - l.first; return l.v[i < 0 ? 0 : i >= l.count ? l.count - 1 : i]; }, valueOf = (s, i) => s.signed && (i >> s.bits - 1 & 1) === 1 ? i - (1 << s.bits) : i;
  // [lowest, highest] of the values that are padding, or false
  function padding(s) { if (s.pad !== null) return s.pad; const h = s.h, mask = (1 << s.bits) - 1; let i = h.find(0x00280120); if (i < 0 || h.E[i].len < 2) return s.pad = false; const a = valueOf(s, h.u16(h.E[i].val) & mask); s.pad = [a, a]; i = h.find(0x00280121); if (i >= 0 && h.E[i].len >= 2) { const b = valueOf(s, h.u16(h.E[i].val) & mask); s.pad = [Math.min(a, b), Math.max(a, b)]; } return s.pad; }
  function count(s, f, hist) { const d = f.D, mask = (1 << s.bits) - 1, n = s.W * s.H, q = s.shift; for (let i = 0; i < n; i++) hist[d[i] >> q & mask]++; }
  // The table from stored values to grey for one frame, in two steps. The first says in more which other frames must be counted before the second
  function measure(s, frame, f) {
    const size = 1 << s.bits, pad = padding(s), h = s.h, isPad = new Uint8Array(size); if (pad) for (let i = 0; i < size; i++) { const v = valueOf(s, i); if (v >= pad[0] && v <= pad[1]) isPad[i] = 1; }
    const slope = dbl(text(s, frame, 0x00289145, 0x00281053), 0) || 1, cut = dbl(text(s, frame, 0x00289145, 0x00281052), 0) || 0; let it = seq(s, frame, 0x00289145, 0x00283000); if (!it) { const k = h.find(0x00283000); if (k >= 0) it = firstOf(s, h.E[k]); } const mod = it ? table(s, it, s.signed) : null, m = new Float64Array(size); for (let i = 0; i < size; i++) { const v = valueOf(s, i); m[i] = mod ? lookUp(mod, v) : v * slope + cut; }
    const hist = new Int32Array(size); count(s, f, hist); let lo = Number.MAX_VALUE, hi = -Number.MAX_VALUE, all = 0; for (let i = 0; i < size; i++) if (hist[i] > 0 && !isPad[i]) { all += hist[i]; lo = Math.min(lo, m[i]); hi = Math.max(hi, m[i]); }
    let vi = seq(s, frame, 0x00289132, 0x00283010); const k = h.find(0x00283010); if (!vi && k >= 0) vi = firstOf(s, h.E[k]); const voi = vi ? table(s, vi, !mod && (s.signed || cut < 0 || slope < 0)) : null, c = dbl(text(s, frame, 0x00289132, 0x00281050), 0), w = dbl(text(s, frame, 0x00289132, 0x00281051), 0), how = text(s, frame, 0x00289132, 0x00281056).toUpperCase(); let win = !isNaN(c) && !isNaN(w);
    if (win && (how === 'LINEAR_EXACT' || how === 'SIGMOID' ? w <= 0 : w < 1)) win = false; if (win && all > 0 && how !== 'SIGMOID' && (c + w / 2 < lo || c - w / 2 > hi)) win = false;   // the picture would be only black or only white
    const plain = !voi && !win && s.bits === 8 && !s.signed && !mod && all > 0, more = [], own = !voi && !win && !plain && all > 0;
    // In a film some frames from all of it are used, so the brightness does not change
    if (own && s.frames > 1 && !s.per.length) for (let k = 1; k < 5; k++) { const z = Math.floor((s.frames - 1) * k / 4); if (z !== frame) more.push(z); }
    return { size, isPad, m, hist, lo, hi, all, voi, win, plain, own, how, c, w, more };
  }
  function toGrey(s, t) {
    const { size, isPad, m, hist, voi, win, plain, how, c, w } = t; let { lo, hi, all } = t; if (t.own) {
      // Computed: nearly all values fit, and a few extreme ones do not count
      if (t.more.length) { all = 0; for (let i = 0; i < size; i++) if (!isPad[i]) all += hist[i]; } const o = []; for (let i = 0; i < size; i++) if (hist[i] > 0 && !isPad[i]) o.push(i); o.sort((a, b) => m[a] - m[b]); const skip = Math.floor(all / 1000), z = o.length - 1; let sum = 0; lo = m[o[0]]; hi = m[o[z]];
      for (let i = 0; i <= z; i++) { sum += hist[o[i]]; if (sum > skip) { lo = m[o[i]]; break; } } sum = 0; for (let i = z; i >= 0; i--) { sum += hist[o[i]]; if (sum > skip) { hi = m[o[i]]; break; } } if (hi <= lo) { lo = m[o[0]]; hi = m[o[z]]; } if (hi <= lo) hi = lo + 1;
    }
    const map = new Uint8Array(size), top = voi ? Math.max(1, (1 << voi.bits) - 1) : 0; for (let i = 0; i < size; i++) {
      if (isPad[i]) continue; const x = m[i]; let y; if (plain) y = valueOf(s, i); else { if (voi) y = lookUp(voi, x) / top; else if (win) { if (how === 'SIGMOID') y = 1 / (1 + Math.exp(-4 * (x - c) / w)); else if (how === 'LINEAR_EXACT') y = (x - c) / w + 0.5; else y = w <= 1 ? x <= c - 0.5 ? 0 : 1 : (x - (c - 0.5)) / (w - 1) + 0.5; } else y = (x - lo) / (hi - lo); y *= 255; }
      const g = y <= 0 ? 0 : y >= 255 ? 255 : y + 0.5 | 0; map[i] = s.one ? 255 - g : g;
    } return map;
  }
  function palette(s) {
    const h = s.h; return [0, 1, 2].map(c => {
      if (h.find(0x00281221 + c) >= 0) throw No('The colours are stored in a way that is not supported (segmented palette)'); const d = h.find(0x00281101 + c), v = h.find(0x00281201 + c); if (d < 0 || v < 0 || h.E[d].len < 6) throw Bad('the palette is missing'); const p = h.E[d].val, n = h.u16(p) || 65536, bits = h.u16(p + 4), a = h.E[v].val, l = h.E[v].len, from = s.signed ? h.u16(p + 2) << 16 >> 16 : h.u16(p + 2), wide = l >= 2 * n; if (!wide && l < n || bits !== 8 && bits !== 16) throw Bad('the palette is cut off');
      let shift = 0; if (wide) { let most = 0; for (let i = 0; i < n; i++) most |= h.u16(a + 2 * i); shift = bits === 8 && most < 256 ? 0 : 8; } const t = new Uint8Array(1 << s.bits); for (let i = 0; i < t.length; i++) { const k = Math.max(0, Math.min(n - 1, valueOf(s, i) - from)); t[i] = wide ? h.u16(a + 2 * k) >> shift : h.B[a + (h.big ? k ^ 1 : k)]; } return t;
    });
  }

  // ---- to the screen
  function paintGrey(d, b, map, q, mask) { const n = b.length; if (q === 0) for (let k = 0; k < n; k++) b[k] = map[d[k] & mask]; else for (let k = 0; k < n; k++) b[k] = map[d[k] >> q & mask]; }
  // The file reads its frame, and then the points are made without a pause
  async function show(s, read, i) {
    const raw = await fetch1(s, read, i), n = s.W * s.H; if (s.N === 1 && !s.isPal && !s.per.length && !s.map) {
      // The brightness comes from the first frame, whichever is shown first, so a film looks the same as in the Windows program
      if (!s.making) s.making = (async () => { const r = i === 0 ? raw : await fetch1(s, read, 0), t = guard(() => measure(s, 0, decode(s, r))); for (const z of t.more) { const x = await fetch1(s, read, z); guard(() => count(s, decode(s, x), t.hist)); } s.map = guard(() => toGrey(s, t)); })().finally(() => { s.making = null; }); await s.making;
    }
    return guard(() => {
      const f = s.packed && work.raw === raw ? work : decode(s, raw), d = f.D, q = s.shift; work.raw = null; if (work.D.length > 16 << 20) work = frame();   // large buffers are not kept
      if (s.isPal) { if (!s.pal) s.pal = palette(s); const [x, y, z] = s.pal, b = new Uint8Array(3 * n), mask = (1 << s.bits) - 1; for (let k = 0, o = 0; k < n; k++, o += 3) { const v = d[k] >> q & mask; b[o] = x[v]; b[o + 1] = y[v]; b[o + 2] = z[v]; } return b; }
      if (s.N === 1) { const map = s.per.length ? toGrey(s, measure(s, i, f)) : s.map, b = new Uint8Array(n); paintGrey(d, b, map, q, (1 << s.bits) - 1); return b; }
      const b = new Uint8Array(3 * n), e = s.bits - 8 + q; if (f.color ? f.color === 2 : s.photo === 'RGB') { if (e === 0 && d instanceof Uint8Array) b.set(d.subarray(0, 3 * n)); else for (let k = 0; k < 3 * n; k++) b[k] = d[k] >> e; return b; }
      for (let k = 0; k < 3 * n; k += 3) { const u = (d[k + 1] >> e & 255) - 128, v = (d[k + 2] >> e & 255) - 128, g = ((d[k] >> e & 255) << 16) + 32768, r = g + 91881 * v >> 16, m = g - 22554 * u - 46802 * v >> 16, l = g + 116130 * u >> 16; b[k] = r < 0 ? 0 : r > 255 ? 255 : r; b[k + 1] = m < 0 ? 0 : m > 255 ? 255 : m; b[k + 2] = l < 0 ? 0 : l > 255 ? 255 : l; } return b;
    });
  }
  // How many times higher than wide a point is
  function tall(s) { const h = s.h; let v = h.str(0x00280034), a = dbl(v, 0), b = dbl(v, 1); if (!(a > 0 && b > 0)) { v = text(s, 0, 0x00289110, 0x00280030) || h.str(0x00181164) || h.str(0x00182010); a = dbl(v, 0); b = dbl(v, 1); if (!(a > 0 && b > 0)) return 1; } const r = a / b; return Math.abs(r - 1) < 0.005 || r > 20 || r < 0.05 ? 1 : r; }
  // Frames per second
  function rate(h) { const fit = v => Math.max(0.5, Math.min(120, v)); let v = dbl(h.str(0x00082144), 0); if (v > 0) return fit(v); v = dbl(h.str(0x00181063), 0); if (v > 0) return fit(1000 / v); v = dbl(h.str(0x00180040), 0); if (v > 0) return fit(v); let sum = 0, n = 0; for (const x of h.str(0x00181065).split('\\')) { v = dbl(x, 0); if (v > 0) { sum += v; n++; } } return n > 0 && sum > 0 ? fit(1000 * n / sum) : 15; }

  // ---- makes a picture smaller or larger. Every point of the old picture counts when it gets smaller
  const even = v => { const f = Math.floor(v), d = v - f; return d < 0.5 ? f : d > 0.5 ? f + 1 : f % 2 === 0 ? f : f + 1; };   // C# rounds a half to the even number
  function fit(w, h, high, max) { const a = high < 1 ? w / high : w, b = high > 1 ? h * high : h; let k = max > 0 ? Math.min(1, max / Math.max(a, b)) : Math.min(1, 30000 / Math.max(a, b)); if (max === 0 && high === 1) k = 1; return [Math.max(1, even(a * k)), Math.max(1, even(b * k))]; }
  // For every new place: the first old place, and its weights in w from off[i] to off[i + 1]
  function weigh(from, to) {
    const at = new Int32Array(to), off = new Int32Array(to + 1), w = [], s = from / to; for (let i = 0; i < to; i++) {
      if (s > 1) { const a = i * s, b = Math.min(from, a + s), x = Math.trunc(a), n = Math.max(1, Math.min(from, Math.ceil(b - 1e-9)) - x); for (let k = 0; k < n; k++) w.push((Math.min(b, x + k + 1) - Math.max(a, x + k)) / (b - a)); at[i] = x; }
      else { const c = (i + 0.5) * s - 0.5; let x = Math.floor(c), p = c - x; if (x < 0) { x = 0; p = 0; } if (x >= from - 1) { at[i] = from - 1; w.push(1); } else { at[i] = x; w.push(1 - p, p); } } off[i + 1] = w.length;
    } return { at, off, w: Float32Array.from(w) };
  }
  function scaleRow(d, b, l, x, c, nw) { const { at, off, w } = x; for (let i = 0; i < nw; i++) { const a = b + at[i] * c, f = off[i], e = off[i + 1]; for (let j = 0; j < c; j++) { let v = fr(0); for (let k = f, q = a + j; k < e; k++, q += c) v = fr(v + fr(w[k] * d[q])); l[i * c + j] = v; } } }
  function addRow(sum, l, g) { for (let x = 0; x < sum.length; x++) sum[x] = fr(sum[x] + fr(g * l[x])); }
  function scale(d, w, h, c, nw, nh) {
    if (nw === w && nh === h) return d; const o = new Uint8Array(nw * nh * c), X = weigh(w, nw), Y = weigh(h, nh), row = nw * c, have = new Map(), free = [], sum = new Float32Array(row); let done = 0;
    for (let y = 0; y < nh; y++) {
      sum.fill(0); for (; done < Y.at[y]; done++) { const z = have.get(done); if (z) { have.delete(done); free.push(z); } }
      for (let k = Y.off[y]; k < Y.off[y + 1]; k++) { const sy = Y.at[y] + k - Y.off[y]; let l = have.get(sy); if (!l) { l = free.pop() || new Float32Array(row); scaleRow(d, sy * w * c, l, X, c, nw); have.set(sy, l); } addRow(sum, l, Y.w[k]); }
      for (let x = 0, q = y * row; x < row; x++) o[q + x] = fr(sum[x] + 0.5);
    } return o;
  }

  // ---- what the page uses
  const known = new WeakMap();   // what is known about a file that is open, so the frames of a film are fast
  async function about(h, read) { if (h.kind !== E.Kind.Ok) throw fault(h.why, false); let s = known.get(h); if (s && s.B === h.B) return s.p; s = { B: h.B, p: open(h, read) }; known.set(h, s); s.p.catch(() => { if (known.get(h) === s) known.delete(h); }); return s.p; }
  // One frame as a screen shows it. max: the longest side, 0 = as the original. size: [width, height] instead, for films
  E.picture = async (h, read, { frame: i = 0, max = 0, size = null } = {}) => {
    const s = await about(h, read); if (!(i >= 0 && i < s.frames)) throw new Error('The file has no image with the number ' + (i + 1)); const [w, k] = size || guard(() => fit(s.W, s.H, tall(s), max)), gray = s.N === 1 && !s.isPal, b = await show(s, read, Math.trunc(i)); return { width: w, height: k, gray, data: guard(() => scale(b, s.W, s.H, gray ? 1 : 3, w, k)), frames: s.frames, note: '' };
  };
  E.pictureSize = async (h, read, max = 0) => { const s = await about(h, read); return guard(() => fit(s.W, s.H, tall(s), max)); };
  E.hasPicture = has; E.frames = frames; E.frameRate = rate;
  // A tag as people write it
  const nice = (v, vr) => { v = v.replace(/[\r\n]/g, ' ').replace(/\0/g, ''); if (vr === 'PN') { v = v.split('=').find(s => s.replace(/[\^ ]/g, '')) || ''; v = v.split('^').map(s => s.trim()).filter(s => s).join(' '); } else if (vr === 'DA' && /^\p{Nd}{8}$/u.test(v)) v = v.slice(0, 4) + '-' + v.slice(4, 6) + '-' + v.slice(6); else if (vr === 'TM' && /^\p{Nd}{4}/u.test(v)) v = v.slice(0, 2) + ':' + v.slice(2, 4); return v.trim(); };
  E.pictureText = (h, tag) => { const i = h.find(tag); return i < 0 ? '' : nice(h.at(i), h.vrOf(i)); };
  // The path of the new picture, with its ending. rel: the path of the DICOM file in the chosen folder. layout: tree (folders as the DICOM files), patient (one folder per patient) or one (a single folder). ids: the images are anonymised, so no name of a file or folder is used, only the IDs of the study and the image
  // frame: which one, when every frame becomes a picture of its own. ending: jpg, png or mp4
  E.pictureName = (h, rel, { layout = 'tree', ids = false, frame = 0, ending = 'jpg' } = {}) => {
    const { safe } = E; rel = rel.replace(/\//g, '\\'); if (ids) rel = (layout === 'tree' ? safe(h.str(0x0020000D) || 'Study') + '\\' : '') + safe(h.str(0x00080018) || 'Image'); const i = rel.lastIndexOf('\\'), dir = i < 0 ? '' : rel.slice(0, i); let name = rel.slice(i + 1), p; const m = /^[\s\S]+(?=\.(dcm|dicom|ima)$)/i.exec(name); if (m) name = m[0];
    if (layout === 'tree') p = (dir ? dir + '\\' : '') + safe(name, 200); else { p = safe((dir ? dir.replace(/\\/g, ' - ') + ' - ' : '') + name, 180); if (layout !== 'one') p = (safe((E.pictureText(h, 0x00100010) + ' ' + E.pictureText(h, 0x00100020)).trim()) || 'Unknown patient') + '\\' + p; }
    const n = frames(h); return p.replace(/\\/g, '/') + (n > 1 && ending !== 'mp4' ? ' frame ' + String(frame + 1).padStart(Math.max(4, String(n).length), '0') : '') + '.' + ending;
  };
  // Lossless. Every line is stored as the difference from the point before or above, or as it is, whichever is smallest
  E.png = async p => {
    const c = p.gray ? 1 : 3, row = p.width * c, d = p.data, o = new Uint8Array((row + 1) * p.height); for (let y = 0, q = 0; y < p.height; y++, q += row + 1) {
      const a = y * row, u = a - row; let s0 = 0, s1 = 0, s2 = 0; for (let x = 0; x < row; x++) { const v = d[a + x], l = v - (x < c ? 0 : d[a + x - c]) << 24 >> 24, t = v - (y ? d[u + x] : 0) << 24 >> 24; s0 += v < 128 ? v : 256 - v; s1 += l < 0 ? -l : l; s2 += t < 0 ? -t : t; }
      const how = s2 <= s1 && s2 <= s0 ? 2 : s1 <= s0 ? 1 : 0; o[q] = how; for (let x = 0; x < row; x++) o[q + 1 + x] = d[a + x] - (how === 1 ? x < c ? 0 : d[a + x - c] : how === 2 && y ? d[u + x] : 0);
    }
    const part = (type, b) => { const x = new Uint8Array(12), v = new DataView(x.buffer); v.setUint32(0, b.length); for (let i = 0; i < 4; i++) x[4 + i] = type.charCodeAt(i); v.setUint32(8, E.crc(b, E.crc(x.subarray(4, 8)))); return [x.slice(0, 8), b, x.slice(8)]; }, ihdr = new Uint8Array(13), v = new DataView(ihdr.buffer); v.setUint32(0, p.width); v.setUint32(4, p.height); ihdr[8] = 8; ihdr[9] = p.gray ? 0 : 2;
    return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), ...part('IHDR', ihdr), ...part('IDAT', await flow(o, new CompressionStream('deflate'))), ...part('IEND', new Uint8Array(0))], { type: 'image/png' });
  };
  // quality: 1 to 100. The browser writes the file
  E.jpg = async (p, quality = 90) => {
    if (p.width > 65500 || p.height > 65500) throw No('The image is too large for JPG'); const { width: w, height: h, data: d } = p, n = w * h, wrong = () => new Error('The browser could not write the picture'); let g, c, m; try { c = new OffscreenCanvas(w, h); g = c.getContext('2d', { alpha: false }); m = new ImageData(w, h); } catch { throw wrong(); } if (!g) throw wrong();
    const o = new Uint32Array(m.data.buffer); if (p.gray) for (let k = 0; k < n; k++) o[k] = 0xFF000000 | d[k] * 0x10101; else for (let k = 0, q = 0; k < n; k++, q += 3) o[k] = 0xFF000000 | d[q + 2] << 16 | d[q + 1] << 8 | d[q]; try { g.putImageData(m, 0, 0); const b = await c.convertToBlob({ type: 'image/jpeg', quality: quality / 100 }); if (b.type === 'image/jpeg' && b.size) return b; } catch { } throw wrong();
  };
  return E;
}
if (typeof module !== 'undefined') module.exports = DicomPixels;
