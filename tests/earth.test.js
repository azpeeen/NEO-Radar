'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const vm = require('vm');

const E = require('../src/physics/earth');
const grib = require('../src/data/live/grib2');
const { retrieve, sunVec, NI, NJ } = require('../src/data/live/worker');

// Orientation helpers of the renderer, read from its source (classic script)
function rendererOrientation() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'threejs.js'), 'utf8');
  const pick = (re) => src.match(re)[0];
  const code = pick(/var IAU_ROT = \{[\s\S]*?\n\};/) + 'var _ICRF_OBL = 23.4392911 * Math.PI / 180;' + pick(/function iauPoleFrame[\s\S]*?\n\}\n/) + pick(/function iauSpin[\s\S]*?\n\}\n/);
  return new Function(code + 'return { iauPoleFrame, iauSpin };')();
}

test('Earth rotation: GMST against the Astronomical Almanac example, ERA at J2000', () => {
  // Vallado, example 3-5: 1992 Aug 20, 12:14 UT1 → GMST 152.578788°
  const jd = Date.UTC(1992, 7, 20, 12, 14) / 864e5 + 2440587.5;
  assert.ok(Math.abs(E.gmst(jd) / E.D2R - 152.578788) < 1e-5);
  assert.ok(Math.abs(E.era(2451545.0) / E.D2R - 280.46061837504) < 1e-9);
});

test('the globe turns with the Earth: renderer spin equals ERA to 0.001°', () => {
  const R = rendererOrientation();
  for (const y of [2000, 2026, 2050]) {
    const jd = Date.UTC(y, 5, 1, 6) / 864e5 + 2440587.5, d = jd - 2451545.0, T = d / 36525;
    const want = E.era(jd) / E.D2R - 90 + 0.641 * T, got = R.iauSpin('earth', d + 69.184 / 86400) / E.D2R;
    const e = ((got - want + 540) % 360 + 360) % 360 - 180;
    assert.ok(Math.abs(e) < 0.001, `${y}: ${e}`);
  }
});

test('geodetic coordinates survive the round trip', () => {
  for (const [la, lo, h] of [[-23.5505, -46.6333, 0.76], [51.6, 170, 420], [89.5, 10, 800], [-89.9, -30, 0], [0, 0, 35786]]) {
    const g = E.geodetic(...E.ecef(la, lo, h));
    assert.ok(Math.abs(g.lat - la) < 1e-5 && Math.abs(g.lon - lo) < 1e-9 && Math.abs(g.h - h) < 2e-3, JSON.stringify(g));
  }
});

test('station table: interpolation between 4-minute states is good to 20 m', () => {
  // A circular orbit sampled like NASA's file, every 4 minutes
  const a = 6796, n = Math.sqrt(E.GM / a ** 3), T = { t: [], s: [] }, at = (t) => [a * Math.cos(n * t), a * Math.sin(n * t) * 0.62, a * Math.sin(n * t) * 0.7846, -a * n * Math.sin(n * t), a * n * Math.cos(n * t) * 0.62, a * n * Math.cos(n * t) * 0.7846];
  for (let k = 0; k < 46; k++) { T.t.push(k * 240e3); T.s.push(...at(k * 240)); }
  for (let t = 700; t < 10000; t += 137) { const q = E.tableState(T, t * 1000), w = at(t); assert.ok(Math.hypot(q[0] - w[0], q[1] - w[1], q[2] - w[2]) < 0.02); }
  assert.equal(E.tableState(T, -1), null); assert.equal(E.tableState(T, 46 * 240e3), null);
});

test('sunlight: full sun, umbra, and a penumbra a few kilometres deep', () => {
  const s = [1, 0, 0], at = (y) => E.sunlight([-2300, y, 0], s);
  assert.equal(E.sunlight([6800, 0, 0], s), 1); assert.equal(E.sunlight([-6800, 0, 0], s), 0);
  let last = 0; for (let y = 6330; y < 6400; y += 2) { const v = at(y); assert.ok(v >= last - 1e-12); last = v; }
  assert.equal(at(6340), 0); assert.equal(at(6400), 1); assert.ok(at(6371) > 0.2 && at(6371) < 0.8);
});

test('station joints turn every wing square to the Sun', () => {
  // Model axes: x forward, y to the Earth, z to port. A wing starts with its cells facing port
  for (const s of [[0.3, -0.5, -0.81], [-0.7, 0.1, 0.7], [0, 0.9, 0.43], [0.99, 0.05, 0.1]]) {
    const L = Math.hypot(...s), u = s.map((v) => v / L), J = E.arrayAngles(u), m = [u[0], u[2], -u[1]];
    // rotate +z about x by beta, then about z by alpha
    const y = -Math.sin(J.beta), z = Math.cos(J.beta), n = [-y * Math.sin(J.alpha), y * Math.cos(J.alpha), z];
    assert.ok(n[0] * m[0] + n[1] * m[1] + n[2] * m[2] > 0.999999);
  }
});

test('SGP4 bundle: Vanguard 1 against the published verification vector', () => {
  const ctx = {}; ctx.self = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'vendor', 'satellite.min.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'satrec.js'), 'utf8') + ';self.f = [satRecord, satAt];', ctx);
  // Object 00005, epoch 2000-179.78495062 (Vallado et al. 2006, "Revisiting Spacetrack Report #3")
  const epoch = Date.UTC(2000, 0, 1) + (179.78495062 - 1) * 864e5;
  const S = { name: ['VANGUARD 1'], cospar: ['1958-002B'], id: [5], epoch: [epoch], n: [10.82419157], e: [0.1859667], i: [34.2682], node: [348.7242], w: [331.7664], m: [19.3264], b: [0.28098e-4], nd: [0.00000023] };
  const rec = ctx.f[0](S, 0), p = ctx.f[1](rec, epoch).position, q = ctx.f[1](rec, epoch + 360 * 60e3).position;
  assert.ok(Math.hypot(p.x - 7022.46529266, p.y + 1400.08296755, p.z - 0.03995155) < 0.05, JSON.stringify(p));
  assert.ok(Math.hypot(q.x + 7154.03120202, q.y + 3783.17682504, q.z + 3536.19412294) < 0.05, JSON.stringify(q));
});

test('GRIB2: a real GFS field decodes to the values ecCodes gives', () => {
  const f = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'gfs-ice.json'), 'utf8'));
  const g = grib.decode(Buffer.from(f.grib, 'base64'));
  assert.equal(g.ni, 1440); assert.equal(g.nj, 721);
  f.samples.forEach(([i, v]) => assert.ok(Math.abs(g.values[i] - v) < 1e-6));
  assert.ok(Math.abs(g.values.reduce((a, b) => a + b, 0) / g.values.length - f.mean) < 1e-6);
});

test('subsolar point: solstice noon is over the Tropic of Capricorn', () => {
  const v = sunVec(Date.UTC(2026, 11, 21, 12, 0)), lat = Math.asin(v[2]) / E.D2R, lon = Math.atan2(v[1], v[0]) / E.D2R;
  assert.ok(Math.abs(lat + 23.436) < 0.02 && Math.abs(lon) < 1, `${lat} ${lon}`);
});

test('clouds from pictures: cold and bright is high cloud, dark and warm is clear, warm and bright is low cloud', () => {
  const GX = 4999, GY = 3000, W = 256, H = 128, wx = {}, N = NI * NJ, fill = (v, s) => ({ d: new Int16Array(N).fill(Math.round(v / s)), scale: s, off: 0 });
  Object.assign(wx, { tsk: fill(300, 0.01), pwat: fill(40, 0.01), land: fill(0, 1), ice: fill(0, 0.0001), snow: fill(0, 0.001), low: fill(0, 0.01), mid: fill(0, 0.01), high: fill(0, 0.01) });
  const T = (k) => (k < 242 ? 418 - k : (330 - k) * 2), band = (v) => new Uint8Array(GX * GY).fill(v), albedo = new Uint8Array(1024 * 512).fill(5);
  const t = Date.UTC(2026, 11, 26, 16), sub = sunVec(t), x = Math.floor((Math.atan2(sub[1], sub[0]) / Math.PI / 2 + 0.5) * W), y = Math.floor((0.5 - Math.asin(sub[2]) / Math.PI) * H), at = (ir, vis) => { const p = retrieve(band(T(ir)), band(vis), band(T(ir)), wx, t, W, H, albedo), o = (y * W + x) * 3; return [p[o] / 255, p[o + 1] / 255, p[o + 2] / 16]; };
  const deep = at(205, 225), clear = at(294.5, 45), low = at(289, 170);
  assert.ok(deep[1] > 0.8 && deep[0] < 0.05 && deep[2] > 12, 'deep ' + deep);
  assert.ok(clear[0] < 0.05 && clear[1] < 0.05, 'clear ' + clear);
  assert.ok(low[0] > 0.4 && low[1] < 0.05 && low[2] < 2, 'low ' + low);
});
