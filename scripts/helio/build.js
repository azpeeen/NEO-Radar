'use strict';
/* Builds the data behind the solar wind and the heliosphere (public/assets/helio):
     wind.bin    speed and density at the Earth, one pair every 3 hours since
                 27 November 1963 (NASA/SPDF OMNI, hourly)
     field.bin   the Sun's magnetic field, one set of harmonics per solar rotation
                 since 1976 (Wilcox Solar Observatory; NSO/GONG where it stops)
     probes.json paths of the five probes leaving the Solar System (JPL Horizons)
   Usage: node scripts/helio/build.js <folder>, with the raw files in it:
     omni/YYYY  omni2_YYYY.dat   https://spdf.gsfc.nasa.gov/pub/data/omni/low_res_omni/
     wso/NNNN   CRNNNN           http://wso.stanford.edu/Harmonic.rad/
     gong/NNNN.fits.gz  mrbqj map taken as the rotation ends  https://gong.nso.edu/data/magmap/QR/bqj/
     hz/v1 v2 p10 p11 nh         Horizons vectors, heliocentric ecliptic, AU and days, CSV, every 5 days */
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const H = require('../../src/physics/heliosphere'), L = require('../../src/data/helio');
const IN = path.resolve(process.argv[2] || '.'), OUT = path.join(__dirname, '..', '..', 'public', 'assets', 'helio');

// Wind
let last = 0; const N = Math.ceil((Date.now() / 864e5 + 2440587.5 - L.J0) * 8), W = new Uint8Array(N * 2).fill(255), acc = new Float64Array(N * 4);
for (let y = 1963; fs.existsSync(path.join(IN, 'omni', String(y))); y++) L.omniRows(fs.readFileSync(path.join(IN, 'omni', String(y)), 'utf8')).forEach(r => L.add(acc, r.jd, r.v, r.n));
for (let k = 0; k < N; k++) { const c = L.pack(acc, k); W[2 * k] = c[0]; W[2 * k + 1] = c[1]; if (c[0] < 255) last = k; }
fs.writeFileSync(path.join(OUT, 'wind.bin'), W.subarray(0, 2 * (last + 1)));

// Field
const sets = []; let first = 0;
for (let cr = 1642; ; cr++) {
  let co = null; const a = path.join(IN, 'wso', String(cr)), b = path.join(IN, 'gong', cr + '.fits.gz');
  if (fs.existsSync(a)) co = L.wso(fs.readFileSync(a, 'utf8')); if (!co && fs.existsSync(b)) co = L.gong(zlib.gunzipSync(fs.readFileSync(b)));
  if (!co) break; first = first || cr; sets.push(...L.flat(co));
}
fs.writeFileSync(path.join(OUT, 'field.bin'), Buffer.from(Int16Array.from(sets, x => Math.max(-32767, Math.min(32767, Math.round(x * 10)))).buffer));

// Probes: only the points a cubic cannot guess from its neighbours (0.0005 AU + 1 part in 100,000)
const probes = {};
for (const id of ['v1', 'v2', 'p10', 'p11', 'nh']) {
  const R = fs.readFileSync(path.join(IN, 'hz', id), 'utf8').split('\n').filter(l => /^\d{7}/.test(l)).map(l => { const c = l.split(','); return [+c[0], ...c.slice(2, 8).map(Number)]; });
  const keep = [R[0]]; let i = 0;
  while (i < R.length - 1) {
    const ok = (a, b) => { for (let k = a + 1; k < b; k += Math.max(1, (b - a) >> 4)) { const q = H.probe([...R[a], ...R[b]], R[k][0]).p, d = Math.hypot(q[0] - R[k][1], q[1] - R[k][2], q[2] - R[k][3]); if (d > 5e-4 + 1e-5 * Math.hypot(...q)) return false; } return true; };
    let s = 1; while (i + s * 2 < R.length && ok(i, i + s * 2)) s *= 2; for (let d = s >> 1; d; d >>= 1) if (i + s + d < R.length && ok(i, i + s + d)) s += d;
    i = Math.min(R.length - 1, i + s); keep.push(R[i]);
  }
  probes[id] = keep.flatMap(k => [k[0], ...k.slice(1, 4).map(x => +x.toFixed(6)), ...k.slice(4).map(x => +x.toFixed(9))]);
  console.log(id, R.length, '->', keep.length);
}
fs.writeFileSync(path.join(OUT, 'probes.json'), JSON.stringify(probes));
console.log('wind', last + 1, 'x 3 h, to', new Date((L.J0 + (last + 1) / 8 - 2440587.5) * 864e5).toISOString(), '| field', first, 'to', first + sets.length / 110 - 1);
