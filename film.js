'use strict';
// Makes an MP4 film (H.264) of a DICOM file with several frames. The browser packs the pictures (WebCodecs), and the file around them is written here, as small as it can be.
// Size, colours, speed and the amount of data follow Mp4 in 8-Convert.cs in the Windows program. Everything is inside one function, so the workers can use it. Needs pixels.js.
function DicomFilm(E) {
  const MAXW = 4096, MAXH = 2304, MISSING = 'This browser cannot make MP4. Films are saved as pictures, one per frame.';
  // Level, most blocks per second, most blocks per picture, most kilobits per second
  const LEVELS = [[20, 11880, 396, 2000], [21, 19800, 792, 4000], [30, 40500, 1620, 10000], [31, 108000, 3600, 14000], [32, 216000, 5120, 20000], [40, 245760, 8192, 20000], [42, 522240, 8704, 50000], [50, 589824, 22080, 135000], [51, 983040, 36864, 240000], [52, 2073600, 36864, 240000], [60, 4177920, 139264, 240000]];

  // ---- the file
  const text = s => Uint8Array.from(s, c => c.charCodeAt(0)), u16 = (...v) => { const o = new Uint8Array(v.length * 2), d = new DataView(o.buffer); v.forEach((x, i) => d.setUint16(2 * i, x)); return o; }, u32 = (...v) => list(v), list = v => { const o = new Uint8Array(v.length * 4), d = new DataView(o.buffer); for (let i = 0; i < v.length; i++) d.setUint32(4 * i, v[i]); return o; };
  const box = (type, ...parts) => { let n = 8; for (const p of parts) n += p.length; const o = new Uint8Array(n); new DataView(o.buffer).setUint32(0, n); o.set(text(type), 4); let at = 8; for (const p of parts) { o.set(p, at); at += p.length; } return o; };
  // s: { w, h, fps, avcc, hd, samples: [{ data, key, nr }] } in the order they are decoded. nr: which picture it is
  function mp4(s) {
    const PER = 32, { samples, w, h } = s, n = samples.length, scale = Math.round(s.fps * 1000), long = n * 1000, matrix = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000), chunks = []; let size = 0; samples.forEach((x, i) => { if (i % PER === 0) chunks.push(size); size += x.data.length; }); const big = size > 0xF0000000, color = s.hd ? 1 : 6;
    const keys = samples.map((x, i) => x.key ? i + 1 : 0).filter(i => i), late = samples.map((x, i) => x.nr - i), moved = late.some(x => x), first = -late.reduce((a, x) => Math.min(a, x), 0), ctts = []; if (moved) for (const x of late) ctts.push(1, (x + first) * 1000);   // pictures that are not decoded in the order they are shown
    const entry = box('avc1', new Uint8Array(6), u16(1), new Uint8Array(16), u16(w, h), u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(24, 0xFFFF), box('avcC', s.avcc), box('colr', text('nclx'), u16(color, color, color), new Uint8Array(1)), box('pasp', u32(1, 1)));
    const lastOf = n % PER, stsc = [1, Math.min(PER, n), 1]; if (n > PER && lastOf) stsc.push(chunks.length, lastOf, 1);
    const head = at => box('moov', box('mvhd', u32(0, 0, 0, scale, long, 0x10000, 0x1000000, 0, 0), matrix, new Uint8Array(24), u32(2)), box('trak', box('tkhd', u32(3, 0, 0, 1, 0, long, 0, 0, 0, 0), matrix, u32(w * 65536, h * 65536)), ...(moved && first ? [box('edts', box('elst', u32(0, 1, long, first * 1000, 0x10000)))] : []), box('mdia', box('mdhd', u32(0, 0, 0, scale, long), u16(0x55C4, 0)), box('hdlr', u32(0, 0), text('vide'), new Uint8Array(12), text('Film\0')),
      box('minf', box('vmhd', u32(1, 0, 0)), box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))), box('stbl', box('stsd', u32(0, 1), entry), box('stts', u32(0, 1, n, 1000)), ...(moved ? [box('ctts', u32(0, n), list(ctts))] : []), box('stss', u32(0, keys.length), list(keys)), box('stsc', u32(0, stsc.length / 3), list(stsc)), box('stsz', u32(0, 0, n), list(samples.map(x => x.data.length))), big ? box('co64', u32(0, chunks.length), list(chunks.flatMap(c => [Math.floor((at + c) / 0x100000000), (at + c) % 0x100000000]))) : box('stco', u32(0, chunks.length), list(chunks.map(c => at + c))))))));
    const type = box('ftyp', text('isom'), u32(512), text('isomiso2avc1mp41')), open = big ? E.base.join([u32(1), text('mdat'), u32(Math.floor((size + 16) / 0x100000000), (size + 16) % 0x100000000)]) : E.base.join([u32(size + 8), text('mdat')]), moov = head(type.length + head(0).length + open.length);   // the size of the list does not depend on the places in it
    return new Blob([type, moov, open, ...samples.map(x => x.data)], { type: 'video/mp4' });
  }

  // ---- the pictures
  // Puts a picture in the middle of a film of cw x ch and turns it to brightness and two colours at a quarter of the points. An odd edge is repeated
  function turn(p, o, cw, ch, hd) {
    const { width: w, height: h, data: d } = p, size = cw * ch, x0 = cw - w < 2 ? 0 : cw - w >> 2 << 1, y0 = ch - h < 2 ? 0 : ch - h >> 2 << 1, ew = Math.min(cw - x0, w + 1 & ~1), eh = Math.min(ch - y0, h + 1 & ~1), hw = cw >> 1, V = size + (size >> 2); if (ew < cw || eh < ch) o.fill(16, 0, size); if (p.gray || ew < cw || eh < ch) o.fill(128, size);
    if (p.gray) { const t = new Uint8Array(256); for (let i = 0; i < 256; i++) t[i] = 16 + Math.floor((i * 219 + 127) / 255); for (let y = 0; y < eh; y++) { const s = Math.min(y, h - 1) * w, q = (y0 + y) * cw + x0; for (let x = 0; x < w; x++) o[q + x] = t[d[s + x]]; if (ew > w) o[q + w] = o[q + w - 1]; } return; }
    const yr = hd ? 11966 : 16829, yg = hd ? 40254 : 33039, yb = hd ? 4064 : 6416, ur = hd ? -6596 : -9714, ug = hd ? -22189 : -19070, vg = hd ? -26145 : -24103, vb = hd ? -2639 : -4681, big = 28784;
    for (let y = 0; y < eh; y += 2) for (let x = 0; x < ew; x += 2) {
      let r = 0, g = 0, b = 0; for (let k = 0; k < 4; k++) { let xx = x + (k & 1), yy = y + (k >> 1); const q = (y0 + yy) * cw + x0 + xx; if (xx >= w) xx = w - 1; if (yy >= h) yy = h - 1; const s = (yy * w + xx) * 3, R = d[s], G = d[s + 1], B = d[s + 2]; r += R; g += G; b += B; o[q] = 16 + (yr * R + yg * G + yb * B + 32768 >> 16); }
      const c = (y0 + y >> 1) * hw + (x0 + x >> 1); o[size + c] = 128 + (ur * r + ug * g + big * b + 131072 >> 18); o[V + c] = 128 + (big * r + vg * g + vb * b + 131072 >> 18);
    }
  }
  // Ways to pack a film, the best first. The browser says which it can do
  async function ways(w, h, fps, bitrate) {
    const mw = Math.ceil(w / 16), mh = Math.ceil(h / 16), fits = f => LEVELS.filter(([, rate, size, bits]) => mw * mh * fps <= rate && mw * mh <= size && Math.max(mw, mh) ** 2 <= 8 * size && bitrate <= bits * f)[0] || LEVELS[LEVELS.length - 1], o = [];
    for (const hardwareAcceleration of ['no-preference', 'prefer-software', 'prefer-hardware']) for (const [profile, f] of [['6400', 1250], ['4d00', 1000], ['42e0', 1000]]) { const c = { codec: 'avc1.' + profile + fits(f)[0].toString(16).padStart(2, '0'), width: w, height: h, bitrate, framerate: fps, hardwareAcceleration, latencyMode: 'quality', avc: { format: 'avc' } }; try { if ((await VideoEncoder.isConfigSupported(c)).supported) o.push(c); } catch { } } return o;
  }
  // get(i) gives a picture. The answer is a Blob, or null when it was stopped. A fault in the packing is thrown with pack: true, and then another way can be tried
  async function encode(config, n, get, tick, stop) {
    const { width: w, height: h, framerate: fps } = config, hd = h >= 720, samples = [], order = new Map(), space = hd ? 'bt709' : 'smpte170m', every = Math.max(1, Math.min(120, Math.round(fps * 2))), yuv = new Uint8Array(w * h * 3 / 2), broken = why => Object.assign(new Error('The browser could not make the film' + (why ? ': ' + why : '')), { pack: true }); let avcc = null, wrong = null;
    const enc = new VideoEncoder({ error: e => { wrong = wrong || broken(e.message); }, output: (c, m) => { const a = m && m.decoderConfig && m.decoderConfig.description; if (a && !avcc) avcc = ArrayBuffer.isView(a) ? new Uint8Array(a.buffer, a.byteOffset, a.byteLength).slice() : new Uint8Array(a).slice(); const data = new Uint8Array(c.byteLength); c.copyTo(data); samples.push({ data, key: c.type === 'key', nr: order.get(c.timestamp) }); } });
    try {
      try { enc.configure(config); } catch (e) { throw broken(e.message); }
      for (let i = 0; i < n; i++) {
        if (stop && stop()) return null; const p = await get(i); if (wrong) throw wrong; turn(p, yuv, w, h, hd); const timestamp = Math.round(i * 1e6 / fps); order.set(timestamp, i);
        try { const f = new VideoFrame(yuv, { format: 'I420', codedWidth: w, codedHeight: h, timestamp, duration: Math.round((i + 1) * 1e6 / fps) - timestamp, colorSpace: { primaries: space, transfer: space, matrix: space, fullRange: false } }); try { enc.encode(f, { keyFrame: i % every === 0 }); } finally { f.close(); } } catch (e) { throw wrong || broken(e.message); }
        while (enc.encodeQueueSize > 4 && !wrong) await new Promise(r => { const t = setTimeout(r, 100); enc.addEventListener('dequeue', () => { clearTimeout(t); r(); }, { once: true }); }); if (tick) tick(i + 1, n);
      }
      try { await enc.flush(); } catch (e) { throw wrong || broken(e.message); } if (wrong) throw wrong; if (!avcc || samples.length !== n || !samples[0].key || samples.some(s => s.nr === undefined)) throw broken('pictures are missing'); return mp4({ w, h, fps, avcc, hd, samples });
    } finally { if (enc.state !== 'closed') enc.close(); }
  }
  // The right size and amount of data. The film gets even numbers and at least 64 x 64
  async function make(w, h, fps, n, get, quality, tick, stop) {
    const cw = Math.max(64, w + 1 & ~1), ch = Math.max(64, h + 1 & ~1), bitrate = Math.round(Math.max(2e6, Math.min(4e7, cw * ch * fps * 0.2 * (quality / 90)))); let last = null;
    for (const c of await ways(cw, ch, fps, bitrate)) try { return await encode(c, n, get, tick, stop); } catch (e) { if (!e.pack) throw e; last = e; } throw last || new Error(MISSING);
  }

  // ---- what the page uses
  let can = null;
  // Really makes a small film once, so nothing is promised that this browser cannot do
  E.canFilm = () => can = can || (async () => { if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return false; try { const p = { width: 64, height: 64, gray: true, data: new Uint8Array(4096).fill(90) }; return (await make(64, 64, 15, 3, async () => p, 90)).size > 500; } catch { return false; } })();
  // The film as a Blob, or null when stop() has said true. tick(done, all) is called after every frame. max: the longest side, 0 = as the original
  E.film = async (h, read, { quality = 90, max = 0, tick = null, stop = null } = {}) => {
    let [w, k] = await E.pictureSize(h, read, max); if (!await E.canFilm()) throw new Error(MISSING); if (w > MAXW || k > MAXH) { const s = Math.min(MAXW / w, MAXH / k); w = Math.max(1, Math.trunc(w * s)); k = Math.max(1, Math.trunc(k * s)); }
    return make(w, k, E.frameRate(h), E.frames(h), i => E.picture(h, read, { frame: i, size: [w, k] }), quality, tick, stop);
  };
  return E;
}
if (typeof module !== 'undefined') module.exports = DicomFilm;
