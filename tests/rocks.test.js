'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const R = require('../src/physics/rocks');

const root = path.join(__dirname, '..'), AST = path.join(root, 'public/assets/ast'), NAMES = JSON.parse(fs.readFileSync(path.join(AST, 'names.json'), 'utf8'));
const STEP = { bennu: [0.01], ryugu: [0.02], itokawa: [0.01, true], eros: [0.25, true], apophis: [0.01] };      // as in ROCK_SET of src/renderer/rock.js

// The page's own worker, fed from the disk
const worker = (() => {
  const wait = {}, box = { self: {}, console, Response, Blob, DecompressionStream, fetch: async (f) => new Response(fs.readFileSync(f)), Float32Array, Float64Array, Int32Array, Uint8Array, Math };
  box.self.postMessage = (m) => wait[m.id](m); vm.runInNewContext(fs.readFileSync(path.join(root, 'public/js/rockworker.js'), 'utf8'), box);
  let n = 0; return (cmd) => new Promise((ok) => { wait[++n] = ok; box.self.onmessage({ data: { id: n, ...cmd } }); });
})();
const shapes = {};
const shape = (id) => shapes[id] || (shapes[id] = worker({ cmd: 'shape', key: id, N: 512, q: STEP[id][0], xyz: STEP[id][1], url: path.join(AST, id, 'shape.bin.gz') }));

test('asteroids: axes are right-handed, turn around the pole and come back after one day of theirs', () => {
  for (const id of Object.keys(R.BODIES)) {
    const F = R.axes(id, 9857.3), z = R.cross(F.x, F.y); z.forEach((v, i) => assert.ok(Math.abs(v - F.z[i]) < 1e-9, id));
    const v = [0.2, -0.7, 0.4], w = R.toBody(F, R.fromBody(F, v)); w.forEach((x, i) => assert.ok(Math.abs(x - v[i]) < 1e-9));
    if (id === 'apophis') continue; const G = R.axes(id, 9857.3 + R.hours(id) / 24); assert.ok(R.dot(F.x, G.x) > 1 - 1e-6, id); assert.ok(R.dot(F.z, R.spin(id)) > 1 - 1e-12, id);
  }
  // Days published by each mission, hours
  for (const [id, h] of [['bennu', 4.296], ['ryugu', 7.633], ['itokawa', 12.132], ['eros', 5.270]]) assert.ok(Math.abs(R.hours(id) - h) < 0.002, id);
  // Three of them turn backwards: the pole points to the south of the ecliptic
  assert.ok(R.spin('bennu')[2] < -0.99 && R.spin('ryugu')[2] < -0.98 && R.spin('itokawa')[2] < -0.98 && R.spin('eros')[2] > 0.1);
  const p = R.place(R.point(-43.3, 211.2)); assert.ok(Math.abs(p.lat + 43.3) < 1e-9 && Math.abs(p.lon - 211.2) < 1e-9);
});

test('Apophis tumbles with the two periods measured by Lee et al. 2022', () => {
  const T = R.tumbleTable(), Z = R.spin('apophis'), P = R.unit(R.cross([1, 0, 0], Z)), Q = R.cross(Z, P), at = (t) => { const x = R.axes('apophis', t).x; return Math.atan2(R.dot(x, Q), R.dot(x, P)); };
  let turn = 0, was = at(10690); for (let i = 1; i <= 4000; i++) { const a = at(10690 + i / 4000 * 264.178 / 24); turn += ((a - was + 9 * Math.PI) % (2 * Math.PI)) - Math.PI; was = a; }       // how far the long axis goes around in one long period
  assert.ok(Math.abs(turn / (2 * Math.PI) - 264.178 / 27.38547) < 0.02, String(turn / (2 * Math.PI)));
  T.L.forEach(([m]) => assert.ok(Math.abs(m[0] ** 2 + m[1] ** 2 + m[2] ** 2 - 1) < 1e-6));       // no torque: the angular momentum keeps its size
  let last = R.axes('apophis', 10690); for (let i = 1; i < 2400; i++) { const F = R.axes('apophis', 10690 + i / 200); assert.ok(R.dot(F.x, last.x) > 0.998, 'jump at ' + i); last = F; }
});

test('asteroids: the shapes have the size the missions measured, and no holes', async () => {
  const SIZE = { bennu: [566, 542, 499], ryugu: [1004, 1004, 876], itokawa: [558, 304, 230], eros: [32700, 16900, 12000], apophis: [470, 300, 290] };
  for (const id of Object.keys(SIZE)) {
    const { P, B, err } = await shape(id); assert.ok(!err, err); const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; let r = 0;
    for (let i = 0; i < P.length; i++) { const k = i % 3; lo[k] = Math.min(lo[k], P[i]); hi[k] = Math.max(hi[k], P[i]); } for (let i = 0; i < P.length; i += 3) r = Math.max(r, Math.hypot(P[i], P[i + 1], P[i + 2]));
    assert.ok(Math.abs(r / R.BODIES[id].R - 1) < 0.03, id + ' reaches ' + r); SIZE[id].forEach((s, k) => assert.ok(Math.abs((hi[k] - lo[k]) / s - 1) < 0.16, id + ' axis ' + k + ': ' + (hi[k] - lo[k])));
    // Neighbours stay neighbours, inside each face and across the corners of the cube
    const S = 513, d = (a, b) => Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]); let far = 0; for (let f = 0; f < 6; f++) for (let j = 0; j < S; j++) for (let i = 1; i < S; i++) if (d(f * S * S + j * S + i, f * S * S + j * S + i - 1) > r * 0.03) far++; assert.ok(far < 900, id + ': ' + far + ' torn nodes');      // 1.6 million nodes; a few hang over a cliff assert.strictEqual(B.length, 6 * 64 * 64 * 4);
  }
});

test('asteroids: craters named by the IAU are hollows of the shape, so longitudes run the right way', async () => {
  for (const [id, least] of [['bennu', 0.7], ['ryugu', 0.7], ['eros', 0.7]]) {
    const { P } = await shape(id), n = P.length / 3, deep = (lat, lon, d) => {          // the ring around the crater against its floor
      const u = R.point(lat, lon); let c = null, best = -1; for (let i = 0; i < n; i++) { const l = Math.hypot(P[3 * i], P[3 * i + 1], P[3 * i + 2]), k = (P[3 * i] * u[0] + P[3 * i + 1] * u[1] + P[3 * i + 2] * u[2]) / l; if (k > best) { best = k; c = [P[3 * i], P[3 * i + 1], P[3 * i + 2]]; } }
      const ring = [], floor = []; for (let i = 0; i < n; i++) { const q = Math.hypot(P[3 * i] - c[0], P[3 * i + 1] - c[1], P[3 * i + 2] - c[2]) / d; if (q < 0.18) floor.push(i); else if (q > 0.44 && q < 0.56) ring.push(i); }
      const mean = (L) => { const m = [0, 0, 0]; L.forEach((i) => { for (let k = 0; k < 3; k++) m[k] += P[3 * i + k] / L.length; }); return m; }, a = mean(ring), b = mean(floor), up = R.unit(c); return R.dot([a[0] - b[0], a[1] - b[1], a[2] - b[2]], up) / d + d / 8 / Math.hypot(...c);      // plus what a round world would drop over that distance
    };
    const L = NAMES[id].filter((x) => x[4] === 'AA').slice(0, 10), score = (s) => L.filter((x) => deep(x[1], s * x[2], x[3]) > 0.012).length / L.length, right = score(1), wrong = score(-1);
    assert.ok(right >= least && right > wrong, id + ': ' + right.toFixed(2) + ' east, ' + wrong.toFixed(2) + ' west');
  }
});

test('asteroids and moons: every picture the page asks for is on the disk', () => {
  for (const [id, top] of [['bennu', 3], ['ryugu', 2]]) for (let l = 0; l <= top; l++) assert.ok(fs.readdirSync(path.join(AST, id, String(l))).filter((f) => /^\d-\d+-\d+\.webp$/.test(f)).length >= 6 * 4 ** l, id + ' level ' + l);
  const src = fs.readFileSync(path.join(root, 'src/renderer/threejs.js'), 'utf8'), M = vm.runInNewContext('(' + src.match(/var MOON_MAP = (\{[^}]+\})/)[1] + ')'), dir = path.join(root, 'public/assets/textures/maps'); assert.ok(Object.keys(M).length === 19);
  for (const id in M) { assert.ok(fs.existsSync(path.join(dir, id + '_1k.webp')), id); if (M[id]) assert.ok(fs.existsSync(path.join(dir, id + '.webp')), id + ' sharp'); }
  assert.deepStrictEqual(Object.entries(NAMES).map(([k, v]) => v.length), [36, 13, 17, 41]);
});
