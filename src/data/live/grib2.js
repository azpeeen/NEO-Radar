'use strict';
/**
 * Minimal GRIB2 reader for NOAA's GFS on the regular latitude/longitude grid.
 * Handles what those files use: grid template 3.0, data templates 5.0 (simple)
 * and 5.2 / 5.3 (complex packing, with spatial differencing), and bitmaps.
 * Row 0 is the north edge, column 0 is Greenwich, like in the file.
 */

const s8  = (b, o) => { const v = b[o];              return v & 0x80 ? -(v & 0x7f) : v; };
const s16 = (b, o) => { const v = b.readUInt16BE(o); return v & 0x8000 ? -(v & 0x7fff) : v; };
const s32 = (b, o) => { const v = b.readUInt32BE(o); return v & 0x80000000 ? -(v & 0x7fffffff) : v; };
const sN  = (b, o, n) => {                           // GRIB signed integers: sign bit + magnitude
  let v = b[o] & 0x7f;
  for (let i = 1; i < n; i++) v = v * 256 + b[o + i];
  return b[o] & 0x80 ? -v : v;
};

class Bits {
  constructor(buf, byte) { this.b = buf; this.p = byte * 8; }
  read(n) {
    if (!n) return 0;
    let v = 0, p = this.p, left = n;
    while (left > 0) {
      const o = p & 7, take = Math.min(8 - o, left);
      v = v * (1 << take) + ((this.b[p >> 3] >> (8 - o - take)) & ((1 << take) - 1));
      p += take; left -= take;
    }
    this.p = p;
    return v;
  }
  align() { this.p = (this.p + 7) & ~7; }
}

/** Decode the first message in buf → { ni, nj, la1, lo1, di, dj, values } */
function decode(buf) {
  const start = buf.indexOf('GRIB');
  if (start < 0 || buf[start + 7] !== 2) throw new Error('not a GRIB2 message');
  const total = Number(buf.readBigUInt64BE(start + 8));
  if (start + total > buf.length) throw new Error('truncated GRIB2 message');
  let o = start + 16, g = null, d = null, bitmap = null, out = null;
  while (o < start + total - 4) {
    const len = buf.readUInt32BE(o), sec = buf[o + 4];
    if (sec === 3) {
      if (buf.readUInt16BE(o + 12) !== 0) throw new Error('unsupported GRIB2 grid');
      const scan = buf[o + 71];
      if (scan & 0xf0) throw new Error('unsupported GRIB2 scan order ' + scan);
      g = { ni: buf.readUInt32BE(o + 30), nj: buf.readUInt32BE(o + 34),
        la1: s32(buf, o + 46) / 1e6, lo1: s32(buf, o + 50) / 1e6,
        di: buf.readUInt32BE(o + 63) / 1e6, dj: buf.readUInt32BE(o + 67) / 1e6 };
    } else if (sec === 5) {
      const tpl = buf.readUInt16BE(o + 9);
      d = { n: buf.readUInt32BE(o + 5), tpl, R: buf.readFloatBE(o + 11),
        E: Math.pow(2, s16(buf, o + 15)), D: Math.pow(10, -s16(buf, o + 17)), bits: buf[o + 19] };
      if (tpl === 2 || tpl === 3) {
        d.miss = buf[o + 22];
        d.ng = buf.readUInt32BE(o + 31);
        d.wRef = buf[o + 35]; d.wBits = buf[o + 36];
        d.lRef = buf.readUInt32BE(o + 37); d.lInc = buf[o + 41];
        d.lLast = buf.readUInt32BE(o + 42); d.lBits = buf[o + 46];
        d.order = tpl === 3 ? buf[o + 47] : 0;
        d.extra = tpl === 3 ? buf[o + 48] : 0;
      } else if (tpl !== 0) throw new Error('unsupported GRIB2 packing 5.' + tpl);
    } else if (sec === 6) {
      if (buf[o + 5] === 0) bitmap = buf.subarray(o + 6, o + len);
      else if (buf[o + 5] !== 255) throw new Error('unsupported GRIB2 bitmap');
    } else if (sec === 7) {
      out = d.tpl === 0 ? simple(buf, o + 5, d) : complex(buf, o + 5, d);
    }
    o += len;
  }
  const N = g.ni * g.nj, values = new Float32Array(N);
  if (bitmap) {
    for (let i = 0, k = 0; i < N; i++) values[i] = bitmap[i >> 3] & (0x80 >> (i & 7)) ? out[k++] : NaN;
  } else values.set(out);
  return Object.assign(g, { values });
}

function simple(buf, o, d) {
  const v = new Float64Array(d.n), b = new Bits(buf, o);
  for (let i = 0; i < d.n; i++) v[i] = (d.R + b.read(d.bits) * d.E) * d.D;
  return v;
}

function complex(buf, o, d) {
  const n = d.n, ng = d.ng, v = new Float64Array(n);
  if (!ng) return v.fill(d.R * d.D);
  const seed = []; let gmin = 0, p = o;
  if (d.order) {
    for (let k = 0; k < d.order; k++) { seed.push(sN(buf, p, d.extra)); p += d.extra; }
    gmin = sN(buf, p, d.extra); p += d.extra;
  }
  const b = new Bits(buf, p), ref = new Float64Array(ng), w = new Uint8Array(ng), L = new Uint32Array(ng);
  for (let i = 0; i < ng; i++) ref[i] = b.read(d.bits); b.align();
  for (let i = 0; i < ng; i++) w[i] = d.wRef + b.read(d.wBits); b.align();
  for (let i = 0; i < ng; i++) L[i] = d.lRef + d.lInc * b.read(d.lBits); b.align();
  L[ng - 1] = d.lLast;
  const missing = d.miss ? new Uint8Array(n) : null;
  let k = 0;
  for (let i = 0; i < ng; i++) {
    const wi = w[i], top = Math.pow(2, wi) - 1, rmiss = Math.pow(2, d.bits) - 1;
    for (let j = 0; j < L[i] && k < n; j++, k++) {
      const x = wi ? b.read(wi) : 0;
      if (missing && ((wi && (x === top || (d.miss === 2 && x === top - 1))) || (!wi && ref[i] >= rmiss - (d.miss === 2 ? 1 : 0)))) missing[k] = 1;
      else v[k] = ref[i] + x;
    }
  }
  if (d.order) {                                       // undo the 1st or 2nd differences
    let a = 0, c = 0, seen = 0;
    for (let i = 0; i < n; i++) {
      if (missing && missing[i]) continue;
      if (seen < d.order) v[i] = seed[seen];
      else v[i] += gmin + (d.order === 1 ? a : 2 * a - c);
      c = a; a = v[i]; seen++;
    }
  }
  for (let i = 0; i < n; i++) v[i] = missing && missing[i] ? NaN : (d.R + v[i] * d.E) * d.D;
  return v;
}

module.exports = { decode };
