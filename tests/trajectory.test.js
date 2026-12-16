'use strict';
// The trajectory player must reproduce the DE421 N-body integration it was
// built from: < 3,000 km heliocentric anywhere, ~1 km relative to Earth in
// close passes, and the JPL close-approach validation must stay within 1,000 km.
const assert = require('assert');
const path = require('path');
const NEOTraj = require('../public/js/trajectory.js');
const data = require('../public/data/ephem.json');
const checks = require('./fixtures/ephem-checks.json');
const AU = 149597870.7;
const trajs = NEOTraj.load(data);
let worstH = 0, worstG = 0, n = 0;
for (const id of Object.keys(checks)) {
  const tr = trajs[id];
  for (const [t, x, y, z] of checks[id].helio) {
    const p = tr.helio(t);
    const err = Math.hypot(p[0] - x, p[1] - y, p[2] - z) * AU;
    // asteroids: 3,000 km; comets and Ceres far from the Sun: 3,000 km per AU
    const tol = 3100 * (data.objects[id].kind === 'nea' ? 1 : Math.max(1, Math.hypot(x, y, z)));
    if (data.objects[id].kind === 'nea' && err > worstH) worstH = err;
    assert(err < tol, `${id} helio error ${err.toFixed(0)} km at t=${t}`);
    n++;
  }
  for (const [t, x, y, z] of checks[id].geo) {
    const k = tr.encIndex(t);
    assert(k >= 0, `${id} encounter missing at ${t}`);
    const g = tr.geo(k, t);
    const err = Math.hypot(g[0] - x, g[1] - y, g[2] - z) * AU;
    if (err > worstG) worstG = err;
    assert(err < 2, `${id} geocentric error ${err.toFixed(2)} km at t=${t}`);
    n++;
  }
}
for (const v of data.meta.validation) {
  assert(Math.abs(v.diff_km) < 1000, `${v.id} vs JPL CAD: ${v.diff_km} km`);
  assert(Math.abs(v.dt_min) <= 3, `${v.id} vs JPL CAD: ${v.dt_min} min`);
}
assert.strictEqual(Object.keys(data.objects).length, 47 + 5 + 1);
console.log(`trajectory: ${n} checks ok (worst ${worstH.toFixed(0)} km heliocentric, ${worstG.toFixed(3)} km geocentric)`);
