'use strict';
// Saturn's rings: the profile on disk against the published ring geometry, the
// ring dynamics against the ring moons, the size law against itself; and the
// map zoom (whatever is under the cursor must stay there).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const R = require('../src/physics/rings');
const { zoomAbout } = (() => {                       // browser script: load just the pure part
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'areapick.js'), 'utf8');
  const m = { exports: {} };
  new Function('module', 'document', src)(m, { addEventListener() {} });
  return m.exports;
})();
const near = (a, b, tol, what) => assert(Math.abs(a - b) <= tol, `${what}: got ${a}, expected ${b} ± ${tol}`);

const bytes = new Uint8Array(fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'saturn-rings.bin')));
assert.strictEqual(bytes.length, R.PROFILE.N);

// Where the profile crosses `level` between two radii (km), first or last time
function edge(r0, r1, level, dir) {
  for (let r = dir > 0 ? r0 : r1; r >= r0 && r <= r1; r += dir) if (R.tauAt(bytes, r) > level) return r;
  return NaN;
}
// Edges of circular features, PDS Ring-Moon Systems Node. One occultation is a
// cut at one longitude, so eccentric edges are left out or given their range.
near(edge(136700, 136900, 0.1, -1), 136770, 12, 'A ring outer edge');
near(edge(133200, 133500, 0.2, -1), 133423, 6, 'Encke gap inner edge');
near(edge(133650, 133900, 0.2, 1), 133745, 6, 'Encke gap outer edge');
near(edge(136400, 136500, 0.2, -1), 136487, 8, 'Keeler gap inner edge');
near(edge(117300, 117700, 0.3, -1), 117570, 90, 'B ring outer edge (moved by Mimas, up to ~75 km)');
assert(R.tauMean(bytes, 133560, 60) < 0.02, 'Encke gap must be empty');
assert(R.tauMean(bytes, 87400, 40) < 0.02, 'Maxwell gap must be empty');
// Typical optical depths of each ring
const med = (a, b) => { const v = []; for (let r = a; r < b; r += 3) v.push(R.tauAt(bytes, r)); return v.sort((x, y) => x - y)[v.length >> 1]; };
const tC = med(75000, 91000), tB = med(104000, 110000), tCD = med(118300, 120500), tA = med(124000, 133000);
assert(tC > 0.05 && tC < 0.2, 'C ring ' + tC);
// The PDS table quotes a median of 3.6 here, the reach of fainter stars; the six
// Beta Centauri cuts (1 km, COUVIS_8001) all give 5.4 to 6.1, near their own limit
assert(tB > 4.5, 'central B ring median ' + tB);
assert(tCD > 0.01 && tCD < 0.15, 'Cassini Division ' + tCD);
assert(tA > 0.4 && tA < 1.0, 'A ring ' + tA);

// Dynamics: moons that live inside or beside the rings give the same clock
for (const [name, a, days] of [['Pan', 133584, 0.57505], ['Daphnis', 136505, 0.59408], ['Atlas', 137670, 0.60169]]) {
  near(R.periodH(a) / 24, days, days * 0.0006, name + ' period');
}
const x = 1, sh = -(R.omega(128000 + x) - R.omega(128000 - x)) / (2 * x) * 128000;
near(R.shear(128000), sh, sh * 1e-5, 'shear = -r dOmega/dr');
const lam = R.local(129000).lambda;
assert(lam > 40 && lam < 70, 'A ring wake spacing ' + lam + ' m (Cassini: ~60)');

// Size law: all sizes together must give back the optical depth they came from
for (const g of R.REGIONS) {
  let tau = 0; const n = 4000, k = Math.log(g.amax / g.amin) / n;
  for (let i = 0; i < n; i++) {
    const a = g.amin * Math.exp((i + 0.5) * k);
    tau += Math.PI * a * a * R.countPerM2(g, 0.7, a * Math.exp(-k / 2), a * Math.exp(k / 2));
  }
  near(tau, 0.7, 0.001, g.name + ' optical depth from particle counts');
  near(R.tauShare(g, 0, 1e9), 1, 1e-12, g.name + ' shares');
}

// Zoom to cursor: the anchor keeps its place in the view, step after step
const cam0 = { tx: 0.3, ty: -1.1, tz: 0.02, dist: 7 }, A = { x: 2.4, y: 1.7, z: -0.3 };
const dir = [0.2, 0.4, Math.sqrt(1 - 0.2)];
const view = (c) => {                                // direction camera → anchor
  const v = [A.x - c.tx - dir[0] * c.dist, A.y - c.ty - dir[1] * c.dist, A.z - c.tz - dir[2] * c.dist], L = Math.hypot(...v);
  return v.map((q) => q / L);
};
let c = Object.assign({}, cam0);
for (let i = 0; i < 80; i++) c = zoomAbout(c, A, 0.88);
const v0 = view(cam0), v1 = view(c);
assert(Math.hypot(v0[0] - v1[0], v0[1] - v1[1], v0[2] - v1[2]) < 1e-9, 'anchor drifted off the cursor');
near(c.dist, 7 * Math.pow(0.88, 80), 1e-12, 'zoom distance');
console.log(`rings: edges, optical depths, ${R.REGIONS.length} size laws and 3 ring moons agree; zoom anchor holds over 80 steps`);
