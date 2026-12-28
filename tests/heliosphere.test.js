'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const H = require('../src/physics/heliosphere');
const Helio = require('../src/data/helio');

const JD = (iso) => Date.parse(iso) / 864e5 + 2440587.5, dir = path.join(__dirname, '..', 'public', 'assets', 'helio');
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} is not ${b} within ${tol}`);
const probes = JSON.parse(fs.readFileSync(path.join(dir, 'probes.json'), 'utf8')), unit = (p) => p.map((x) => x / Math.hypot(...p));
const W = fs.readFileSync(path.join(dir, 'wind.bin')), bins = (() => {
  const n = W.length / 2, v = new Float32Array(n), d = new Float32Array(n); for (let i = 0; i < n; i++) { v[i] = W[2 * i] === 255 ? NaN : 200 + 4 * W[2 * i]; d[i] = W[2 * i + 1] === 255 ? NaN : Math.pow(10, W[2 * i + 1] / 80) / 10; }
  return { j0: Helio.J0, v: H.bridge(v, 20), n: H.bridge(d, 20) };
})();

test('solar rotation: the count matches the Carrington rotations of the Wilcox tables', () => {
  near(H.phase(JD('1976-05-27T15:00Z')), 1642, 0.01, 'CR 1642'); near(H.phase(JD('2025-07-16T18:00Z')), 2300, 0.01, 'CR 2300');
  for (const p of [1700.3, 2319.8]) near(H.phase(H.phaseTime(p)), p, 1e-6, 'there and back');
});

test('wind: an even wind stays even, and mass is not lost where a fast stream runs into a slow one', () => {
  const m = 40 * H.NT, even = H.spread({ p0: 0, v: new Float32Array(m).fill(430), n: new Float32Array(m).fill(6) }, 34, 2 * H.NT, 120);
  for (const j of [2, 30, 90]) { near(even.v[j * even.nt + 100] / H.drag(H.rowR(j, 120)), 430, 1, 'speed'); near(even.q[j * even.nt + 100], 6, 0.05, 'density'); near(even.lag[j * even.nt + 100], 0, 0.01, 'lag'); }
  const v = new Float32Array(m), n = new Float32Array(m); for (let i = 0; i < m; i++) { const s = Math.sin(2 * Math.PI * i / H.NT); v[i] = 450 + 150 * s; n[i] = 6 * 450 / v[i]; }
  const S = H.spread({ p0: 0, v, n }, 34, H.NT, 120), flux = (r) => { const j = Math.round(H.rowOf(r, 120)); let f = 0, top = 0; for (let i = 0; i < S.nt; i++) { f += S.q[j * S.nt + i] * S.v[j * S.nt + i] / H.drag(H.rowR(j, 120)) / S.nt; top = Math.max(top, S.q[j * S.nt + i]); } return [f, top]; };
  near(flux(3)[0] / flux(1)[0], 1, 0.03, 'mass flux at 3 AU'); near(flux(40)[0] / flux(1)[0], 1, 0.05, 'mass flux at 40 AU'); assert.ok(flux(4)[1] > 1.5 * flux(1)[1], 'a squeezed front');
});

test('wind: measured at the Earth and carried out, it has the average speed Voyager 2 met', () => {
  // Averages of the daily plasma data of Voyager 2 (NASA/SPDF), which the model never saw
  for (const [from, days, speed] of [['1979-07-02', 730, 424], ['1984-01-01', 1460, 432], ['1998-01-01', 1825, 404], ['2003-01-01', 1700, 422]]) {
    let sum = 0, k = 0, S = null; const j0 = JD(from + 'T12:00Z');
    for (let d = 0; d < days; d += 10) { const jd = j0 + d, p = H.probe(probes.v2, jd).p, r = Math.hypot(...p), lon = Math.atan2(p[1], p[0]), ph = H.columnPhase(jd, lon, r); if (!S || ph < S.p0 + 0.1 || ph > S.p0 + 9.9) S = H.spread(H.series(bins, ph - 33.5, 44 * H.NT), ph - 0.5, 10 * H.NT, 160); const w = H.sample(S, jd, lon, r); if (w) { sum += w.v; k++; } }
    near(sum / k, speed, speed * 0.09, 'speed at Voyager 2 from ' + from);
  }
});

test('current sheet: as steep as the Wilcox Solar Observatory finds it', () => {
  const F = new Int16Array(new Uint8Array(fs.readFileSync(path.join(dir, 'field.bin'))).buffer);
  for (const [cr, north, south] of [[1650, 4.3, -8.8], [1760, 3.2, -9.5], [1910, 4.8, -4.8], [2070, 11.1, -18.5], [2085, 9.1, -6.5]]) {
    const co = H.unflat(F.subarray((cr - 1642) * 110, (cr - 1641) * 110)), L = H.neutralLines(co).sort((a, b) => b.length - a.length)[0], lat = L.map((q) => q[1]);
    near(Math.max(...lat), north, 7, 'north, rotation ' + cr); near(Math.min(...lat), south, 7, 'south, rotation ' + cr);
  }
  const m = H.sheet(H.unflat(F.subarray(0, 110)), 20); assert.ok(m.n > 1000 && m.idx.length % 3 === 0 && Math.max(...m.idx) < m.n && m.aL.every(Number.isFinite));
});

test('solar field: harmonics of a map give the map back, and a FITS file is read as it is written', () => {
  const co = { g: [], h: [] }; for (let l = 0; l <= H.LMAX; l++) { co.g[l] = new Array(l + 1).fill(0); co.h[l] = new Array(l + 1).fill(0); } co.g[1][0] = 80; co.g[2][1] = -30; co.h[3][2] = 12;
  const head = ['SIMPLE  = T', 'BITPIX  = -32', 'NAXIS   = 2', 'NAXIS1  = 360', 'NAXIS2  = 180', 'LONG0   = 155 / start', 'END'].map((s) => s.padEnd(80)).join('').padEnd(2880), b = Buffer.alloc(2880 + 4 * 64800); b.write(head, 'latin1');
  for (let j = 0; j < 180; j++) { const P = H.legendre(-1 + (2 * j + 1) / 180); for (let i = 0; i < 360; i++) { const ph = (155 + i + 0.5) * Math.PI / 180; b.writeFloatBE((80 * P[1][0] - 30 * P[2][1] * Math.cos(ph) + 12 * P[3][2] * Math.sin(2 * ph)) / 100, 2880 + 4 * (j * 360 + i)); } }
  const r = Helio.gong(b); near(r.g[1][0], 80, 0.05, 'g10'); near(r.g[2][1], -30, 0.05, 'g21'); near(r.h[3][2], 12, 0.05, 'h32'); near(r.g[3][3], 0, 0.05, 'g33'); assert.strictEqual(Helio.flat(r).length, 110); assert.strictEqual(Helio.gong(Buffer.from('nothing')), null);
});

test('edges: they pass where the Voyagers crossed them, and agree with IBEX', () => {
  const at = (id, day) => { const p = H.probe(probes[id], JD(day + 'T00:00Z')).p; return [Math.hypot(...p), unit(p)]; };
  for (const [id, day] of [['v1', '2004-12-16'], ['v2', '2007-08-30']]) { const [r, u] = at(id, day); near(H.shockR(u), r, 2.5, id + ' at the shock'); }
  for (const [id, day] of [['v1', '2012-08-25'], ['v2', '2018-11-05']]) { const [r, u] = at(id, day); near(H.pauseR(u), r, 0.5, id + ' at the heliopause'); }
  // IBEX (Reisenfeld et al. 2021), not used in the fit: 110 to 120 AU at the nose, 160 to 180 at the sides, 350 or more in the tail
  const nose = H.pauseR(H.NOSE), side = H.pauseR(H.PORT); assert.ok(nose > 108 && nose < 122, 'nose ' + nose); assert.ok(side > 152 && side < 182, 'side ' + side); assert.ok(H.pauseR(H.NOSE.map((x) => -x)) > 350);
  // The nearest and the farthest point of the shock in McComas et al. 2019: 74 and 161 AU
  let lo = 1e9, hi = 0; for (let b = -90; b <= 90; b += 3) for (let l = 0; l < 360; l += 3) { const r = H.shockR(H.dir(l, b)); lo = Math.min(lo, r); hi = Math.max(hi, r); } near(lo, 74, 1, 'nearest'); near(hi, 161, 1, 'farthest');
});

test('probes: Voyager 1 is one light-day from the Earth on 18 November 2026, as NASA announced', () => {
  const jd = JD('2026-11-18T10:16:07Z'), p = H.probe(probes.v1, jd).p, e = H.earth(jd);
  near(Math.hypot(p[0] - e.r * Math.cos(e.lon), p[1] - e.r * Math.sin(e.lon), p[2]) * 499.004784 / 3600, 24, 0.002, 'hours of light');
  assert.strictEqual(H.probe(probes.v1, JD('1970-01-01T00:00Z')), null);
  Object.values(probes).forEach((n) => { assert.strictEqual(n.length % 7, 0); for (let i = 7; i < n.length; i += 7) assert.ok(n[i] > n[i - 7]); });
});

test('wind record: packing keeps speed within 2 km/s and density within 2 percent', () => {
  const acc = new Float64Array(8); Helio.add(acc, Helio.J0 + 0.01, 431, 1.98); Helio.add(acc, Helio.J0 + 0.09, 435, 2.02); Helio.add(acc, Helio.J0 - 3, 900, 9);
  const c = Helio.pack(acc, 0); near(200 + 4 * c[0], 433, 2, 'speed'); near(Math.pow(10, c[1] / 80) / 10, 2, 0.04, 'density'); assert.deepStrictEqual(Helio.pack(acc, 1), [255, 255]);
  const g = H.bridge(Float32Array.from([400, NaN, NaN, 700, NaN, NaN, NaN, 300]), 2); near(g[1], 500, 1e-3, 'short gap'); assert.ok(Number.isNaN(g[5]), 'long gaps stay open');
  assert.ok(W.length / 2 > 184000);
});
