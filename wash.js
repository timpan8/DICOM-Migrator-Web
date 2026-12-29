'use strict';
// Anonymises: takes away or replaces everything that tells who the patient is, at every depth. A translation of Anon and Wash in the Windows program, with the same codes, rules and texts. In four cases more is taken away here: texts without a type, the first tags when they have the wrong type or are there twice, names in 0009,1001, and files with very many names. The list of what stays and why is in docs/anonymise.md of that program.
// Everything is inside one function, so the page can start its workers from the same code. E is what DicomEngine() gives, and the functions here are added to it
function DicomWash(E) {
  const { charset, ascii, trim, vr2, LONG, UNKNOWN } = E.base, FRONT = 'ANON-', METHOD = 'Names and IDs replaced. UIDs, dates and text in the image kept', ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const ALL = ['name', 'owner', 'id', 'birth', 'vet', 'acc', 'note', 'private', 'desc', 'clinic'];

  // ---- codes. The browser's own checksums cannot be waited for here, so SHA-256 is written out
  const K = new Uint32Array(('428a2f98 71374491 b5c0fbcf e9b5dba5 3956c25b 59f111f1 923f82a4 ab1c5ed5 d807aa98 12835b01 243185be 550c7dc3 72be5d74 80deb1fe 9bdc06a7 c19bf174 e49b69c1 efbe4786 0fc19dc6 240ca1cc 2de92c6f 4a7484aa 5cb0a9dc 76f988da 983e5152 a831c66d b00327c8 bf597fc7 c6e00bf3 d5a79147 06ca6351 14292967 ' +
    '27b70a85 2e1b2138 4d2c6dfc 53380d13 650a7354 766a0abb 81c2c92e 92722c85 a2bfe8a1 a81a664b c24b8b70 c76c51a3 d192e819 d6990624 f40e3585 106aa070 19a4c116 1e376c08 2748774c 34b0bcb5 391c0cb3 4ed8aa4a 5b9cca4f 682e6ff3 748f82ee 78a5636f 84c87814 8cc70208 90befffa a4506ceb bef9a3f7 c67178f2').split(' ').map(x => parseInt(x, 16)));
  const M = new Int32Array(64), START = Int32Array.of(0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19);
  function block(s, d, p) {
    for (let i = 0; i < 16; i++, p += 4) M[i] = d[p] << 24 | d[p + 1] << 16 | d[p + 2] << 8 | d[p + 3];
    for (let i = 16; i < 64; i++) { const x = M[i - 15], y = M[i - 2]; M[i] = M[i - 16] + M[i - 7] + ((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ x >>> 3) + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ y >>> 10) | 0; }
    let [a, b, c, e, f, g, h, k] = s;
    for (let i = 0; i < 64; i++) { const x = k + ((f >>> 6 | f << 26) ^ (f >>> 11 | f << 21) ^ (f >>> 25 | f << 7)) + (f & g ^ ~f & h) + K[i] + M[i] | 0, y = ((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b ^ a & c ^ b & c) | 0; k = h; h = g; g = f; f = e + x | 0; e = c; c = b; b = a; a = x + y | 0; }
    s[0] += a; s[1] += b; s[2] += c; s[3] += e; s[4] += f; s[5] += g; s[6] += h; s[7] += k;
  }
  // The rest of a text whose first 64 bytes are in s already
  function finish(s, d) { const n = d.length, x = new Uint8Array(n + 72 & ~63), v = new DataView(x.buffer), o = new Uint8Array(32); x.set(d); x[n] = 128; v.setUint32(x.length - 4, (n + 64) * 8); for (let p = 0; p < x.length; p += 64) block(s, x, p); for (let i = 0; i < 32; i++) o[i] = s[i >> 2] >>> 24 - (i & 3) * 8; return o; }
  const utf = new TextEncoder(); let macOf = null, inner, outer;
  function sum(secret, s) {
    if (macOf !== secret) {
      if (!/^[0-9a-fA-F]*$/.test(secret)) throw new Error('The secret of the codes is damaged'); let k = new Uint8Array(secret.length >> 1); for (let i = 0; i < k.length; i++) k[i] = parseInt(secret.substr(i * 2, 2), 16); if (k.length > 64) throw new Error('The secret of the codes is damaged');
      const a = new Uint8Array(64).fill(0x36), b = new Uint8Array(64).fill(0x5C); k.forEach((x, i) => { a[i] ^= x; b[i] ^= x; }); inner = START.slice(); block(inner, a, 0); outer = START.slice(); block(outer, b, 0); macOf = secret;
    }
    return finish(outer.slice(), finish(inner.slice(), utf.encode(s)));
  }
  const end = (secret, code) => ABC[sum(secret, 'end|' + code)[0] & 31];
  // 50 bits, and one sign that shows that the code was made here. 16 signs in all, the most that fits in an accession number
  function make(secret, s) { const h = sum(secret, s); let o = ''; for (let i = 0; i < 10; i++) { const p = i * 5; o += ABC[(h[p >> 3] | h[(p >> 3) + 1] << 8) >> (p & 7) & 31]; } return o + end(secret, o); }
  // A code is never coded again
  const is = (r, v) => { const f = r.value.length; return v.length === f + 11 && v.startsWith(r.value) && v[f + 10] === end(r.find, v.substr(f, 10)); };
  function recode(r, v, at) {
    if (r.how === 'year') return /^[0-9]{4}/.test(v) ? v.slice(0, 4) + '0101' : '';
    if (r.tag !== 0x00100010 && r.tag !== 0x00100020) return !v.length || is(r, v) ? v : r.value + make(r.find, r.tag.toString(16).padStart(8, '0') + '|' + v);
    const id = at(0x00100020) || ''; if (id) return is(r, id) ? id : r.value + make(r.find, 'p|' + id);
    const n = at(0x00100010) || ''; if (is(r, n)) return n; const o = at(0x00102297) || '', b = at(0x00100030) || ''; return r.value + make(r.find, n || b ? 'n|' + n + '|' + o + '|' + b : 's|' + (at(0x0020000D) || ''));   // without an ID the name, the owner and the birth date tell the patients apart
  }
  const picked = kinds => ALL.filter(x => kinds.includes(x)).join(','), one = (tag, how, find, value) => ({ tag, how, find, value, anon: true });
  // What the copies have in 0012,0063: the method and a mark that only this secret and these choices give. The number in it is changed when more is cleaned than before
  const anonMark = (kinds, secret) => METHOD + '\\' + make(secret, '2|' + picked(kinds));
  // The name before the ID: both codes come from the ID as it is now. The birth date after them, because it is used when there is no ID
  function anonRules(kinds, secret) {
    const l = [], has = x => kinds.includes(x); if (has('name')) l.push(one(0x00100010, 'code', secret, FRONT)); if (has('id')) l.push(one(0x00100020, 'code', secret, FRONT)); if (has('birth')) l.push(one(0x00100030, 'year', '', ''));
    if (has('acc')) l.push(one(0x00080050, 'code', secret, FRONT), one(0x00200010, 'empty', '', '')); if (has('vet')) l.push(one(0x00080090, 'empty', '', '')); l.push(one(0, 'strip', '', picked(kinds)), one(0x00120063, 'set', '', anonMark(kinds, secret))); return l;
  }
  const newSecret = () => [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');

  // ---- what every tag is. Each choice is one bit. keep = known and harmless, other = always taken away, '' = not on any list
  const BIT = new Map([...ALL, 'keep', 'other', ''].map((x, i) => [x, 1 << i])), bit = x => BIT.get(x), PRIVATE = bit('private'), KEEP = bit('keep'), OTHER = bit('other'), NONE = bit(''), CLINIC = bit('clinic'), BITS = (1 << BIT.size) - 1, PEOPLE = bit('name') | bit('owner') | bit('vet'), QUIET = bit('note') | bit('desc') | PRIVATE | KEEP;
  const KIND = 1 << 16, TOP = 1 << 17, PERSON = 1 << 18, PLAIN = 1 << 19, CODE = 1 << 20, INFO = new Map(), each = (s, add) => { for (const p of s.split('|')) { const [k, ...l] = p.split(' '); for (const x of l) { const t = parseInt(x, 16); INFO.set(t, add(k, INFO.get(t) || 0)); } } };
  each('name 00101001 00101005 00101060|owner 00102297 00102298 00102299 00101040 00102150 00102152 00102154 00102155 001021F0 00101080 00101081|' +
    'id 00101000 00101002 00100021 00100022 00100024 00100026 00101090 00100050 00100101 00100102 00102293 00102294 00102295 00101100|birth 00100032 00100033 00100034 00100035|' +
    'vet 00080092 00080094 00080096 0008009C 0008009D 00081048 00081049 00081050 00081052 00081060 00081062 00081070 00081072 00321032 00321031 00321033 00400006 0040000B 00401010 00401011 00402008|' +
    'acc 00401001 00400253 00402016 00402017 00400009 00080051|note 00104000 001021B0 00102000 00102110 00084000 00184000 00204000 00209158 00284000 00324000 00400280 00401400 00402400 00400310 00081080 00081084|' +
    'desc 00081030 0008103E 0008103F 00082111 00181030 00181400 0018A003 00321060 00400254 00400007 00180010 00180034|clinic 00080080 00080081 00080082 00081010 00081040 00081041 00181000 00181002 00181004 00181005 00181008 00181010 0018700A|' +
    'keep 00100040 00101010 00101020 00101021 00101022 00101030 00102201 00102202 00102203 00102210 00102292 00120062 00120063 00082218 00082220 00082228 00082229 00080005 00080008 00080016 00080018 0020000D 0020000E 00400302 00400306 00400312 00400314 00400316 00400318 00408302|' +
    'other 00080014 00080054 00080055 00080006 00081032 00081110 00081111 00081115 00081120 00081125 00081130 00081140 00081145 00081199 00081250 00082112 0018A001 0018700C 00091001', k => bit(k) | KIND);
  // Names in the standard. A file without types (implicit) does not say that they are names
  each('pn 00700084 300E0008 40080102 4008010A 4008010C 40080114 0040A075 0040A123 00404037', () => OTHER | KIND | PERSON);
  // These have rules of their own at the top. Inside a sequence they are taken away
  each('name 00100010|id 00100020|birth 00100030|vet 00080090|acc 00080050 00200010', k => bit(k) | TOP);
  // Texts that the standard has for the machine and the method, not for people
  each('x 00080070 00081090 00080042 00080100 00080102 00080103 00080104 00080119 00080120 00080201 00180024 00180031 00180033 00180085 00181016 00181018 00181019 0018101A 0018101B 00181020 00181022 00181023 00181040 00181160 00181180 00181210 00181250 00181251 00181260 00181261 00181401 00185010 00185020 00187008 00189005 00201040 00281055 00283002 00283003 00541103 00541105 00080005', (k, x) => x | PLAIN);
  // Codes. Only needed for files without types
  each('x 00080008 00080060 00080061 00080064 00080068 00080056 00080105 0008010F 00180015 00180020 00180021 00180022 00180023 00180025 00181120 00181140 00181300 00181301 00181302 00181312 00181315 00181500 00181508 00181600 00181700 00185100 00185101 00185104 00187004 00187005 00187030 00187050 00187060 00187062 00187064 00200020 00200060 00200062 00500004 00541000 00541001 00541002 00541004 00541006 00541100 00541102 00540202 20500020 00186031 00280051 00280A02 00280A04 00280301 00280302 00280303 00281040 00281056 00281090 00281350 00282110 00282114 00289108 00289205 ' +
    '00189004 00189008 00189009 00189010 00189011 00189012 00189014 00189015 00189016 00189017 00189018 00189020 00189021 00189022 00189024 00189025 00189026 00189027 00189028 00189029 00189032 00189033 00189034 00189036 00189037 00189043 00189044 00189048 00189051 00189054 00189059 00189060 00189061 00189062 00189064 00189065 00189067 00189070 00189075 00189077 00189078 00189080 00189081 00189085 00189094 00189100 00189101 00189147 00189170 00189171 00189172 00189174 00189179 00189180 00189183 00189199 00189200 00189296 00189302 00189315 00189316 00189323 00189360 ' +
    '00209071 00209072 00209153 00209155 00209250 00209251 00209254 00209255', (k, x) => x | PLAIN | CODE);
  const GONE = new Uint8Array(65536); for (const g of [0x10, 0x12, 0x32, 0x38, 0x40, 0x42, 0x70, 0x88, 0x100, 0x400, 0x4008, 0xFFFA]) GONE[g] = 1; GONE.fill(1, 0x5000, 0x5100); GONE.fill(1, 0x6000, 0x6100);
  // Without these the image is shown in another way or cannot be understood
  const vital = t => { const g = t >>> 16; return g === 0x5200 || g === 0x0028 || g === 0x0054 || g === 0x0048 || g === 0x0022 || t === 0x00186011 || t === 0x00209221 || t === 0x00209222; };
  // One of the choices
  function about(t, seq, deep) { const g = t >>> 16; if (g & 1) return PRIVATE; const x = INFO.get(t) || 0; if (x & KIND) return x & BITS; if (x & TOP) return deep ? x & BITS : KEEP; return GONE[g] || seq && g === 8 ? OTHER : x & PLAIN ? KEEP : NONE; }
  const listed = t => !(t >>> 16 & 1) && (INFO.get(t) & (KIND | TOP)) !== 0, isTop = t => (INFO.get(t) & TOP) !== 0;
  // What a type is: 1 = text, 2 = number or date, 4 = PN, 8 = CS, 16 = UN
  const TYPE = new Uint8Array(65536), SQ = vr2('SQ'), UN = vr2('UN'), PN = vr2('PN'), CS = vr2('CS'), DA = vr2('DA'), UI = vr2('UI'); for (const x of ['LO', 'SH', 'ST', 'LT', 'UT', 'UC', 'UR', 'AE']) TYPE[vr2(x)] = 1; for (const x of ['DS', 'IS', 'DA', 'TM', 'DT', 'AS']) TYPE[vr2(x)] = 2; TYPE[PN] = 4; TYPE[CS] = 8; TYPE[UN] = 16;
  const DICT = new Map([...E.DICT].map(([t, x]) => [t, vr2(x[0])])), UL = vr2('UL'), vrOf = (t, said) => said && said !== UN ? said : INFO.get(t) & PERSON ? PN : DICT.get(t) || ((t & 0xFFFF) === 0 ? UL : UN);

  // ---- letters, in the same way as the Windows program: one sign for one sign, whatever the language
  const LETTER = new Uint8Array(65536), CAPS = new Uint16Array(65536), part = c => (LETTER[c] || (LETTER[c] = /[\p{L}\p{Nd}]/u.test(String.fromCharCode(c)) ? 1 : 2)) === 1;
  function cap(c) { if (CAPS[c]) return CAPS[c]; const u = String.fromCharCode(c).toUpperCase(); return CAPS[c] = c === 0x131 || c === 0x17F ? c : u.length === 1 ? u.charCodeAt(0) : c >= 0x1F80 && c < 0x1FB0 && !(c & 8) ? c + 8 : c === 0x1FB3 || c === 0x1FC3 || c === 0x1FF3 ? c + 9 : c; }
  function upper(s) { if (!/[^\x00-\x7F]/.test(s)) return s.toUpperCase(); let o = ''; for (const x of s) if (x.length === 2) { const u = x.toUpperCase(); o += u.length === 2 ? u : x; } else o += String.fromCharCode(cap(x.charCodeAt(0))); return o; }
  const clean = s => { let a = 0, e = s.length, c; while (a < e && ((c = s.charCodeAt(a)) === 0 || c === 32 || c === 13 || c === 10 || c === 9)) a++; while (e > a && ((c = s.charCodeAt(e - 1)) === 0 || c === 32 || c === 13 || c === 10 || c === 9)) e--; return s.slice(a, e); };
  // The bytes of a text in the character set of the file, to search for. A sign that does not fit is written as ?. The tables are built by reading every code once
  const writers = new WeakMap(), TABLES = {}, two = (a, z, last, enc, skip) => { const m = new Map(); for (const again of skip ? [false, true] : [false]) for (let i = a; i <= z; i++) { if (skip && skip(i) !== again) continue; for (let k = 0x40; k <= last; k++) { const c = enc.read(new Uint8Array([i, k]), 0, 2); if (c.length === 1 && c !== '\uFFFD' && !m.has(c)) m.set(c, [i, k]); } } return m; };
  function writer(enc) {
    const kind = enc.single ? 'one' : enc.utf ? 'utf' : enc.read(new Uint8Array([0x82, 0xA0]), 0, 2) === '\u3042' ? 'japan' : { '\uAC00': 'korea', '\u554A': 'china' }[enc.read(new Uint8Array([0xB0, 0xA1]), 0, 2)] || 'codes'; if (kind === 'utf') return s => utf.encode(s); if (kind === 'one') return s => enc.write(s) || Uint8Array.from([...s].flatMap(c => [...enc.write(c) || [63]]));
    let t = TABLES[kind]; const put = (o, c) => { const x = c.charCodeAt(0) < 128 ? [c.charCodeAt(0)] : t.get(c) || [63]; o.push(...x); };
    if (!t) {
      // The same sign may have several codes in Japanese. ED and EE are only used when there is no other
      t = kind === 'japan' ? two(0x81, 0xFC, 0xFC, enc, i => i === 0xED || i === 0xEE) : kind === 'codes' ? new Map() : two(0x81, 0xFE, 0xFE, enc); if (kind === 'japan') for (let i = 0xA1; i < 0xE0; i++) t.set(enc.read(new Uint8Array([i]), 0, 1), [i]);
      if (kind === 'codes') for (let i = 0x21; i < 0x7F; i++) for (let k = 0x21; k < 0x7F; k++) { const c = enc.read(new Uint8Array([27, 0x24, 0x42, i, k, 27, 0x28, 0x42]), 0, 8); if (c.length === 1 && c !== '\uFFFD' && !t.has(c)) t.set(c, [i, k]); }
      if (kind === 'china') for (let p = 0; p < 39420; p++) { const x = [0x81 + Math.floor(p / 12600), 0x30 + Math.floor(p / 1260) % 10, 0x81 + Math.floor(p / 10) % 126, 0x30 + p % 10], c = enc.read(new Uint8Array(x), 0, 4); if (c.length === 1 && !t.has(c) && (c !== '\uFFFD' || p === 39417)) t.set(c, x); } TABLES[kind] = t;
    }
    if (kind === 'china') return s => { const o = []; for (const c of s) if (c.length === 2) { const p = c.codePointAt(0) - 0x10000; o.push(0x90 + Math.floor(p / 12600), 0x30 + Math.floor(p / 1260) % 10, 0x81 + Math.floor(p / 10) % 126, 0x30 + p % 10); } else put(o, c); return new Uint8Array(o); };
    // Codes between the letters. Narrow kana are written wide
    if (kind === 'codes') return s => { const o = []; let on = false; for (const c of s.replace(/[\uFF61-\uFF9F]/g, x => x === '\uFF9E' ? '\u309B' : x === '\uFF9F' ? '\u309C' : x.normalize('NFKC'))) { const wide = c.charCodeAt(0) > 127 && t.has(c); if (wide !== on) { o.push(27, wide ? 0x24 : 0x28, 0x42); on = wide; } put(o, c); } if (on) o.push(27, 0x28, 0x42); return new Uint8Array(o); };
    return s => { const o = []; for (const c of s) put(o, c); return new Uint8Array(o); };
  }
  const encode = (enc, s) => { let w = writers.get(enc); if (!w) writers.set(enc, w = writer(enc)); return w(s); };

  // ---- one file at a time. b = its bytes, mask = what is to be taken away, on = write. What was found: whole values and the words of names, and the longer ones as bytes in order of their first byte
  let b, view, mask, main, collect, dirty, on, many, whole, seen, raw, W = new Uint8Array(65536), wn = 0;
  const u16 = (p, big) => big ? b[p] << 8 | b[p + 1] : b[p] | b[p + 1] << 8, u32 = (p, big) => (big ? b[p] << 24 | b[p + 1] << 16 | b[p + 2] << 8 | b[p + 3] : b[p] | b[p + 1] << 8 | b[p + 2] << 16 | b[p + 3] << 24) >>> 0, tagAt = (p, big) => (big ? b[p] << 24 | b[p + 1] << 16 | b[p + 2] << 8 | b[p + 3] : b[p] << 16 | b[p + 1] << 24 | b[p + 2] | b[p + 3] << 8) >>> 0;
  const room = n => { if (wn + n > W.length) { const x = new Uint8Array(Math.max(wn + n, W.length * 2)); x.set(W.subarray(0, wn)); W = x; } };
  const set32 = (p, v, big) => { if (big) { W[p] = v >>> 24; W[p + 1] = v >>> 16; W[p + 2] = v >>> 8; W[p + 3] = v; } else { W[p] = v; W[p + 1] = v >>> 8; W[p + 2] = v >>> 16; W[p + 3] = v >>> 24; } }, setTag = (p, t, big) => set32(p, big ? t : (t >>> 16 | t << 16) >>> 0, big);
  // The beginning of a tag. vr = 0: no type
  const start = (t, vr, n, big) => { room(12); const p = wn; setTag(p, t, big); if (vr) { W[p + 4] = vr >> 8; W[p + 5] = vr & 255; W[p + 6] = W[p + 7] = 0; wn += 12; } else wn += 8; set32(wn - 4, n, big); return wn; };
  const copy = (from, to) => { if (!on || from >= to) return; room(to - from); if (to - from < 48) for (let i = from, k = wn; i < to; i++) W[k++] = b[i]; else W.set(b.subarray(from, to), wn); wn += to - from; };

  // ---- what to look for
  function add(v, enc, least) {
    let letter = false; for (let i = 0; i < v.length && !letter; i++) letter = part(v.charCodeAt(i)); if (!letter || v.length < least || v.length > 200) return; const u = upper(v); if (seen.has(u)) return; if (whole.length >= 5000) { many = true; return; } seen.add(u); whole.push({ u, first: part(v.charCodeAt(0)), last: part(v.charCodeAt(v.length - 1)) }); if (v.length < 4) return;
    const put = x => { const l = raw[x[0]]; if (l) l.push(x); else raw[x[0]] = [x]; }, a = encode(enc, v), z = utf.encode(v); put(a); if (z.length !== a.length) put(z);
  }
  function found(kind, vr, p, n, enc) {
    if (n < 2 || n > 4096 || kind & QUIET) return; const y = TYPE[vr]; if (!(y & 29) && vr !== DA) return; if (kind === OTHER && vr !== PN || kind === CLINIC && vr === UN) return;
    const name = vr === PN || (kind & PEOPLE) !== 0; for (const x of enc.read(b, p, p + n).split(/[\\=]/)) { const v = clean(x).replace(/^\^+|\^+$/g, ''); if (v.startsWith(FRONT)) continue; add(v, enc, 2); if (name) { add(v.split(/[\^ ]+/).filter(w => w).join(' '), enc, 2); for (const w of v.split(/[ ^,.()/]/)) add(w, enc, 3); } }
  }
  function tells(s) {
    if (s.length < 2) return false; const S = upper(s); let short = null; for (const w of whole) {
      const u = w.u, n = u.length; if (n > S.length) continue; if (n < 3) { if (short === null) short = clean(S); if (short === u) return true; continue; }
      for (let i = 0; (i = S.indexOf(u, i)) >= 0; i++) if ((i === 0 || !w.first || !part(s.charCodeAt(i - 1))) && (i + n === S.length || !w.last || !part(s.charCodeAt(i + n)))) return true;
    } return false;
  }
  function holds(p, n) { for (let i = p, e = p + n; i < e; i++) { const l = raw[b[i]]; if (l) for (const w of l) { const m = w.length; if (i + m > e) continue; let j = 1; while (j < m && b[i + j] === w[j]) j++; if (j === m) return true; } } return false; }
  // For a tag of unknown type: could a person read it?
  function readable(p, n) { while (n > 0 && (b[p + n - 1] === 0 || b[p + n - 1] === 32)) n--; if (n < 2) return false; let letter = false; for (let i = p; i < p + n; i++) { const c = b[i]; if (c < 32 && c !== 9 && c !== 10 && c !== 12 && c !== 13 && c !== 27) return false; if (c >= 128 || c >= 65 && c <= 90 || c >= 97 && c <= 122) letter = true; } return letter; }
  // The standard has nearly only numbers and codes here. The codes are on the list, and what looks like a number is kept
  function number(t, p, n, big) {
    const g = t >>> 16, e = t & 0xFFFF; if (!(g === 0x28 || (g === 0x18 || g === 0x20) && e >= 0x9000 || g === 0x18 && e >= 0x6000 && e < 0x6080)) return false; if (n === 2 || g === 0x28 && n > 1024) return true; let plain = true; for (let i = p; i < p + n && plain; i++) if (b[i] >= 128) plain = false; if (plain || n % 4) return false;
    const fits = v => { v = Math.abs(v); return v === 0 || v > 1e-6 && v < 1e7; }; let four = true, eight = n % 8 === 0; for (let i = p; four && i < p + n; i += 4) four = fits(view.getFloat32(i, !big)); for (let i = p; eight && i < p + n; i += 8) eight = fits(view.getFloat64(i, !big)); return four || eight;
  }
  const said = (enc, p, n) => tells(enc.read(b, p, p + n));
  // Must this value go? vr UN = the type is not known
  function goes(t, vr, p, n, enc, deep, big) {
    const a = about(t, false, deep), y = TYPE[vr]; if (mask & a || y === 4 && !listed(t)) return true; if (!deep && isTop(t) || n === 0) return false;
    if (a === NONE && (y === 1 || y === 16 && readable(p, n) && !number(t, p, n, big))) return true;
    if (t === 0x00120062 || t === 0x00120063 || t === 0x00080005 || t === 0x00080016 || t === 0x00080018 || t === 0x0020000D || t === 0x0020000E || vr === UI || !whole.length) return false;
    if (y === 2) return a !== KEEP && n < 4096 && readable(p, n) && said(enc, p, n); const calm = a === KEEP || t >>> 16 === 0x28; if (y === 8 && calm) return false;   // a code from the standard, like HEAD, is not a name
    if (y & 13) return said(enc, p, n) || holds(p, n); if (n > 1 << 20) return false; if (calm) return !(INFO.get(t) & CODE) && n <= 4096 && readable(p, n) && !number(t, p, n, big) && said(enc, p, n); return holds(p, n) || n <= 4096 && readable(p, n) && said(enc, p, n);
  }
  const starts = (p, n) => n >= 8 && b[p] === 0xFE && b[p + 1] === 0xFF && b[p + 2] === 0 && b[p + 3] === 0xE0;

  // ---- sequences. Both give the place after what they read, or -1 when it cannot be understood
  function items(p, lim, open, expl, big, enc, depth) {
    if (depth > 40) return -1; while (true) {
      if (!open && p === lim) return p; if (lim - p < 8) return -1; const t = tagAt(p, big), n = u32(p + 4, big); p += 8;
      if (t === 0xFFFEE0DD) { if (!open || n) return -1; if (on) start(t, 0, 0, big); return p; } if (t !== 0xFFFEE000) return -1;
      const loose = n === UNKNOWN; if (!loose && n > lim - p) return -1; const at = on ? start(t, 0, n, big) : 0; p = fields(p, loose ? lim : p + n, loose, expl, big, enc, depth); if (p < 0) return -1; if (on) if (loose) start(0xFFFEE00D, 0, 0, big); else set32(at - 4, wn - at, big);
    }
  }
  function fields(p, lim, open, expl, big, enc, depth) {
    let kept = p; while (true) {   // from kept to here nothing is written yet, and all of it stays
      if (!open && p === lim) { copy(kept, p); return p; } if (lim - p < 8) return -1; const from = p, t = tagAt(p, big); if (t === 0xFFFEE00D) { if (!open || u32(p + 4, big)) return -1; copy(kept, p); return p + 8; } if (t >>> 16 === 0xFFFE || t >>> 16 < 8) return -1;
      let own = 0, n; if (expl) { const x = b[p + 4], y = b[p + 5]; if (x < 65 || x > 90 || y < 65 || y > 90) return -1; own = x << 8 | y; if (LONG.has(own)) { if (lim - p < 12) return -1; n = u32(p + 8, big); p += 12; } else { n = u16(p + 6, big); p += 8; } } else { n = u32(p + 4, big); p += 8; }
      const vr = vrOf(t, own), val = p, loose = n === UNKNOWN; if (!loose) { if (n > lim - p) return -1; p += n; }
      if (loose && t === 0x7FE00010) { while (true) { if (lim - p < 8) return -1; const x = tagAt(p, big), m = u32(p + 4, big); p += 8; if (x === 0xFFFEE0DD) break; if (x !== 0xFFFEE000 || m > lim - p) return -1; p += m; } continue; }   // a small picture
      if (loose && own && own !== SQ && own !== UN) return -1;
      if (loose || vr === SQ || vr === UN && starts(val, n)) {
        const drop = (t & 0xFFFF) === 0 || (mask & about(t, true, true)) !== 0; if (own === UN && big) return -1; if (drop && !collect && !loose) { copy(kept, from); kept = p; dirty = true; continue; }
        if (!drop) copy(kept, from); const was = on, back = wn; if (drop) on = false; const at = on ? start(t, own, n, big) : 0, q = items(val, loose ? lim : p, loose, expl && own === SQ, own === UN ? false : big, enc, depth + 1); on = was;
        if (q < 0) { if (loose || !drop && vital(t)) return -1; wn = back; kept = p; dirty = true; continue; } if (loose) p = q; if (drop) { copy(kept, from); dirty = true; } else if (on && !loose) set32(at - 4, wn - at, big); kept = p; continue;
      }
      if (t === 0x00080005 && n < 1024) enc = charset(trim(ascii(b, val, p)));
      if (collect) { const a = about(t, false, true); if (mask & a || vr === PN && !listed(t)) found(mask & a && a !== PRIVATE ? a : OTHER, vr, val, n, enc); continue; }
      if ((t & 0xFFFF) === 0) { copy(kept, from); kept = p; continue; }   // the length of a group is optional, and may not be right any more
      if (goes(t, vr, val, n, enc, true, big)) { copy(kept, from); kept = p; dirty = true; }
    }
  }
  const isSeq = (e, vr) => e.len === UNKNOWN || vr === SQ || vr === UN && starts(e.val, e.len);
  const read = (h, e, enc) => { const un = e.vr === UN; return !(un && main) && items(e.val, e.end, e.len === UNKNOWN, h.explicit && !un && e.vr !== 0, main, enc, 0) === e.end; };

  // Reports and documents have the names in their text
  const paper = sop => sop.startsWith('1.2.840.10008.5.1.4.1.1.88.') || sop.startsWith('1.2.840.10008.5.1.4.1.1.104.') || sop.startsWith('1.2.840.10008.5.1.4.1.1.11.') || sop === '1.2.840.10008.5.1.4.1.1.66';
  // Adds what has to be taken away or cleaned to the changes. '' or why the image cannot be anonymised. The end of the file is not seen here, see washTail
  function wash(h, kinds, changes) {
    if (paper(h.str(0x00080016))) return 'A report, document or raw data can have the name in its text, so it cannot be anonymised';
    try { return run(h, kinds, changes); } finally { b = view = whole = seen = raw = null; if (W.length > 4 << 20) W = new Uint8Array(65536); }
  }
  function run(h, kinds, changes) {
    b = h.B; view = new DataView(b.buffer, b.byteOffset, b.byteLength); main = h.big; mask = OTHER; for (const x of kinds) { if (!BIT.has(x)) throw new Error('The choice is not known: ' + x); mask |= bit(x); } whole = []; seen = new Set(); raw = []; many = on = false; collect = true;
    const enc = h.charset(), last = h.pixelPos >= 0 ? h.E.length - 1 : h.E.length, did = new Set(), of = t => changes.find(x => x.tag === t);
    for (let i = 0; i < last; i++) {
      const e = h.E[i], t = e.tag; if (t >>> 16 < 8) continue; const vr = vrOf(t, e.vr); if (isSeq(e, vr)) { read(h, e, enc); continue; } const x = INFO.get(t), a = x & TOP ? x & BITS : about(t, false, false); if (mask & a || vr === PN && !listed(t)) found(mask & a && a !== PRIVATE ? a : OTHER, vr, e.val, e.len, enc);
    }
    collect = false; if (many) return 'The file has too many names to look for, so it cannot be anonymised';
    const take = (i, t) => { if (did.has(t)) return; did.add(t); let c = of(t); if (!c) { const vr = h.vrOf(i); let old = vr === 'SQ' || vr === 'UN' || !E.MAXLEN[vr] && vr !== 'UT' ? '(data)' : h.at(i); if (old.length > 200) old = old.slice(0, 200) + '...'; changes.push(c = { tag: t, old, neu: '' }); } c.neu = ''; c.gone = true; c.raw = null; c.anon = true; };
    for (let i = 0; i < last; i++) {
      const e = h.E[i], t = e.tag; if (t >>> 16 < 8 || (t & 0xFFFF) === 0) continue; const vr = vrOf(t, e.vr); let c = changes.length ? of(t) : undefined;
      // A tag with a rule of its own that the rule could not read, or that is there twice
      if (isTop(t) && mask & INFO.get(t) & BITS && e.len && (isSeq(e, vr) || !c && (h.find(t) !== i || !h.at(i).trim()) && b.subarray(e.val, e.end).some(x => x && x !== 32))) { take(i, t); continue; }
      if (isSeq(e, vr)) {
        if (mask & about(t, true, false)) { take(i, t); continue; } dirty = false; wn = 0; on = true; const at = start(t, h.explicit ? e.vr : 0, e.len, main), ok = read(h, e, enc); on = false;
        if (!ok) { if (vital(t)) return 'The sequence ' + E.show(t) + ' cannot be read, and the image needs it. Nobody knows if it has a name in it, so the image cannot be anonymised'; take(i, t); continue; } if (!dirty) continue; if (e.len !== UNKNOWN) set32(at - 4, wn - at, main);
        if (!c) changes.push(c = { tag: t, old: '(data)', neu: '' }); c.neu = '(cleaned)'; c.raw = W.slice(0, wn); c.anon = true; did.add(t); continue;
      }
      // A value that a rule has set is the user's own, but it may be a copy of a name
      if (c && !c.gone && !c.anon) { if (mask & about(t, false, false) || !isTop(t) && tells(c.neu)) take(i, t); continue; }
      if (goes(t, vr, e.val, e.len, enc, false, main)) take(i, t);
    }
    let n = 0; for (const x of changes) if (x.gone || did.has(x.tag) || h.find(x.tag) >= 0 || !(mask & about(x.tag, false, false)) && (isTop(x.tag) || !tells(x.neu))) changes[n++] = x; changes.length = n; return '';   // and what an earlier rule wanted to add
  }

  // Is there anything after the image? Tags there are not read, so they could hide a name. Padding is fine. read(from, to) gives the bytes of the file, as for load. '' or why the image cannot be anonymised
  async function washTail(h, read) {
    const no = 'The file has more tags after the image, and they cannot be cleaned'; if (h.pixelPos < 0) return ''; let p = h.pixelPos; const size = h.deflated ? h.N : h.fileLen, get = async (at, n) => { n = Math.min(n, size - at); return n <= 0 ? new Uint8Array(0) : at + n <= h.N ? h.B.subarray(at, at + n) : read(at, at + n); };
    if (h.pixelLen !== UNKNOWN) p += h.pixelLen; else while (true) { const t = await get(p, 8); if (t.length < 8) return 'The end of the image is missing'; const x = E.base.item(t, 0); p += 8; if (x.tag === 0xFFFEE0DD) break; if (x.tag !== 0xFFFEE000) return 'The image data is damaged'; p += x.len; }
    if (size - p > 1 << 20) return no; let t = await get(p, 12); if (t.length >= 8 && (h.big ? t[0] === 0xFF && t[1] === 0xFC && t[2] === 0xFF && t[3] === 0xFC : t[0] === 0xFC && t[1] === 0xFF && t[2] === 0xFC && t[3] === 0xFF)) p += h.explicit ? 12 : 8;
    while (p < size) { t = await get(p, 4096); if (!t.length) return 'The end of the file cannot be read'; for (let i = 0; i < t.length; i++) if (t[i]) return no; p += t.length; } return '';
  }
  return Object.assign(E, { ANON: ALL, anonRules, anonMark, newSecret, recode, wash, washTail });
}
if (typeof module !== 'undefined') module.exports = DicomWash;
