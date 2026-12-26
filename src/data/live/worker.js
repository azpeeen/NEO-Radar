'use strict';
/**
 * Heavy half of the live Earth, run in a worker thread so the server never
 * stalls. One job per thread, then the thread ends and gives the memory back.
 *
 *   weather  NOAA GFS 0.25°: the forecast fields valid at the current hour
 *   clouds   NOAA GMGSI: the hourly mosaic of every geostationary satellite,
 *            turned from pictures into cloud amount and cloud height
 */

const fs = require('fs');
const path = require('path');
const { parentPort, workerData } = require('worker_threads');
const grib = require('./grib2');
const netcdf = require('./netcdf');

const UA = { 'User-Agent': 'NEO-Radar/4 (+https://neoradar.space)' };
const GFS = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com/';
const GMGSI = 'https://noaa-gmgsi-pds.s3.amazonaws.com/';
const HOUR = 3600e3, NI = 1440, NJ = 721;
const p2 = (n) => String(n).padStart(2, '0');
const day = (t) => { const d = new Date(t); return [d.getUTCFullYear(), p2(d.getUTCMonth() + 1), p2(d.getUTCDate()), p2(d.getUTCHours())]; };
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

async function get(url, headers) {
  for (let k = 0; ; k++) {
    try {
      const r = await fetch(url, { headers: Object.assign({}, UA, headers), signal: AbortSignal.timeout(60000) });
      if (!r.ok) { const e = new Error('HTTP ' + r.status + ' ' + url); e.status = r.status; throw e; }
      return Buffer.from(await r.arrayBuffer());
    } catch (e) { if (e.status === 404 || e.status === 403 || k >= 2) throw e; await new Promise((s) => setTimeout(s, 800 * (k + 1))); }
  }
}

/* ── Weather ─────────────────────────────────────────────────────────────── */

// name, GRIB record, stored = (value - offset) / scale in an Int16
const FIELDS = [
  ['t2m',  'TMP:2 m above ground', 0.01, 273.15],
  ['tsk',  'TMP:surface', 0.01, 273.15],
  ['rh',   'RH:2 m above ground', 0.01, 0],
  ['u10',  'UGRD:10 m above ground', 0.01, 0],
  ['v10',  'VGRD:10 m above ground', 0.01, 0],
  ['gust', 'GUST:surface', 0.01, 0],
  ['rain', 'PRATE:surface', 0.01, 0],                    // mm/h
  ['snowing', 'CSNOW:surface', 1, 0],
  ['mslp', 'PRMSL:mean sea level', 0.1, 1000],           // hPa
  ['low',  'LCDC:low cloud layer', 0.01, 0],
  ['mid',  'MCDC:middle cloud layer', 0.01, 0],
  ['high', 'HCDC:high cloud layer', 0.01, 0],
  ['ice',  'ICEC:surface', 0.0001, 0],
  ['snow', 'SNOD:surface', 0.001, 0],                    // m, NaN at sea
  ['pwat', 'PWAT:entire atmosphere (considered as a single layer)', 0.01, 0],
  ['land', 'LAND:surface', 1, 0],
  ['u850', 'UGRD:850 mb', 0.01, 0],
  ['v850', 'VGRD:850 mb', 0.01, 0],
  ['u300', 'UGRD:300 mb', 0.01, 0],
  ['v300', 'VGRD:300 mb', 0.01, 0],
];
const UNIT = { rain: 3600, mslp: 0.01 };

async function weather(dir, now) {
  const valid = Math.round(now / HOUR) * HOUR;
  let base = null, idx = null, run = null, step = 0;
  for (let back = 0; back < 5 && !idx; back++) {         // newest run that already covers this hour
    run = Math.floor(now / (6 * HOUR)) * 6 * HOUR - back * 6 * HOUR; step = Math.round((valid - run) / HOUR);
    if (step < 1) continue;
    const [y, m, d, h] = day(run);
    base = `${GFS}gfs.${y}${m}${d}/${h}/atmos/gfs.t${h}z.pgrb2.0p25.f${String(step).padStart(3, '0')}`;
    try { idx = (await get(base + '.idx')).toString().trim().split('\n').map((l) => l.split(':')); } catch (e) { if (e.status !== 404) throw e; }
  }
  if (!idx) throw new Error('no GFS run covers this hour');
  const grids = {}, bin = Buffer.alloc(FIELDS.length * NI * NJ * 2);
  const load = async ([name, rec, scale, off], k) => {
    const i = idx.findIndex((l) => l[3] + ':' + l[4] === rec && /^(anl|\d+ hour fcst)$/.test(l[5]));
    if (i < 0) throw new Error('GFS field missing: ' + rec);
    const g = grib.decode(await get(base, { Range: `bytes=${idx[i][1]}-${idx[i + 1] ? idx[i + 1][1] - 1 : ''}` }));
    if (g.ni !== NI || g.nj !== NJ || g.la1 !== 90) throw new Error('unexpected GFS grid');
    const v = g.values, u = UNIT[name];
    if (u) for (let q = 0; q < v.length; q++) v[q] *= u;
    const out = new Int16Array(bin.buffer, bin.byteOffset + k * NI * NJ * 2, NI * NJ);
    for (let q = 0; q < v.length; q++) out[q] = v[q] === v[q] ? clamp(Math.round((v[q] - off) / scale), -32000, 32000) : -32768;
    grids[name] = v;
  };
  for (let k = 0; k < FIELDS.length; k += 4) await Promise.all(FIELDS.slice(k, k + 4).map((f, i) => load(f, k + i)));

  const stamp = day(valid).join('');
  fs.writeFileSync(path.join(dir, `wx-${stamp}.bin`), bin);
  // Pictures for the page. Column 0 is 180° W, rows from north, pixel centres
  const W = 720, H = 360, sharp = require('sharp');
  const at = (g, x, y, w, h) => {                        // cell average: 2 x 2 at half size
    const f = NI / w, j0 = Math.min(NJ - 1, Math.round(y * f)), i0 = (Math.round(x * f) + NI / 2) % NI;
    if (f === 1) return (g[j0 * NI + i0] + g[Math.min(NJ - 1, j0 + 1) * NI + i0]) / 2;
    let s = 0, n = 0;
    for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) { const v = g[Math.min(NJ - 1, j0 + j) * NI + (i0 + i) % NI]; if (v === v) { s += v; n++; } }
    return n ? s / n : 0;
  };
  const b8 = (x) => clamp(Math.round(x), 0, 255), files = {};
  const paint = async (name, w, h, fn, opt) => {
    const px = Buffer.allocUnsafe(w * h * 3);
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 3) { const c = fn(x, y); px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; }
    files[name] = `${name}-${stamp}.webp`;
    await sharp(px, { raw: { width: w, height: h, channels: 3 } }).webp(opt || { lossless: true, effort: 4 }).toFile(path.join(dir, files[name]));
  };
  const G = grids;
  // wind: 8 bits over ±64 m/s. Rows 0-359 at 10 m, 360-719 at 850 hPa, 720-1079 at 300 hPa. Blue: pressure on the first
  await paint('wind', W, H * 3, (x, y) => {
    const l = Math.floor(y / H), r = y % H, u = at(G[['u10', 'u850', 'u300'][l]], x, r, W, H), v = at(G[['v10', 'v850', 'v300'][l]], x, r, W, H);
    return [b8(128 + u * (l === 2 ? 1.5 : 2)), b8(128 + v * (l === 2 ? 1.5 : 2)), l ? 0 : b8((at(G.mslp, x, r, W, H) - 940) * 2)];
  });
  const N1 = 1440, N2 = 720;
  const nz = (v) => (v === v ? v : 0);
  await paint('ground', N1, N2, (x, y) => {              // ice cover, snow depth (sqrt, 0-1 m), 10 m wind speed
    const j = y * NI + (x + 720) % NI, u = G.u10[j], v = G.v10[j];
    return [b8(nz(G.ice[j]) * 255), b8(Math.sqrt(clamp(nz(G.snow[j]), 0, 1)) * 255), b8(Math.hypot(u, v) * 7)];
  });
  await paint('wx', N1, N2, (x, y) => {                  // temperature (-70..57.5 °C), rain (sqrt, 0-40 mm/h), snowing
    const j = y * NI + (x + 720) % NI;
    return [b8((G.t2m[j] - 203.15) * 2), b8(Math.sqrt(clamp(G.rain[j], 0, 40) / 40) * 255), G.snowing[j] > 0.5 ? 255 : 0];
  });
  return { t: valid, run, step, bin: `wx-${stamp}.bin`, files };
}

function openWx(file) {
  const b = fs.readFileSync(file), out = {};
  FIELDS.forEach(([name, , scale, off], k) => { out[name] = { d: new Int16Array(b.buffer, b.byteOffset + k * NI * NJ * 2, NI * NJ), scale, off }; });
  return out;
}

/* ── Clouds ──────────────────────────────────────────────────────────────── */

// The mosaic is a Mercator grid from 72.7° N to 72.7° S, 4,999 columns of 0.072°
const GY = 3000, GX = 4999, LAT0 = 72.71541, LAT1 = -72.73677;
const merc = (la) => Math.asinh(Math.tan(la * Math.PI / 180));
const MY0 = merc(LAT0), MDY = (merc(LAT0) - merc(LAT1)) / (GY - 1), LO0 = -180.00038, DLO = 359.90076 / (GX - 1);

// Row of the mosaic averaged over an output row, resampled to w columns
function row(src, lut, w, h, j, tmp, out) {
  const la = 90 - (j + 0.5) * 180 / h, half = 90 / h, top = Math.min(LAT0, la + half), bot = Math.max(LAT1, la - half);
  if (top <= bot) return false;
  const r0 = clamp(Math.round((MY0 - merc(top)) / MDY), 0, GY - 1), r1 = clamp(Math.round((MY0 - merc(bot)) / MDY), r0, GY - 1), n = r1 - r0 + 1;
  tmp.fill(0);
  for (let r = r0; r <= r1; r++) for (let x = 0, s = r * GX; x < GX; x++) tmp[x] += lut[src[s + x]];
  for (let x = 0; x < w; x++) {
    const f = ((x + 0.5) / w * 360 - 180 - LO0) / DLO, i = Math.floor(f), t = f - i, a = (i + GX) % GX, b = (i + 1) % GX;
    out[x] = (tmp[a] * (1 - t) + tmp[b] * t) / n;
  }
  return true;
}

// Direction of the Sun (geographic unit vector) at time t: low-precision almanac, 0.01°
function sunVec(t) {
  const n = t / 864e5 - 10957.5, D = Math.PI / 180, g = (357.529 + 0.98560028 * n) * D, q = 280.459 + 0.98564736 * n;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D, e = (23.439 - 4e-7 * n) * D;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const lon = ra - (280.46062 + 360.98564737 * n) * D;
  return [Math.cos(dec) * Math.cos(lon), Math.cos(dec) * Math.sin(lon), Math.sin(dec)];
}

// The visible mosaic, levelled across the seams where two satellites meet (they
// see the same cloud from opposite sides, and one always looks brighter)
const SEAMS = [-178.2, -106.1, -37.6, 22.7, 93.1];
function visible(vis, lut, W, H, tmp) {
  const V = new Float32Array(W * H), r = new Float32Array(W), px = W / 360;
  for (let j = 0; j < H; j++) if (row(vis, lut, W, H, j, tmp, r)) V.set(r, j * W);
  for (const lo of SEAMS) {
    const c = Math.round((lo + 180) * px), a = Math.round(0.4 * px), b = Math.round(3 * px), far = Math.round(16 * px), at = (j, x) => j * W + ((x % W) + W) % W;
    const L = new Float32Array(H), R = new Float32Array(H);
    const m = 45, dark = (side) => {                      // clear sky beside the seam: 12th percentile of a 7° tall box
      const out = new Float32Array(H), h = new Uint32Array(256), bin = (v) => clamp(v * 512, 0, 255) | 0; let n = 0;
      const add = (j, s) => { if (j >= 0 && j < H) for (let k = a; k < b; k++) { h[bin(V[at(j, c + side * k)])] += s; n += s; } };
      for (let j = 0; j < m; j++) add(j, 1);
      for (let j = 0; j < H; j++) { add(j + m, 1); add(j - m - 1, -1); let q = 0, i = 0; while (i < 255 && (q += h[i]) < n * 0.12) i++; out[j] = i / 512; }
      return out;
    };
    const dl = dark(-1), dr = dark(1); let sl = 0, sr = 0;
    const fix = (j, k, w) => { const e = (dr[j] - dl[j]) * 0.5 * w * smooth(0.13, 0.07, Math.max(dl[j], dr[j])); const p = at(j, c - k), q = at(j, c + k); V[p] = Math.max(0, V[p] + e); if (k) V[q] = Math.max(0, V[q] - e); };
    for (let j = 0; j < H; j++) { for (let k = 0; k < far; k++) fix(j, k, Math.pow(1 - k / far, 2)); L[j] = R[j] = 0; for (let k = a; k < b; k++) { L[j] += V[at(j, c - k)]; R[j] += V[at(j, c + k)]; } }
    for (let j = 0; j < m; j++) { sl += L[j]; sr += R[j]; }
    for (let j = 0; j < H; j++) {
      if (j + m < H) { sl += L[j + m]; sr += R[j + m]; } if (j - m > 0) { sl -= L[j - m]; sr -= R[j - m]; }
      const q = clamp(Math.log((sr / (b - a) + 1.5) / (sl / (b - a) + 1.5)), -1.1, 1.1) / 2;
      for (let k = 0; k < far; k++) { const w = q * Math.pow(1 - k / far, 2); V[at(j, c - k)] *= Math.exp(w); if (k) V[at(j, c + k)] *= Math.exp(-w); }
      const p = V[at(j, c - 4)], r = V[at(j, c + 4)]; for (let k = -3; k <= 3; k++) V[at(j, c + k)] = p + (r - p) * (k + 4) / 8;      // the joint itself
    }
  }
  return V;
}

/**
 * From satellite pictures to clouds.
 *   infrared   the colder than the clear sky below it would look, the higher and
 *              thicker the cloud (clear sky: GFS surface temperature minus what
 *              water vapour absorbs)
 *   visible    by day, brightness above the ground's own is the cloud itself
 *   3.9 µm     by night, water droplets look colder than at 11 µm: low cloud and
 *              fog the plain infrared cannot tell from the sea
 * Beyond 72.7° no geostationary satellite sees anything: GFS cloud cover there.
 */
function retrieve(ir, vis, sw, wx, t, W, H, albedo) {
  const Tlut = new Float32Array(256), Vlut = new Float32Array(256);
  for (let c = 0; c < 256; c++) { Tlut[c] = c > 176 ? 418 - c : 330 - c / 2; Vlut[c] = Math.pow(c / 25.5, 2) / 100; }
  const px = Buffer.alloc(W * H * 3), tmp = new Float32Array(GX), rI = new Float32Array(W), rS = new Float32Array(W);
  const S = sunVec(t), D = Math.PI / 180, V = visible(vis, Vlut, W, H, tmp);
  const grid = (f, fx, y0, y1, ty) => {                   // bilinear on the GFS grid
    const g = wx[f], x0 = Math.floor(fx), tx = fx - x0, a = x0 % NI, b = (x0 + 1) % NI;
    const v = (k) => (g.d[k] === -32768 ? 0 : g.d[k] * g.scale + g.off);
    return (v(y0 + a) * (1 - tx) + v(y0 + b) * tx) * (1 - ty) + (v(y1 + a) * (1 - tx) + v(y1 + b) * tx) * ty;
  };
  for (let j = 0; j < H; j++) {
    const la = 90 - (j + 0.5) * 180 / H, cl = Math.cos(la * D), sl = Math.sin(la * D);
    const seen = row(ir, Tlut, W, H, j, tmp, rI) && row(sw, Tlut, W, H, j, tmp, rS);
    const fy = (90 - la) * 4, y0 = Math.floor(fy) * NI, y1 = Math.min(NJ - 1, Math.floor(fy) + 1) * NI, ty = fy - Math.floor(fy);
    const model = seen ? smooth(69.5, 72.4, Math.abs(la)) : 1;
    for (let i = 0; i < W; i++) {
      const lo = (i + 0.5) / W * 360 - 180, fx = ((lo + 360) % 360) * 4;
      let low = 0, high = 0, top = 0;
      if (model < 1) {
        const ts = grid('tsk', fx, y0, y1, ty), pw = grid('pwat', fx, y0, y1, ty), land = grid('land', fx, y0, y1, ty), cold = smooth(262, 246, ts);
        const mu = S[0] * cl * Math.cos(lo * D) + S[1] * cl * Math.sin(lo * D) + S[2] * sl;
        const clear = ts - 1.5 - 0.09 * pw, d = clear - rI[i], slack = 3 + 4 * land + 5 * cold;
        const eps = clamp(d / Math.max(30, clear - 214), 0, 1);
        // Infrared: thin cirrus barely shows to the eye, deep cloud is white
        let a = smooth(0.10 + slack / 90, 0.92, eps); a = Math.pow(a, 1.15) * 0.96;
        let z = clamp(d / 6.6, 0.4, 15.9), b = 0;
        // Shortwave at night, visible by day
        const nite = smooth(0.02, -0.08, mu), dayl = smooth(0.12, 0.34, mu), df = rI[i] - rS[i];
        const g = albedo[Math.floor(j * 512 / H) * 1024 + Math.floor(i * 1024 / W)] / 255;
        // (dry sand has the same signature as fog at 3.9 µm, so bright ground is left out)
        if (nite > 0) b = nite * smooth(2.4, 5.4, df) * smooth(1.5, 6, d) * 0.6 * smooth(16, 7, d) * (1 - 0.8 * cold) * (1 - land * smooth(0.10, 0.2, g));
        let v = 0;
        if (dayl > 0) {
          const r = V[j * W + i] / Math.max(0.2, Math.pow(Math.max(mu, 0.02), 0.85));
          const base = g * 0.82 + 0.030 + 0.012 / Math.max(mu, 0.1) + 0.55 * clamp(grid('ice', fx, y0, y1, ty) + Math.min(1, grid('snow', fx, y0, y1, ty) * 12), 0, 1);
          v = clamp((r - base) / (0.80 - Math.min(base, 0.6)), 0, 1);
        }
        const hi = smooth(3.2, 5.6, z), ghost = grid('low', fx, y0, y1, ty) / 100;
        if (dayl > 0) {                                    // the picture rules by day; infrared only says how high
          const c = v; high += dayl * c * hi + (dayl * Math.min(a, 0.35) * hi) * (1 - c); low += dayl * c * (1 - hi);
        }
        if (dayl < 1) {
          const k = 1 - dayl; high += k * a * hi; low += k * Math.max(a * (1 - hi), b, 0.30 * ghost * (1 - hi) * smooth(35, 90, ghost * 100));
        }
        top = z;
      }
      if (model > 0) {
        const l = grid('low', fx, y0, y1, ty) / 100, m = grid('mid', fx, y0, y1, ty) / 100, h = grid('high', fx, y0, y1, ty) / 100;
        const L = Math.max(l * 0.62, m * 0.55), U = h * 0.34;
        low += (L - low) * model; high += (U - high) * model; top += (6.5 - top) * model;
      }
      const o = (j * W + i) * 3;
      px[o] = clamp(low * 255 + 0.5, 0, 255); px[o + 1] = clamp(high * 255 + 0.5, 0, 255); px[o + 2] = clamp(top * 16, 0, 255);
    }
  }
  return px;
}

async function clouds(dir, now, wxFile, albedoFile) {
  const listing = async (band, h) => {
    const [y, m, d, hh] = day(h), xml = (await get(`${GMGSI}?list-type=2&prefix=GMGSI_${band}/${y}/${m}/${d}/${hh}/`)).toString();
    const k = [...xml.matchAll(/<Key>([^<]+\.nc)<\/Key>/g)].map((q) => q[1]); return k[k.length - 1] || null;
  };
  let t = null, keys = null;
  for (let back = 0; back < 8; back++) {                  // newest hour with the three bands in place
    const h = Math.floor(now / HOUR) * HOUR - back * HOUR, k = await Promise.all(['LW', 'VIS', 'SW'].map((b) => listing(b, h)));
    if (k.every(Boolean)) { t = h; keys = k; break; }
  }
  if (!keys) throw new Error('no recent GMGSI mosaic');
  if (workerData.have === t) return { t, same: true };
  const bands = [];
  for (const k of keys) {                                 // one at a time: small hosts have little memory
    const r = netcdf.readBytes(netcdf.open(await get(GMGSI + k)), 'data');
    if (r.nx !== GX || r.ny !== GY) throw new Error('unexpected GMGSI grid ' + r.nx + 'x' + r.ny);
    bands.push(r.data);
  }
  const [ir, vis, sw] = bands;
  const sharp = require('sharp'), W = 4096, H = 2048;
  const albedo = await sharp(albedoFile).resize(1024, 512, { fit: 'fill' }).greyscale().raw().toBuffer();
  for (let i = 0; i < albedo.length; i++) albedo[i] = Math.pow(albedo[i] / 255, 2.2) * 255;          // sRGB → reflectance
  const px = retrieve(ir, vis, sw, openWx(wxFile), t, W, H, albedo), stamp = day(t).join('');
  const jpg = { quality: 84, chromaSubsampling: '4:4:4' }, img = () => sharp(px, { raw: { width: W, height: H, channels: 3 } });
  const f4 = `clouds4k-${stamp}.jpg`, f2 = `clouds2k-${stamp}.jpg`;
  await img().jpeg(jpg).toFile(path.join(dir, f4));
  await img().resize(2048, 1024, { kernel: 'linear' }).jpeg(jpg).toFile(path.join(dir, f2));
  return { t, files: { k4: f4, k2: f2 } };
}

if (parentPort) {
  const { job, dir, now } = workerData;
  Promise.resolve()
    .then(() => (job === 'weather' ? weather(dir, now) : clouds(dir, now, workerData.wx, workerData.albedo)))
    .then((r) => parentPort.postMessage({ ok: true, result: r }), (e) => parentPort.postMessage({ ok: false, error: e.message }));
}

module.exports = { FIELDS, NI, NJ, openWx, retrieve, weather, clouds, sunVec };
