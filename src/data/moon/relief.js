'use strict';
/**
 * Tiles of the Moon's real relief, cut on demand out of NASA's altimetry files.
 *
 * The files are huge (the finest is over 40 GB) but they are plain grids, so one
 * tile is 242 short byte ranges of a single request. Between 60 N and 60 S the
 * source is SLDEM2015 (LOLA laser altimeter + Kaguya stereo); beyond that, where
 * LRO's orbits crowd together, the LOLA grid itself.
 *
 * A tile has 240 x 240 samples plus one of border on each side (for the slopes):
 * two float32 (height of zero and size of a step, in metres from the 1737.4 km
 * sphere), then int16 little-endian, north row first, west column first. x counts
 * from 180 W, y from 90 N.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const N = 240, M = N + 2;
const BASE = 'https://imbrium.mit.edu/DATA/';
const DIR = path.join(__dirname, '..', '..', '..', '.cache', 'moon');
const KEEP = 2500;                                            // tiles on disk, about 70 KB each
const PPD = [64, 128, 256, 512];

const pad = (n, k) => String(n).padStart(k, '0');

/** Grid that holds a tile: { url, w, h, bytes, lat0 (north edge), lon0 (0-360), ppd } */
function source(ppd, north, south, west) {
  const lon = ((west % 360) + 360) % 360, mid = (north + south) / 2;
  if (ppd === 64) return { url: BASE + 'LOLA_GDR/CYLINDRICAL/IMG/LDEM_64.IMG', w: 23040, h: 11520, bytes: 2, lat0: 90, lon0: 0 };
  if (north <= 60 && south >= -60) {
    if (ppd <= 256) return { url: `${BASE}SLDEM2015/GLOBAL/FLOAT_IMG/SLDEM2015_${ppd}_60S_60N_000_360_FLOAT.IMG`, w: 360 * ppd, h: 120 * ppd, bytes: 4, lat0: 60, lon0: 0 };
    const b = Math.floor((mid + 60) / 30) * 30 - 60, l = Math.floor(lon / 45) * 45, nm = { '-60': '60S_30S', '-30': '30S_00S', 0: '00N_30N', 30: '30N_60N' }[b];
    return { url: `${BASE}SLDEM2015/TILES/FLOAT_IMG/SLDEM2015_512_${nm}_${pad(l, 3)}_${pad(l + 45, 3)}_FLOAT.IMG`, w: 45 * 512, h: 30 * 512, bytes: 4, lat0: b + 30, lon0: l };
  }
  const D = BASE + 'LOLA_GDR/CYLINDRICAL/IMG/';
  if (ppd === 128) return { url: D + 'LDEM_128.IMG', w: 46080, h: 23040, bytes: 2, lat0: 90, lon0: 0 };
  if (ppd === 256) { const l = lon < 180 ? 0 : 180, n = mid > 0; return { url: `${D}LDEM_256_${n ? '00N_90N' : '90S_00S'}_${pad(l, 3)}_${pad(l + 180, 3)}.IMG`, w: 46080, h: 23040, bytes: 2, lat0: n ? 90 : 0, lon0: l }; }
  const l = Math.floor(lon / 90) * 90, b = Math.floor((mid + 90) / 45), nm = ['90S_45S', '45S_00S', '00N_45N', '45N_90N'][b];
  return { url: `${D}LDEM_512_${nm}_${pad(l, 3)}_${pad(l + 90, 3)}.IMG`, w: 46080, h: 23040, bytes: 2, lat0: b * 45 - 45, lon0: l };
}

/** Bodies of a multipart/byteranges answer, in order */
function parts(buf, type) {
  const m = /boundary="?([^";]+)/.exec(type || ''); if (!m) return [buf];
  const mark = Buffer.from('--' + m[1]), out = []; let i = buf.indexOf(mark);
  while (i >= 0) {
    const head = buf.indexOf('\r\n\r\n', i); if (head < 0) break;
    const len = /content-range:\s*bytes (\d+)-(\d+)/i.exec(buf.toString('latin1', i, head)); if (!len) break;
    const n = +len[2] - +len[1] + 1; out.push(buf.subarray(head + 4, head + 4 + n)); i = buf.indexOf(mark, head + 4 + n);
  }
  return out;
}

async function cut(ppd, y, x) {
  const span = N / ppd, north = 90 - y * span, west = -180 + x * span, S = source(ppd, north, north - span, west);
  const lon = ((west % 360) + 360) % 360, r0 = Math.round((S.lat0 - north) * ppd) - 1, c0 = Math.round((lon - S.lon0) * ppd) - 1;
  const a = Math.max(0, c0), b = Math.min(S.w, c0 + M), rows = [];                // the border stops at the edge of the file
  for (let r = r0; r < r0 + M; r++) { const q = Math.max(0, Math.min(S.h - 1, r)); if (rows[rows.length - 1] !== q) rows.push(q); }
  const r = await fetch(S.url, { headers: { Range: 'bytes=' + rows.map((q) => `${(q * S.w + a) * S.bytes}-${(q * S.w + b) * S.bytes - 1}`).join(',') }, signal: AbortSignal.timeout(20000) });
  if (r.status !== 206) throw new Error('relief: ' + r.status);
  const P = parts(Buffer.from(await r.arrayBuffer()), r.headers.get('content-type')); if (P.length !== rows.length) throw new Error('relief: ' + P.length + ' rows of ' + rows.length);
  const h = new Float32Array(M * M); let lo = 1e9, hi = -1e9;
  for (let j = 0; j < M; j++) {
    const row = P[rows.indexOf(Math.max(0, Math.min(S.h - 1, r0 + j)))];
    for (let i = 0; i < M; i++) { const k = (Math.max(a, Math.min(b - 1, c0 + i)) - a) * S.bytes, v = S.bytes === 4 ? row.readFloatLE(k) * 1000 : row.readInt16LE(k) / 2; h[j * M + i] = v; if (v < lo) lo = v; if (v > hi) hi = v; }
  }
  const zero = (lo + hi) / 2, step = Math.max(0.1, (hi - lo) / 65000), out = Buffer.alloc(8 + M * M * 2);
  out.writeFloatLE(zero, 0); out.writeFloatLE(step, 4); for (let i = 0; i < h.length; i++) out.writeInt16LE(Math.round((h[i] - zero) / step), 8 + i * 2);
  return out;
}

const flying = new Map(); let running = 0; const queue = [];
const turn = () => new Promise((ok) => { if (running < 8) { running++; ok(); } else queue.push(ok); });
const next = () => { const f = queue.shift(); if (f) f(); else running--; };

let count = -1;
function prune() {
  try {
    if (count < 0) count = fs.readdirSync(DIR).length;
    if (++count <= KEEP) return;
    const L = fs.readdirSync(DIR).map((f) => ({ f, t: fs.statSync(path.join(DIR, f)).mtimeMs })).sort((p, q) => p.t - q.t);
    L.slice(0, Math.floor(KEEP / 5)).forEach((o) => fs.unlinkSync(path.join(DIR, o.f))); count = L.length - Math.floor(KEEP / 5);
  } catch { /* the cache is only a cache */ }
}

/** gzipped tile, or null when the address does not exist */
async function tile(ppd, y, x) {
  const n = 360 * ppd / N; if (!PPD.includes(ppd) || !(x >= 0 && x < n && y >= 0 && y < n / 2)) return null;
  const id = `${ppd}-${y}-${x}`, file = path.join(DIR, id + '.gz');
  try { return await fs.promises.readFile(file); } catch { /* not cut yet */ }
  if (flying.has(id)) return flying.get(id);
  const job = (async () => {
    await turn();
    try {
      let b; try { b = await cut(ppd, y, x); } catch { b = await cut(ppd, y, x); }              // one more try
      const z = zlib.gzipSync(b, { level: 6 }); fs.mkdirSync(DIR, { recursive: true }); fs.promises.writeFile(file, z).then(prune).catch(() => {}); return z;
    } finally { next(); flying.delete(id); }
  })();
  flying.set(id, job); return job;
}

module.exports = { tile, source, parts, N, M };
